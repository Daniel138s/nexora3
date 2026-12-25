import { describe, expect, it } from "vitest";
import { ALL_TOOL_NAMES, READ_TOOL_NAMES, WRITE_TOOL_NAMES, getTool, toolDefinitions } from "../../src/modules/ai/ai.tools.js";

describe("AI tool registry", () => {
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
    ]));
  });

  it("can produce a small schema set for a single chat intent", () => {
    expect(toolDefinitions(["list_tasks"]).map((tool) => tool.name)).toEqual(["list_tasks"]);
    expect(toolDefinitions([])).toEqual([]);
  });

  it("keeps workspace context tools read-only and mutations approval-gated", () => {
    for (const name of ["list_goals", "list_my_work_tasks", "list_projects", "list_routines", "get_calendar", "get_my_work_calendar", "get_focus_insights", "list_workspace_members", "search_documents", "search_workspace", "get_team_analytics", "get_project_timeline", "propose_reschedule"]) {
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

describe("tool catalog understandability (v18.90)", () => {
  it("partitions every registered tool into read/write catalogs", () => {
    expect(ALL_TOOL_NAMES.length).toBe(READ_TOOL_NAMES.length + WRITE_TOOL_NAMES.length);
    expect(new Set(ALL_TOOL_NAMES).size).toBe(ALL_TOOL_NAMES.length);
    for (const name of ALL_TOOL_NAMES) expect(getTool(name)).toBeTruthy();
  });

  it("gives every tool a substantive description the model can act on", () => {
    for (const tool of toolDefinitions()) {
      expect(tool.description.length, tool.name).toBeGreaterThanOrEqual(70);
    }
  });

  it("documents id chaining on the discovery and mutation tools", () => {
    const byName = new Map(toolDefinitions().map((tool) => [tool.name, tool.description]));
    expect(byName.get("list_my_work_tasks")).toContain("pass task ids to propose_schedule");
    expect(byName.get("list_goals")).toContain("pass a goal id to goal_intelligence");
    expect(byName.get("propose_schedule")).toContain("commit_schedule(proposalId, scenarioId)");
    expect(byName.get("create_task")).toContain("calendarBlock");
    expect(byName.get("search_workspace")).toContain("instead of guessing");
  });

  it("covers the whole project: goal structure, drafts, pending actions, reminders (v18.91)", () => {
    expect(ALL_TOOL_NAMES.length).toBe(55);
    expect(READ_TOOL_NAMES.length).toBe(24);
    expect(WRITE_TOOL_NAMES.length).toBe(31);
    for (const name of ["create_goal", "update_goal", "delete_goal", "create_key_result", "update_key_result_value",
      "delete_key_result", "create_milestone", "update_milestone", "delete_milestone", "apply_goal_plan",
      "list_pending_actions", "list_goal_plan_drafts", "list_reminders", "create_reminder",
      "list_focus_sessions", "create_focus_session", "update_focus_session", "list_notifications",
      "mark_notification_read", "mark_all_notifications_read",
      // v18.93: the agent itself approves/rejects pending actions by id
      // after the user explicitly confirms in conversation.
      "approve_pending_action", "reject_pending_action"]) {
      expect(ALL_TOOL_NAMES, name).toContain(name);
      expect(getTool(name)?.description.length, name).toBeGreaterThanOrEqual(70);
    }
    const byName = new Map(toolDefinitions().map((tool) => [tool.name, tool.description]));
    expect(byName.get("list_goals")).toContain("create_goal");
    expect(byName.get("create_goal")).toContain("create_key_result");
    expect(byName.get("create_key_result")).toContain("update_key_result_value");
    expect(byName.get("apply_goal_plan")).toContain("list_goal_plan_drafts");
    expect(byName.get("propose_goal_plan")).toContain("apply_goal_plan");
    expect(byName.get("list_pending_actions")).toContain("approve");
    expect(byName.get("list_pending_actions")).toContain("arguments");
    expect(byName.get("approve_pending_action")).toContain("list_pending_actions");
    expect(byName.get("reject_pending_action")).toContain("list_pending_actions");
    expect(getTool("approve_pending_action")?.mode).toBe("write");
    expect(getTool("reject_pending_action")?.mode).toBe("write");
    expect(byName.get("create_focus_session")).toContain("update_focus_session");
    expect(byName.get("list_notifications")).toContain("mark_notification_read");
    expect(byName.get("mark_notification_read")).toContain("list_notifications");
  });

  it("ships a compact model-facing schema without regex patterns or annotation noise", () => {
    const definitions = toolDefinitions();
    expect(definitions.length).toBe(55);
    const violations: string[] = [];
    const walk = (node: unknown, path: string): void => {
      if (Array.isArray(node)) return node.forEach((value, index) => walk(value, `${path}[${index}]`));
      if (node && typeof node === "object") {
        for (const [key, value] of Object.entries(node)) {
          if (key === "pattern" || key === "additionalProperties" || key === "title" || key === "$schema") {
            violations.push(`${path}.${key}`);
          }
          walk(value, `${path}.${key}`);
        }
      }
    };
    for (const definition of definitions) walk(definition.inputSchema, definition.name);
    expect(violations).toEqual([]);

    // Nullable unions collapse to a type array; bounds are preserved.
    const createRoutine = definitions.find((tool) => tool.name === "create_routine")?.inputSchema as {
      properties?: Record<string, { type?: unknown; maxLength?: unknown }>;
    };
    expect(createRoutine.properties?.description?.type).toEqual(["string", "null"]);
    expect(createRoutine.properties?.description?.maxLength).toBe(2000);

    // Core selection semantics survive the diet: names, types, required, enums.
    const createTask = definitions.find((tool) => tool.name === "create_task")?.inputSchema as {
      properties?: Record<string, unknown>;
      required?: string[];
    };
    expect(createTask.properties?.title).toBeTruthy();
    expect(createTask.required).toContain("title");
  });
});
