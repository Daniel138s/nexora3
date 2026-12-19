import { describe, expect, it } from "vitest";
import { buildAdaptiveReschedulingSummary } from "./adaptive-rescheduling.js";
import type { PlannerResult } from "./planner.js";

const now = new Date("2026-12-04T09:00:00.000Z");
const baseProposal: PlannerResult = {
  blocks: [
    { taskId: "task-a", title: "Prepare report", startsAt: new Date("2026-12-04T10:00:00.000Z"), endsAt: new Date("2026-12-04T11:00:00.000Z") },
  ],
  taskDecisions: [],
  overflow: [],
  unscheduled: [
    { taskId: "task-b", title: "Review dependency", reason: "Blocked by unfinished prerequisite task(s): Prepare report." },
    { taskId: "task-c", title: "Long focus task", reason: "This task needs one uninterrupted block, but its estimate is longer than the available focus block. Allow splitting or reduce the estimate." },
    { taskId: "task-d", title: "No free slot", reason: "Not enough free time in the next 7 days." },
  ],
  warnings: [],
  summary: {
    tasksConsidered: 4, tasksScheduled: 1, blocksCreated: 1, unscheduledTasks: 3,
    freeWindowMinutes: 240, availableMinutes: 240, maxCapacityMinutes: 360,
    committedMinutes: 60, scheduledMinutes: 60, remainingCapacityMinutes: 240, utilizationPercent: 25,
  },
  days: [],
};

const tasks = [
  { id: "task-a", title: "Prepare report", dueAt: new Date("2026-12-05T12:00:00.000Z"), estimatedMinutes: 60, splitAllowed: true, dependencies: [], missedBlockCount: 2 },
  { id: "task-b", title: "Review dependency", dueAt: null, estimatedMinutes: 45, splitAllowed: true, dependencies: [{ id: "task-a", title: "Prepare report", status: "in_progress" }], missedBlockCount: 0 },
  { id: "task-c", title: "Long focus task", dueAt: null, estimatedMinutes: 240, splitAllowed: false, dependencies: [], missedBlockCount: 1 },
  { id: "task-d", title: "No free slot", dueAt: new Date("2026-12-03T12:00:00.000Z"), estimatedMinutes: 90, splitAllowed: true, dependencies: [], missedBlockCount: 0 },
];

describe("buildAdaptiveReschedulingSummary", () => {
  it("classifies recoverable, dependency-blocked, split-review and capacity-deferred tasks", () => {
    const result = buildAdaptiveReschedulingSummary({ tasks, proposal: baseProposal, now, horizonDays: 7, reason: "too_busy" });
    expect(result.tasksReviewed).toBe(4);
    expect(result.tasksWithMissedBlocks).toBe(2);
    expect(result.missedBlocks).toBe(3);
    expect(result.tasksRecoverableInHorizon).toBe(1);
    expect(result.tasksBlockedOrDeferred).toBe(3);
    expect(result.taskActions.map((item) => item.action)).toEqual([
      "reschedule", "resolve_dependency", "shorten_or_split", "defer_for_capacity",
    ]);
    expect(result.taskActions[3]?.deadlineState).toBe("overdue");
    expect(result.noAutomaticBlockCreation).toBe(true);
    expect(result.elapsedBlocksMarkedMissed).toBe(0);
    expect(result.noTaskDeletion).toBe(true);
    expect(result.noAutomaticDelegation).toBe(true);
  });

  it("does not report a past deadline as recoverable deadline success", () => {
    const result = buildAdaptiveReschedulingSummary({
      tasks: [{ ...tasks[0]!, dueAt: new Date("2026-12-03T12:00:00.000Z") }],
      proposal: { ...baseProposal, blocks: baseProposal.blocks.slice(0, 1), unscheduled: [] },
      now,
      horizonDays: 7,
    });
    expect(result.taskActions[0]?.action).toBe("reschedule");
    expect(result.taskActions[0]?.deadlineState).toBe("overdue");
    expect(result.taskActions[0]?.explanation).toContain("original deadline has already passed");
  });
});
