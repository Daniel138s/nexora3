import { describe, expect, it } from "vitest";
import { buildNextActionBriefing } from "../../src/modules/ai/decision-core.js";
import { planSchedule } from "../../src/modules/schedule/planner.js";
import { myWorkNextActionsQuerySchema } from "../../src/modules/my-work/scheduling.schema.js";

const now = new Date("2026-11-05T10:00:00.000Z");

describe("planner-backed next-action briefing", () => {
  it("defaults the Today endpoint to a one-day horizon and bounds explicit requests", () => {
    expect(myWorkNextActionsQuerySchema.parse({})).toEqual({ horizonDays: 1 });
    expect(myWorkNextActionsQuerySchema.parse({ horizonDays: "7" })).toEqual({ horizonDays: 7 });
    expect(myWorkNextActionsQuerySchema.safeParse({ horizonDays: "15" }).success).toBe(false);
  });

  it("surfaces only feasible blocks and preserves dependencies, capacity, and read-only policy", () => {
    const plan = planSchedule({
      now,
      timezone: "UTC",
      availability: [{ weekday: 4, start: "09:00", end: "17:00" }],
      tasks: [
        { id: "ready", title: "Prepare the report", priority: "high", dueAt: new Date("2026-11-05T18:00:00.000Z"), estimatedMinutes: 60 },
        { id: "blocked", title: "Send the report", priority: "urgent", dueAt: new Date("2026-11-05T19:00:00.000Z"), estimatedMinutes: 30, dependencies: [{ id: "external-prerequisite", title: "Approve the data", status: "todo" }] },
      ],
      busy: [],
      horizonDays: 1,
      maxDailyMinutes: 240,
      bufferMinutes: 10,
    });

    const briefing = buildNextActionBriefing({ plan, generatedAt: now, horizonDays: 1 });
    expect(briefing.nextActions.map((action) => action.taskId)).toEqual(["ready"]);
    expect(briefing.unscheduled.some((task) => task.taskId === "blocked")).toBe(true);
    expect(briefing.summary.availableMinutes).toBeGreaterThan(0);
    expect(briefing.policy).toEqual({
      writesPerformed: false,
      proposalPersisted: false,
      ranking: "planner-first-feasible-block-v1",
    });
  });

  it("never describes an over-capacity task as a recommended next action", () => {
    const plan = planSchedule({
      now,
      timezone: "UTC",
      availability: [{ weekday: 4, start: "09:00", end: "17:00" }],
      tasks: [{ id: "too-long", title: "A task that cannot fit", priority: "urgent", dueAt: null, estimatedMinutes: 240, splitAllowed: false }],
      busy: [],
      horizonDays: 1,
      maxDailyMinutes: 120,
      bufferMinutes: 10,
    });

    const briefing = buildNextActionBriefing({ plan, generatedAt: now, horizonDays: 1 });
    expect(briefing.nextActions).toEqual([]);
    expect(briefing.unscheduled[0]?.taskId).toBe("too-long");
    expect(briefing.summary.unscheduledTasks).toBe(1);
  });
});
