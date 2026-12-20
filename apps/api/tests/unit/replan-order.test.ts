import { describe, expect, it } from "vitest";
import { planSchedule, type PlannerInput, type PlannerTask } from "../../src/modules/schedule/planner.js";
import { remainingEstimateMinutes } from "../../src/modules/schedule/schedule-replan-estimates.js";

const now = new Date("2026-11-02T06:00:00.000Z");
const task = (id: string, over: Partial<PlannerTask> = {}): PlannerTask => ({
  id,
  title: `Task ${id}`,
  priority: "medium",
  dueAt: null,
  estimatedMinutes: 60,
  ...over,
});
const weekdays = [{ weekday: 1, start: "09:00", end: "16:00" }];
const base: Omit<PlannerInput, "tasks"> = {
  now,
  timezone: "UTC",
  availability: weekdays,
  busy: [],
  horizonDays: 0,
  maxDailyMinutes: 480,
  bufferMinutes: 0,
  maxBlockMinutes: 120,
};
const locked = (id: string, taskId: string, start: string, end: string) => ({
  id,
  taskId,
  title: `Locked ${taskId}`,
  startsAt: new Date(start),
  endsAt: new Date(end),
  lockedByUser: true,
  createdByAI: false,
});

describe("automatic replan estimate mapping", () => {
  it("subtracts a fixed sixty-minute commitment once from a total 120-minute estimate", () => {
    const remaining = remainingEstimateMinutes(120, 60, 0);
    expect(remaining).toBe(60);
    const fixedBlock = locked("fixed-estimate-block", "fixed-estimate", "2026-11-02T15:00:00.000Z", "2026-11-02T16:00:00.000Z");
    const result = planSchedule({
      ...base,
      tasks: [task("fixed-estimate", { estimatedMinutes: remaining })],
      replanning: { existingBlocks: [fixedBlock], frozenWindowMinutes: 0 },
    });
    expect(result.taskDecisions[0]?.planningEstimateMinutes).toBe(60);
    expect(result.blocks.filter((block) => block.taskId === "fixed-estimate")).toHaveLength(2);
  });

  it("does not require a new estimate when all remaining minutes are already fixed", () => {
    expect(remainingEstimateMinutes(120, 120, 0)).toBe(0);
    expect(remainingEstimateMinutes(null, 60, 0)).toBe(0);
  });
});

describe("planner prerequisite completion ordering with fixed blocks", () => {
  it.each([
    { order: "prerequisite first", tasks: [task("A"), task("B", { dependencies: [{ id: "A", title: "Task A", status: "todo" }] })] },
    { order: "dependent first", tasks: [task("B", { dependencies: [{ id: "A", title: "Task A", status: "todo" }] }), task("A")] },
  ])("does not schedule a dependent before the latest fixed and new prerequisite chunk ($order)", ({ tasks }) => {
    const result = planSchedule({
      ...base,
      tasks,
      replanning: {
        existingBlocks: [locked("a-locked", "A", "2026-11-02T15:00:00.000Z", "2026-11-02T16:00:00.000Z")],
        frozenWindowMinutes: 0,
      },
    });

    expect(result.blocks.filter((block) => block.taskId === "A").map((block) => [block.startsAt.toISOString(), block.endsAt.toISOString()])).toEqual([
      ["2026-11-02T09:00:00.000Z", "2026-11-02T10:00:00.000Z"],
      ["2026-11-02T15:00:00.000Z", "2026-11-02T16:00:00.000Z"],
    ]);
    expect(result.blocks.filter((block) => block.taskId === "B")).toEqual([]);
    expect(result.unscheduled.map((item) => item.taskId)).toContain("B");
  });

  it("starts a dependent exactly after the latest locked prerequisite block when that is the only remaining slot", () => {
    const result = planSchedule({
      ...base,
      availability: [{ weekday: 1, start: "09:00", end: "17:00" }],
      tasks: [
        task("A"),
        task("B", { dependencies: [{ id: "A", title: "Task A", status: "todo" }] }),
      ],
      replanning: {
        existingBlocks: [locked("a-locked", "A", "2026-11-02T15:00:00.000Z", "2026-11-02T16:00:00.000Z")],
        frozenWindowMinutes: 0,
      },
    });

    const dependent = result.blocks.find((block) => block.taskId === "B");
    expect(dependent?.startsAt.toISOString()).toBe("2026-11-02T16:00:00.000Z");
  });

  it("does not impose a new delay for an already completed prerequisite", () => {
    const result = planSchedule({
      ...base,
      tasks: [task("B", { dependencies: [{ id: "A", title: "Task A", status: "done" }] })],
    });
    expect(result.blocks.find((block) => block.taskId === "B")?.startsAt.toISOString()).toBe("2026-11-02T09:00:00.000Z");
  });

  it("uses the latest end across multiple prerequisites and multiple fixed chunks", () => {
    const result = planSchedule({
      ...base,
      availability: [{ weekday: 1, start: "09:00", end: "17:00" }],
      tasks: [
        task("B", { dependencies: [
          { id: "A", title: "Task A", status: "todo" },
          { id: "C", title: "Task C", status: "todo" },
        ] }),
        task("A"),
        task("C"),
      ],
      replanning: {
        existingBlocks: [
          locked("a-early", "A", "2026-11-02T12:00:00.000Z", "2026-11-02T12:30:00.000Z"),
          locked("a-late", "A", "2026-11-02T15:00:00.000Z", "2026-11-02T16:00:00.000Z"),
        ],
        frozenWindowMinutes: 0,
      },
    });

    const dependent = result.blocks.find((block) => block.taskId === "B");
    expect(dependent?.startsAt.toISOString()).toBe("2026-11-02T16:00:00.000Z");
  });
});

describe("planner soft-preference fallback", () => {
  const movable = {
    id: "old-ai-block",
    taskId: "A",
    title: "Task A",
    startsAt: new Date("2026-11-02T15:00:00.000Z"),
    endsAt: new Date("2026-11-02T16:00:00.000Z"),
    lockedByUser: false,
    createdByAI: true,
  };
  const fallbackInput = (overrides: Partial<PlannerTask> = {}, nextTask?: PlannerTask): PlannerInput => ({
    ...base,
    availability: weekdays,
    busy: [{ start: new Date("2026-11-02T10:00:00.000Z"), end: new Date("2026-11-02T15:00:00.000Z") }],
    tasks: [task("A", { estimatedMinutes: 120, ...overrides, priority: "urgent" }), ...(nextTask ? [nextTask] : [])],
    replanning: { existingBlocks: [movable], frozenWindowMinutes: 0, useSlack: true },
  });

  it("retries from original capacity without movable-time and focus preferences", () => {
    const result = planSchedule(fallbackInput());
    expect(result.blocks.filter((block) => block.taskId === "A").map((block) => [block.startsAt.toISOString(), block.endsAt.toISOString()])).toEqual([
      ["2026-11-02T09:00:00.000Z", "2026-11-02T10:00:00.000Z"],
      ["2026-11-02T15:00:00.000Z", "2026-11-02T16:00:00.000Z"],
    ]);
    expect(result.unscheduled).toEqual([]);
  });

  it.each([
    { name: "insufficient capacity", override: { estimatedMinutes: 125 }, splitAllowed: true, dueAt: null },
    { name: "splitting disabled", override: { estimatedMinutes: 120 }, splitAllowed: false, dueAt: null },
    { name: "hard deadline before the second window", override: { estimatedMinutes: 120, deadlineType: "hard" as const, dueAt: new Date("2026-11-02T15:00:00.000Z") }, splitAllowed: true, dueAt: undefined },
  ])("keeps the task atomic when fallback is infeasible ($name)", ({ override, splitAllowed, dueAt }) => {
    const result = planSchedule(fallbackInput({ ...override, splitAllowed, ...(dueAt === undefined ? {} : { dueAt }) }));
    expect(result.blocks.filter((block) => block.taskId === "A")).toEqual([]);
    expect(result.unscheduled.map((item) => item.taskId)).toContain("A");
  });

  it("does not consume the failed task's slots before scheduling the next eligible task", () => {
    const result = planSchedule(fallbackInput(
      { estimatedMinutes: 125 },
      task("B", { estimatedMinutes: 60, priority: "low" }),
    ));
    const next = result.blocks.find((block) => block.taskId === "B");
    expect(next?.startsAt.toISOString()).toBe("2026-11-02T09:00:00.000Z");
    expect(result.blocks.filter((block) => block.taskId === "A")).toEqual([]);
  });

  it("keeps a successful first-pass movable preference instead of retrying without it", () => {
    const result = planSchedule({
      ...fallbackInput({ estimatedMinutes: 60 }),
      busy: [],
      availability: [{ weekday: 1, start: "09:00", end: "16:00" }],
    });
    expect(result.blocks.find((block) => block.taskId === "A")?.startsAt.toISOString()).toBe("2026-11-02T15:00:00.000Z");
  });
});
