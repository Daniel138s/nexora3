import { describe, expect, it } from "vitest";
import { buildDecisionBriefing, buildNextActionBriefing } from "../../src/modules/ai/decision-core.js";
import { planSchedule } from "../../src/modules/schedule/planner.js";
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

describe("buildNextActionBriefing", () => {
  function plan(maxDailyMinutes = 240) {
    return planSchedule({
      now,
      timezone: "UTC",
      availability: [{ weekday: 4, start: "09:00", end: "17:00" }],
      tasks: [
        { id: "urgent", title: "Prepare launch notes", priority: "urgent", dueAt: new Date("2026-11-05T18:00:00.000Z"), estimatedMinutes: 150, splitAllowed: true },
        { id: "dependent", title: "Publish launch", priority: "high", dueAt: new Date("2026-11-05T20:00:00.000Z"), estimatedMinutes: 30, dependencies: [{ id: "urgent", title: "Prepare launch notes", status: "todo" }] },
        { id: "later", title: "Read article", priority: "low", dueAt: null, estimatedMinutes: 30 },
      ],
      busy: [],
      horizonDays: 1,
      maxDailyMinutes,
      bufferMinutes: 10,
    });
  }

  it("returns unique next actions in feasible planner order with estimate evidence", () => {
    const result = buildNextActionBriefing({ plan: plan(), generatedAt: now, horizonDays: 1, maxActions: 2 });
    expect(result.nextActions.map((item) => item.taskId)).toEqual(["urgent", "dependent"]);
    expect(result.nextActions[0]?.estimateEvidence?.source).toBe("user_estimate");
    expect(result.nextActions[0]?.minutes).toBeGreaterThan(0);
    expect(result.policy).toEqual({
      writesPerformed: false,
      proposalPersisted: false,
      ranking: "planner-first-feasible-block-v1",
    });
  });

  it("shows unscheduled work and capacity rather than claiming everything fits", () => {
    const result = buildNextActionBriefing({ plan: plan(180), generatedAt: now, horizonDays: 1 });
    expect(result.summary.unscheduledTasks).toBeGreaterThan(0);
    expect(result.unscheduled.length).toBeGreaterThan(0);
    expect(result.dailyCapacity).toHaveLength(1);
    expect(result.limitations.some((item) => item.includes("did not fit safely"))).toBe(true);
  });
});
