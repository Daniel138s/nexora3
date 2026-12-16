import { describe, expect, it } from "vitest";
import { SUMMARY_LIMITS, shapeWorkspaceSummary, type WorkspaceSummaryRows } from "../../src/modules/ai/workspace-context.js";

const now = new Date("2026-11-01T10:00:00.000Z");

function rows(overrides: Partial<WorkspaceSummaryRows> = {}): WorkspaceSummaryRows {
  return {
    workspace: { id: "workspace-1", name: "Personal Workspace", type: "personal" },
    now,
    timezone: "Asia/Tehran",
    locale: "fa",
    maxDailyWorkMinutes: 360,
    bufferMinutes: 10,
    counts: { openTasks: 40, overdueTasks: 2, activeGoals: 5, activeProjects: 6, activeRoutines: 8 },
    tasks: Array.from({ length: 30 }, (_, i) => ({ id: `t${i}`, title: "x".repeat(500), priority: "high", dueAt: now, estimatedMinutes: 30 })),
    goals: Array.from({ length: 20 }, (_, i) => ({ id: `g${i}`, title: "y".repeat(500), deadline: null })),
    calendar: Array.from({ length: 30 }, () => ({ title: "z".repeat(500), startsAt: now, endsAt: now })),
    ...overrides,
  };
}

describe("shapeWorkspaceSummary", () => {
  it("caps every list and truncates long titles regardless of input size", () => {
    const summary = shapeWorkspaceSummary(rows());
    expect(summary.topOpenTasks).toHaveLength(SUMMARY_LIMITS.tasks);
    expect(summary.activeGoalsByDeadline).toHaveLength(SUMMARY_LIMITS.goals);
    expect(summary.nextCalendarBlocks).toHaveLength(SUMMARY_LIMITS.calendar);
    expect(summary.topOpenTasks[0]?.title.length).toBe(120);
    expect(JSON.stringify(summary).length).toBeLessThan(4000);
  });

  it("keeps exact totals so the model never mistakes the sample for everything", () => {
    expect(shapeWorkspaceSummary(rows()).counts.openTasks).toBe(40);
  });

  it("formats dates in the account timezone and keeps ids needed for write tools", () => {
    const summary = shapeWorkspaceSummary(rows({ tasks: [{ id: "t1", title: "a", priority: "low", dueAt: new Date("2026-11-01T22:00:00Z"), estimatedMinutes: null }] }));
    expect(summary.today).toBe("2026-11-01");
    expect(summary.topOpenTasks[0]).toMatchObject({ id: "t1", due: "2026-11-02" });
  });
});
