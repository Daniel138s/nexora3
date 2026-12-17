import { describe, expect, it } from "vitest";
import { AppError } from "../../src/common/errors/app-error.js";
import { classifyPrefetchFailure, compactPrefetchValue, formatPrefetch, planPrefetch, remainingToolNames } from "../../src/modules/ai/chat-prefetch.js";
import { selectChatToolNames } from "../../src/modules/ai/chat-context-router.js";

const now = new Date("2026-11-07T10:00:00.000Z");

describe("planPrefetch", () => {
  it("maps common read tools to smaller bounded arguments", () => {
    const calls = planPrefetch(["list_tasks", "get_calendar", "get_progress"], now);
    expect(calls.map((c) => c.tool)).toEqual(["list_tasks", "list_tasks", "get_calendar", "get_progress"]);
    expect(calls[0]!.input).toEqual({ status: "todo", limit: 8 });
    expect(calls[1]!.input).toEqual({ status: "in_progress", limit: 6 });
    expect(calls[2]!.input).toMatchObject({ from: now.toISOString(), to: "2026-11-14T10:00:00.000Z", limit: 12 });
  });

  it("prefetches the user's personal and assigned team tasks through My Work", () => {
    expect(planPrefetch(["list_my_work_tasks"], now, "Show my overdue tasks")).toEqual([
      { tool: "list_my_work_tasks", input: { overdue: true, limit: 10 } },
    ]);
    expect(planPrefetch(["list_my_work_tasks"], now, "Show all my tasks")[0]!.input).toEqual({ status: "all", limit: 14 });
    expect(planPrefetch(["list_my_work_tasks"], now, "How many tasks do I have?")[0]!.input).toEqual({ status: "open", limit: 1 });
  });

  it("prefetches the unified read-only planner once and narrows today's horizon", () => {
    expect(planPrefetch(["get_my_work_next_actions"], now, "What should I do today?")).toEqual([
      { tool: "get_my_work_next_actions", input: { horizonDays: 1 } },
    ]);
    expect(planPrefetch(["get_my_work_next_actions"], now, "بیا برنامه منو نگاه کن ببین باید چی کارا بکنم")).toEqual([
      { tool: "get_my_work_next_actions", input: { horizonDays: 7 } },
    ]);
  });

  it("uses an overdue-only query instead of loading every open task", () => {
    expect(planPrefetch(["list_tasks"], now, "Show my overdue tasks")).toEqual([
      { tool: "list_tasks", input: { overdue: true, limit: 10 } },
    ]);
  });

  it("selects completed, in-progress or all task slices when explicitly requested", () => {
    expect(planPrefetch(["list_tasks"], now, "Show completed tasks")[0]!.input).toEqual({ status: "done", limit: 8 });
    expect(planPrefetch(["list_tasks"], now, "What is in progress?")[0]!.input).toEqual({ status: "in_progress", limit: 10 });
    expect(planPrefetch(["list_tasks"], now, "Show all my tasks")[0]!.input).toEqual({ limit: 14 });
  });

  it("tailors analytics, project, routine and calendar reads to the question", () => {
    const capacity = planPrefetch(["get_team_analytics"], now, "Show team capacity and workload");
    expect(capacity[0]!.input).toEqual({ view: "capacity" });

    const archived = planPrefetch(["list_projects"], now, "Show archived projects");
    expect(archived[0]!.input).toEqual({ status: "archived", limit: 6 });
    const projectCount = planPrefetch(["list_projects"], now, "How many projects do I have?");
    expect(projectCount[0]!.input).toEqual({ limit: 1 });
    const memberCount = planPrefetch(["list_workspace_members"], now, "How many team members are there?");
    expect(memberCount[0]!.input).toEqual({ countOnly: true, limit: 1 });

    const routines = planPrefetch(["list_routines"], now, "Show inactive routines");
    expect(routines[0]!.input).toEqual({ activeOnly: false });

    const pastCalendar = planPrefetch(["get_calendar"], now, "Show my meetings from last week");
    expect(pastCalendar[0]!.input).toMatchObject({ from: "2026-10-31T10:00:00.000Z", to: now.toISOString() });
    const yesterday = planPrefetch(["get_calendar"], now, "Show my meetings yesterday");
    expect(yesterday[0]!.input.from).toBe("2026-11-06T10:00:00.000Z");

    const focus = planPrefetch(["get_focus_insights"], now, "Show focus history for the last 90 days");
    expect(focus[0]!.input).toEqual({ days: 90 });

    const goalCount = planPrefetch(["list_goals"], now, "How many goals do I have?");
    expect(goalCount[0]!.input).toEqual({ limit: 1 });
  });

  it("filters high-priority task reads before injecting them into the prompt", () => {
    const calls = planPrefetch(["list_tasks"], now, "Show my urgent tasks");
    expect(calls).toEqual([
      { tool: "list_tasks", input: { status: "todo", limit: 8, priority: "urgent" } },
      { tool: "list_tasks", input: { status: "in_progress", limit: 6, priority: "urgent" } },
    ]);
  });

  it("keeps member lookup in the tool transcript for task assignment", () => {
    expect(planPrefetch(["list_workspace_members"], now, "Create a task called Release notes and assign it to Maya")).toEqual([]);
    expect(planPrefetch(["list_workspace_members"], now, "یه تسک با عنوان گزارش بساز و به مایا واگذار کن")).toEqual([]);
    expect(planPrefetch(["list_workspace_members"], now, "How many team members are there?")).toEqual([
      { tool: "list_workspace_members", input: { countOnly: true, limit: 1 } },
    ]);
  });

  it("never prefetches write tools or unknown names", () => {
    expect(planPrefetch(["create_task", "update_task", "create_project", "drop_database"], now)).toEqual([]);
  });

  it("covers every read tool the insight router can safely prefetch", () => {
    const names = selectChatToolNames("workspace_insight", "show my tasks goals projects routines calendar focus progress schedule team capacity and members");
    const planned = new Set(planPrefetch(names, now).map((c) => c.tool));
    for (const name of names) {
      if (["search_workspace", "search_documents", "get_project_timeline"].includes(name)) continue;
      expect(planned.has(name)).toBe(true);
    }
  });

  it("does not retry permission-denied reads, but keeps retrieval failures available for one fallback", () => {
    const selected = ["get_my_work_next_actions"];
    const calls = planPrefetch(selected, now, "What should I do today?");
    const denied = [{ tool: selected[0]!, ok: false, content: "Permission denied.", failureCategory: "permission_denied" as const }];
    expect(remainingToolNames(selected, calls, denied)).toEqual([]);
    expect(formatPrefetch(denied)).toMatchObject({ get_my_work_next_actions: { toolError: { category: "permission_denied" } } });
    expect(remainingToolNames(selected, calls, [{ ...denied[0]!, failureCategory: "retrieval_failed" }])).toEqual(selected);
    expect(classifyPrefetchFailure(new AppError("forbidden", 403))).toBe("permission_denied");
    expect(classifyPrefetchFailure(new Error("database unavailable"))).toBe("retrieval_failed");
  });

  it("keeps query-specific tools available when other tools are prefetched", () => {
    const selected = ["list_projects", "search_documents"];
    const calls = planPrefetch(selected, now);
    expect(remainingToolNames(selected, calls)).toEqual(["search_documents"]);
    expect(remainingToolNames(selected, calls, [
      { tool: "list_projects", ok: true, content: "{}" },
    ])).toEqual(["search_documents"]);
    const taskCalls = planPrefetch(["list_tasks"], now);
    expect(remainingToolNames(["list_tasks"], taskCalls, [
      { tool: "list_tasks", ok: true, content: "{}" },
      { tool: "list_tasks", ok: false, content: "unavailable" },
    ])).toEqual(["list_tasks"]);
    expect(remainingToolNames(["list_tasks"], taskCalls, [
      { tool: "list_tasks", ok: true, content: '{"truncated":true,"preview":"partial"}' },
      { tool: "list_tasks", ok: true, content: "{}" },
    ])).toEqual(["list_tasks"]);
  });
});

describe("compactPrefetchValue", () => {
  it("keeps the recommendation and calendar facts while bounding planner context", () => {
    const result = compactPrefetchValue("get_my_work_next_actions", {
      version: 1,
      horizonDays: 7,
      summary: { scheduledTasks: 1 },
      nextActions: [{ taskId: "t1", title: "Write report", startsAt: "2026-11-08T09:00:00Z", endsAt: "2026-11-08T10:00:00Z", minutes: 60, secret: "omit" }],
      recommendedNextAction: { taskId: "t1", title: "Write report", startsAt: "2026-11-08T09:00:00Z" },
      calendarCommitments: Array.from({ length: 14 }, (_, index) => ({ title: `Meeting ${index}`, startsAt: `2026-11-${String(index + 1).padStart(2, "0")}T09:00:00Z`, secret: "omit" })),
      proposalPersisted: false,
      writesPerformed: false,
      unscheduled: [{ taskId: "secret-id", title: "Blocked work", reason: "No safe capacity", privateData: "omit" }],
      dailyCapacity: [{ date: "2026-11-08", availableMinutes: 60, remainingCapacityMinutes: 20, privateData: "omit" }],
      snapshotHash: "omit",
    }) as Record<string, unknown>;
    expect(result).toMatchObject({ horizonDays: 7, proposalPersisted: false, writesPerformed: false });
    expect((result.nextActions as Array<Record<string, unknown>>)[0]).toMatchObject({ taskId: "t1", title: "Write report" });
    expect((result.nextActions as Array<Record<string, unknown>>)[0]).not.toHaveProperty("secret");
    expect((result.calendarCommitments as unknown[])).toHaveLength(10);
    expect(result.unscheduled).toEqual([{ title: "Blocked work", reason: "No safe capacity" }]);
    expect(result.dailyCapacity).toEqual([{ date: "2026-11-08", availableMinutes: 60, remainingCapacityMinutes: 20 }]);
    expect(result).not.toHaveProperty("snapshotHash");
  });

  it("preserves workspace labels in the user-wide calendar context", () => {
    const result = compactPrefetchValue("get_my_work_calendar", {
      sampleMayBeTruncated: false,
      items: [{ kind: "schedule_block", title: "Prepare report", startsAt: "2026-11-02T09:00:00Z", endsAt: "2026-11-02T10:00:00Z", workspace: { id: "w1", name: "Product Team", type: "team" }, task: { id: "t1", title: "Prepare report", status: "todo" }, secret: "omit" }],
    }) as { items: Array<Record<string, unknown>> };
    expect(result.items[0]).toMatchObject({ workspace: { name: "Product Team", type: "team" }, task: { title: "Prepare report" } });
    expect(result.items[0]).not.toHaveProperty("secret");
  });

  it("keeps My Work task source context while removing unrelated fields", () => {
    const result = compactPrefetchValue("list_my_work_tasks", {
      total: 1,
      sampleMayBeTruncated: false,
      items: [{ id: "t1", title: "Prepare report", status: "todo", priority: "high", source: "team", dueAt: "2026-11-10T09:00:00Z", workspace: { id: "w1", name: "Product Team", role: "member" }, project: { id: "p1", name: "Launch", color: "red" }, secret: "omit" }],
    }) as { items: Array<Record<string, unknown>> };
    expect(result.items[0]).toMatchObject({ id: "t1", source: "team", workspace: { name: "Product Team", role: "member" }, project: { name: "Launch" } });
    expect(result.items[0]).not.toHaveProperty("secret");
  });

  it("removes member email addresses from read-only context", () => {
    const result = compactPrefetchValue("list_workspace_members", [{ id: "u1", name: "Alex", role: "member", email: "private@example.com" }]) as Array<Record<string, unknown>>;
    expect(result[0]).toEqual({ id: "u1", name: "Alex", role: "member" });
    const count = compactPrefetchValue("list_workspace_members", { total: 4, items: [], sampleMayBeTruncated: false }) as Record<string, unknown>;
    expect(count).toEqual({ total: 4, items: [], sampleMayBeTruncated: false });
  });

  it("preserves exact goal and project totals while trimming list payloads", () => {
    const goals = compactPrefetchValue("list_goals", { total: 17, sampleMayBeTruncated: true, items: [{ id: "g1", title: "Launch", status: "active", description: "long" }] }) as Record<string, unknown>;
    expect(goals).toMatchObject({ total: 17, sampleMayBeTruncated: true });
    expect((goals.items as Array<Record<string, unknown>>)[0]).not.toHaveProperty("description");

    const projects = compactPrefetchValue("list_projects", { total: 9, sampleMayBeTruncated: true, items: [{ id: "p1", name: "Launch", status: "active", description: "long" }] }) as Record<string, unknown>;
    expect(projects).toMatchObject({ total: 9, sampleMayBeTruncated: true });
    expect((projects.items as Array<Record<string, unknown>>)[0]).not.toHaveProperty("description");
  });

  it("strips member emails from team-capacity analytics", () => {
    const result = compactPrefetchValue("get_team_analytics", {
      members: [{ user: { id: "u1", name: "Alex", email: "private@example.com", timezone: "UTC" }, role: "member", openTasks: 3, estimatedMinutes: 240, workloadPercent: 70, availabilityStatus: "available" }],
      unassigned: { openTasks: 1, estimatedMinutes: 60, secret: "not needed" },
    }) as { summary: Record<string, unknown>; members: Array<{ user: Record<string, unknown> }>; unassigned: Record<string, unknown> };
    expect(result.summary).toMatchObject({ totalMembers: 1, totalOpenTasks: 3, totalEstimatedMinutes: 240, averageWorkloadPercent: 70 });
    expect(result.members[0]!.user).toEqual({ name: "Alex", timezone: "UTC" });
    expect(result.members[0]!.user).not.toHaveProperty("email");
    expect(result.unassigned).not.toHaveProperty("secret");
  });

  it("removes verbose task fields while keeping useful identifiers and project context", () => {
    const result = compactPrefetchValue("list_tasks", {
      total: 1,
      sampleMayBeTruncated: false,
      items: [{ id: "task-1", title: "Prepare report", status: "todo", priority: "high", dueAt: "2026-11-08", description: "long", projectId: "p1", project: { id: "p1", name: "Launch", color: "blue" }, assignee: { id: "u1", name: "Alex", email: "private@example.com" } }],
    }) as { items: Array<Record<string, unknown>> };
    expect(result.items[0]).toMatchObject({ id: "task-1", title: "Prepare report", project: { name: "Launch" }, assignee: { name: "Alex" } });
    expect(result.items[0]).not.toHaveProperty("description");
    expect(result.items[0]!.assignee).not.toHaveProperty("email");
  });
});

describe("formatPrefetch", () => {
  it("merges repeated task slices into one bounded list", () => {
    const out = formatPrefetch([
      { tool: "list_tasks", ok: true, content: '{"total":4,"sampleMayBeTruncated":false,"items":[{"id":"1","title":"A"},{"id":"2","title":"B"}]}' },
      { tool: "list_tasks", ok: true, content: '{"total":3,"sampleMayBeTruncated":true,"items":[{"id":"3","title":"C"}]}' },
    ]);
    expect(out.list_tasks).toEqual({
      total: 7,
      sampleMayBeTruncated: true,
      items: [{ id: "1", title: "A" }, { id: "2", title: "B" }, { id: "3", title: "C" }],
    });
  });

  it("marks failures without throwing and preserves truncated markers", () => {
    const out = formatPrefetch([
      { tool: "get_calendar", ok: false, content: "This data could not be loaded." },
      { tool: "get_progress", ok: true, content: '{"truncated":true,"preview":"partial"}' },
    ]);
    expect(out.get_calendar).toEqual({ unavailable: "This data could not be loaded." });
    expect(out.get_progress).toEqual({ truncated: true, preview: "partial" });
  });
});
