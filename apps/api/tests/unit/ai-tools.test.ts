import { describe, expect, it } from "vitest";
import { getTool, toolDefinitions, validateToolRegistry } from "../../src/modules/ai/ai.tools.js";

describe("AI tool registry", () => {
  it("attaches mandatory effect policy and keeps persistent drafts out of Prefetch", () => {
    expect(() => validateToolRegistry()).not.toThrow();
    for (const name of ["propose_goal_plan", "propose_schedule", "propose_reschedule"]) {
      expect(getTool(name)?.policy).toMatchObject({ dispatch: "draft", prefetch: false, approval: "review" });
      expect(getTool(name)?.policy.effects).toContain("draft_persistence");
    }
    for (const name of ["create_task", "commit_schedule", "delete_task"]) {
      expect(getTool(name)?.policy).toMatchObject({ dispatch: "approval_write", prefetch: false, approval: "required" });
    }
    expect(getTool("list_tasks")?.policy).toMatchObject({ dispatch: "query", prefetch: true, approval: "none" });
  });
  it("exposes context tools for goals, projects, routines, calendar, and focus history", () => {
    const names = toolDefinitions().map((tool) => tool.name);
    expect(names).toEqual(expect.arrayContaining([
      "list_goals",
      "list_my_work_tasks",
      "list_projects",
      "list_routines",
      "get_calendar",
      "get_my_work_calendar",
      "get_focus_insights",
      "list_workspace_members",
      "search_documents",
      "search_workspace",
      "get_team_analytics",
      "get_project_timeline",
      "create_task_recurrence",
      "propose_reschedule",
      "update_calendar_block",
      "delete_calendar_block",
      "get_recent_auto_changes",
    ]));
  });

  it("exposes recent automatic changes as a bounded read-only tool", () => {
    const tool = getTool("get_recent_auto_changes");
    expect(tool?.mode).toBe("read");
    expect(tool?.schema.safeParse({}).success).toBe(true);
    expect(tool?.schema.safeParse({ limit: 21 }).success).toBe(false);
  });

  it("can produce a small schema set for a single chat intent", () => {
    expect(toolDefinitions(["list_tasks"]).map((tool) => tool.name)).toEqual(["list_tasks"]);
    expect(toolDefinitions([])).toEqual([]);
  });

  it("keeps workspace context tools read-only and mutations approval-gated", () => {
    for (const name of ["list_goals", "list_my_work_tasks", "list_projects", "list_routines", "get_calendar", "get_my_work_calendar", "get_focus_insights", "list_workspace_members", "search_documents", "search_workspace", "get_team_analytics", "get_project_timeline", "propose_reschedule", "get_recent_auto_changes"]) {
      expect(getTool(name)?.mode).toBe("read");
    }
    for (const name of ["create_task", "create_task_recurrence", "update_task", "delete_task", "update_calendar_block", "delete_calendar_block", "create_project", "update_project", "create_document", "update_document"]) {
      expect(getTool(name)?.mode).toBe("write");
    }
  });

  it("validates bounded recovery requests and keeps them read-only until commit approval", () => {
    const recovery = getTool("propose_reschedule");
    expect(recovery?.mode).toBe("read");
    expect(recovery?.schema.safeParse({ horizonDays: 7, reason: "too_busy", notes: "Unexpected work" }).success).toBe(true);
    expect(recovery?.schema.safeParse({ horizonDays: 31 }).success).toBe(false);
    expect(recovery?.schema.safeParse({ reason: "invented" }).success).toBe(false);
  });

  it("requires a proposal id and scenario when applying a unified My Work plan", () => {
    const commit = getTool("commit_schedule");
    expect(commit?.schema.safeParse({ proposalId: "00000000-0000-4000-8000-000000000001", scenarioId: "balanced" }).success).toBe(true);
    expect(commit?.schema.safeParse({ proposalId: "00000000-0000-4000-8000-000000000001" }).success).toBe(false);
    expect(commit?.schema.safeParse({ scenarioId: "balanced" }).success).toBe(false);
    expect(commit?.schema.safeParse({ blocks: [{ title: "Focus", startsAt: "2026-12-10T09:00:00Z", endsAt: "2026-12-10T10:00:00Z" }] }).success).toBe(true);
    expect(commit?.schema.safeParse({ workspaceTarget: "personal", blocks: [{ title: "Study", startsAt: "2026-12-10T09:00:00Z", endsAt: "2026-12-10T10:00:00Z" }] }).success).toBe(true);
    expect(commit?.schema.safeParse({ workspaceTarget: "selected", blocks: [{ title: "Team meeting", startsAt: "2026-12-10T09:00:00Z", endsAt: "2026-12-10T10:00:00Z" }] }).success).toBe(true);
    expect(commit?.schema.safeParse({ proposalId: "00000000-0000-4000-8000-000000000001", scenarioId: "balanced", workspaceTarget: "personal" }).success).toBe(false);
    expect(commit?.schema.safeParse({ proposalId: "00000000-0000-4000-8000-000000000001", scenarioId: "balanced", blocks: [{ title: "Focus", startsAt: "2026-12-10T09:00:00Z", endsAt: "2026-12-10T10:00:00Z" }] }).success).toBe(false);
  });

  it("rejects a task whose end time is not after its start time", () => {
    const create = getTool("create_task");
    expect(create?.schema.safeParse({
      title: "Study",
      startAt: "2026-12-10T09:00:00+03:30",
      dueAt: "2026-12-10T10:00:00+03:30",
    }).success).toBe(true);
    expect(create?.schema.safeParse({
      title: "Study",
      startAt: "2026-12-10T10:00:00+03:30",
      dueAt: "2026-12-10T09:00:00+03:30",
    }).success).toBe(false);
    expect(create?.schema.safeParse({
      title: "Study",
      startAt: "2026-12-10T09:00:00+03:30",
      dueAt: "2026-12-10T09:00:00+03:30",
    }).success).toBe(false);
  });

  it("accepts one atomic task-plus-calendar action only when both time ranges match", () => {
    const create = getTool("create_task");
    const startsAt = "2026-12-07T11:30:00.000Z";
    const endsAt = "2026-12-07T12:30:00.000Z";
    expect(create?.schema.safeParse({
      title: "Study chemistry",
      startAt: startsAt,
      dueAt: endsAt,
      calendarBlock: { startsAt, endsAt },
    }).success).toBe(true);
    expect(create?.schema.safeParse({
      title: "Study chemistry",
      startAt: startsAt,
      dueAt: endsAt,
      calendarBlock: { startsAt: "2026-12-07T12:00:00.000Z", endsAt },
    }).success).toBe(false);
  });

  it("rejects reversed or overly broad calendar ranges", () => {
    const calendar = getTool("get_calendar");
    expect(calendar).toBeDefined();
    expect(getTool("get_my_work_calendar")?.schema.safeParse({ from: "2026-11-01T00:00:00Z", to: "2026-11-02T00:00:00Z" }).success).toBe(true);
    const parse = (from: string, to: string) => calendar!.schema.safeParse({ from, to });
    expect(parse("2026-11-01T12:00:00Z", "2026-11-01T10:00:00Z").success).toBe(false);
    expect(parse("2026-11-01T00:00:00Z", "2027-01-15T00:00:00Z").success).toBe(false);
    expect(parse("2026-11-01T00:00:00Z", "2026-11-08T00:00:00Z").success).toBe(true);
  });
  it("supports compact query filters used by the chat prefetch router", () => {
    expect(getTool("list_tasks")?.schema.safeParse({ priority: "urgent", overdue: true, limit: 10 }).success).toBe(true);
    expect(getTool("list_workspace_members")?.schema.safeParse({ countOnly: true, limit: 1 }).success).toBe(true);
    expect(getTool("list_workspace_members")?.schema.safeParse({ query: "Maya", countOnly: false, limit: 100 }).success).toBe(true);
    expect(getTool("list_goals")?.schema.safeParse({ limit: 1 }).success).toBe(true);
    expect(getTool("list_my_work_tasks")?.schema.safeParse({ overdue: true, status: "done" }).success).toBe(false);
    expect(getTool("list_projects")?.schema.safeParse({ limit: 1 }).success).toBe(true);
  });

  it("registers approval-gated calendar block update and deletion tools", () => {
    const update = getTool("update_calendar_block");
    const deletion = getTool("delete_calendar_block");
    expect(update?.mode).toBe("write");
    expect(deletion?.mode).toBe("write");
    expect(update?.schema.safeParse({ blockId: "00000000-0000-4000-8000-000000000001", targetDay: "day_after_tomorrow" }).success).toBe(true);
    expect(update?.schema.safeParse({ blockId: "00000000-0000-4000-8000-000000000001", targetDate: "2026-12-07" }).success).toBe(true);
    expect(update?.schema.safeParse({ blockId: "00000000-0000-4000-8000-000000000001", startsAt: "2026-12-07T17:30:00Z", endsAt: "2026-12-07T18:30:00Z" }).success).toBe(true);
    expect(update?.schema.safeParse({ blockId: "00000000-0000-4000-8000-000000000001", targetDay: "day_after_tomorrow", startsAt: "2026-12-07T17:30:00Z", endsAt: "2026-12-07T18:30:00Z" }).success).toBe(false);
    expect(update?.schema.safeParse({ blockId: "00000000-0000-4000-8000-000000000001", startsAt: "2026-12-07T18:30:00Z" }).success).toBe(false);
    expect(deletion?.schema.safeParse({ blockId: "00000000-0000-4000-8000-000000000001" }).success).toBe(true);
    expect(deletion?.schema.safeParse({ blockId: "not-a-uuid" }).success).toBe(false);
  });

  it("registers task deletion as an approval-gated write with a UUID target", () => {
    const deletion = getTool("delete_task");
    expect(deletion?.mode).toBe("write");
    expect(deletion?.schema.safeParse({ taskId: "00000000-0000-4000-8000-000000000001" }).success).toBe(true);
    expect(deletion?.schema.safeParse({ taskId: "not-a-uuid" }).success).toBe(false);
  });

});
