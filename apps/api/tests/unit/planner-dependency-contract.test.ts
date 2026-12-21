import { describe, expect, it } from "vitest";
import { planSchedule } from "../../src/modules/schedule/planner.js";

const availability = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: "08:00", end: "12:00" }));

/** Minimal planner input for a UTC day window that starts at `now`. */
const base = {
  now: new Date("2026-12-21T06:00:00.000Z"),
  timezone: "UTC",
  availability,
  busy: [] as Array<{ start: Date; end: Date }>,
  horizonDays: 3,
  maxDailyMinutes: 240,
  bufferMinutes: 0,
};

describe("structured dependency contract in the planner", () => {
  it("starts a dependent task after the last split block of its prerequisite", () => {
    const result = planSchedule({
      ...base,
      tasks: [
        { id: "prereq", title: "Prerequisite", priority: "high", estimatedMinutes: 120, dueAt: null, dependencies: [], splitAllowed: true },
        { id: "dependent", title: "Dependent", priority: "high", estimatedMinutes: 60, dueAt: null, dependencies: [{ id: "prereq", title: "Prerequisite", status: "todo" }] },
      ],
    });
    const prereqBlocks = result.blocks.filter((block) => block.taskId === "prereq");
    const dependentBlocks = result.blocks.filter((block) => block.taskId === "dependent");
    expect(prereqBlocks.length).toBeGreaterThan(0);
    expect(dependentBlocks.length).toBeGreaterThan(0);
    const lastPrereqEnd = Math.max(...prereqBlocks.map((block) => block.endsAt.getTime()));
    expect(Math.min(...dependentBlocks.map((block) => block.startsAt.getTime()))).toBeGreaterThanOrEqual(lastPrereqEnd);
  });

  it("leaves the dependent task unscheduled when its prerequisite cannot be scheduled", () => {
    const result = planSchedule({
      ...base,
      now: new Date("2026-12-21T11:50:00.000Z"),
      horizonDays: 0,
      tasks: [
        { id: "prereq", title: "Prerequisite", priority: "high", estimatedMinutes: 240, dueAt: null },
        { id: "dependent", title: "Dependent", priority: "high", estimatedMinutes: 60, dueAt: null, dependencies: [{ id: "prereq", title: "Prerequisite", status: "todo" }] },
      ],
    });
    expect(result.unscheduled.map((item) => item.taskId)).toContain("prereq");
    expect(result.unscheduled.map((item) => item.taskId)).toContain("dependent");
    expect(result.blocks.some((block) => block.taskId === "dependent")).toBe(false);
  });

  it("does not block on a prerequisite that is already done", () => {
    const result = planSchedule({
      ...base,
      tasks: [
        { id: "dependent", title: "Dependent", priority: "high", estimatedMinutes: 60, dueAt: null, dependencies: [{ id: "prereq", title: "Prerequisite", status: "done" }] },
      ],
    });
    expect(result.unscheduled).toHaveLength(0);
    expect(result.blocks.filter((block) => block.taskId === "dependent").length).toBeGreaterThan(0);
  });

  it("rejects a dependency cycle instead of planning it", () => {
    const result = planSchedule({
      ...base,
      tasks: [
        { id: "a", title: "A", priority: "high", estimatedMinutes: 30, dueAt: null, dependencies: [{ id: "b", title: "B", status: "todo" }] },
        { id: "b", title: "B", priority: "high", estimatedMinutes: 30, dueAt: null, dependencies: [{ id: "a", title: "A", status: "todo" }] },
      ],
    });
    expect(result.blocks).toHaveLength(0);
    expect(result.unscheduled.map((item) => item.taskId).sort()).toEqual(["a", "b"]);
    expect(result.unscheduled.every((item) => /circular|prerequisite/i.test(item.reason))).toBe(true);
  });

  it("ignores legacy blockedBy strings when structured dependencies are supplied", () => {
    const result = planSchedule({
      ...base,
      tasks: [
        { id: "dependent", title: "Dependent", priority: "high", estimatedMinutes: 60, dueAt: null, dependencies: [], blockedBy: ["stale legacy label"] },
      ],
    });
    expect(result.unscheduled).toHaveLength(0);
    expect(result.blocks.filter((block) => block.taskId === "dependent").length).toBeGreaterThan(0);
  });
});
