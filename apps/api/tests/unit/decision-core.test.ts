import { describe, expect, it } from "vitest";
import { buildDecisionBriefing } from "../../src/modules/ai/decision-core.js";
import { shapeWorkspaceSummary, type WorkspaceSummaryRows } from "../../src/modules/ai/workspace-context.js";

const now = new Date("2026-11-05T10:00:00.000Z");
function workspace(overrides: Partial<WorkspaceSummaryRows> = {}) {
  return shapeWorkspaceSummary({
    workspace: { id: "workspace-1", name: "Personal Workspace", type: "personal" },
    now, timezone: "Asia/Tehran", locale: "fa", maxDailyWorkMinutes: 360, bufferMinutes: 10,
    counts: { openTasks: 4, overdueTasks: 1, activeGoals: 2, activeProjects: 1, activeRoutines: 3 },
    tasks: [
      { id: "late", title: "Overdue high", priority: "high", dueAt: new Date("2026-11-04T10:00:00.000Z"), estimatedMinutes: 60 },
      { id: "today", title: "Due today", priority: "low", dueAt: new Date("2026-11-05T10:00:00.000Z"), estimatedMinutes: 20 },
      { id: "soon", title: "Due soon", priority: "medium", dueAt: new Date("2026-11-07T10:00:00.000Z"), estimatedMinutes: 45 },
      { id: "later", title: "No due date", priority: "low", dueAt: null, estimatedMinutes: null },
    ], goals: [], calendar: [], ...overrides,
  });
}

describe("buildDecisionBriefing", () => {
  it("ranks overdue work before due-today work and explains the ranking", () => {
    const result = buildDecisionBriefing(workspace(), now);
    expect(result.nextBestTasks[0]).toMatchObject({ id: "late", reasons: expect.arrayContaining(["overdue", "high_priority"]) });
    expect(result.nextBestTasks[1]).toMatchObject({ id: "today", reasons: expect.arrayContaining(["due_today", "short_task"]) });
  });

  it("explains urgent priority in the decision reasons", () => {
    const result = buildDecisionBriefing(workspace({
      counts: { openTasks: 1, overdueTasks: 0, activeGoals: 0, activeProjects: 0, activeRoutines: 0 },
      tasks: [{ id: "urgent", title: "Urgent task", priority: "urgent", dueAt: null, estimatedMinutes: 60 }],
    }), now);
    expect(result.nextBestTasks[0]).toMatchObject({
      id: "urgent",
      reasons: expect.arrayContaining(["urgent_priority"]),
    });
  });

  it("reports sample limitations instead of pretending it ranked every task", () => {
    const result = buildDecisionBriefing(workspace({ counts: { openTasks: 24, overdueTasks: 0, activeGoals: 0, activeProjects: 0, activeRoutines: 0 } }), now);
    expect(result.workload.sampleIsPartial).toBe(true);
    expect(result.limitations.some((item) => item.includes("Only 4 of 24"))).toBe(true);
    expect(result.attention.some((item) => item.code === "high_backlog")).toBe(true);
  });

  it("is read-only and does not invent a deadline for undated tasks", () => {
    const result = buildDecisionBriefing(workspace({
      counts: { openTasks: 1, overdueTasks: 0, activeGoals: 0, activeProjects: 0, activeRoutines: 0 },
      tasks: [{ id: "later", title: "No due date", priority: "low", dueAt: null, estimatedMinutes: null }],
    }), now);
    const undated = result.nextBestTasks.find((task) => task.id === "later");
    expect(undated?.dueInDays).toBeNull();
    expect(result.policy.writesPerformed).toBe(false);
  });
});
