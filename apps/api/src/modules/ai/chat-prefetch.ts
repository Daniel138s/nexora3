import { getTool } from "./ai.tools.js";
import { isTaskAssigneeRequest } from "./task-assignee-resolution.js";

/**
 * Broad context seeding for chat turns. Prefetch runs only parameter-free
 * read slices; every tool stays available to the model for exact queries.
 */
export type PrefetchCall = { tool: string; input: Record<string, unknown> };
export type PrefetchResult = { tool: string; ok: boolean; content: string };

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Agent-first prefetch (v18.93): seed the prompt with broad, bounded,
 * cue-free reads of the user's current status so the agent starts from
 * facts (open work, the coming week, active goals/projects) instead of
 * the server guessing filters from keywords. Specific slices (overdue,
 * completed, a past week, a priority filter, ...) are the agent's job:
 * every prefetched read stays available as a model tool with its full
 * schema, so the agent can re-query with exact arguments when needed.
 * The only keyword-sensitive case left is a safety one: member lookup is
 * not prefetched for assignment requests, because the assignee name must
 * be bound to a verified UUID inside a visible tool round.
 */
export function planPrefetch(names: readonly string[], now: Date, queryText = ""): PrefetchCall[] {
  const calls: PrefetchCall[] = [];
  for (const name of names) {
    switch (name) {
      case "list_my_work_tasks":
        calls.push({ tool: name, input: { status: "open", limit: 20 } });
        break;
      case "list_tasks":
        calls.push({ tool: name, input: { status: "todo", limit: 8 } });
        calls.push({ tool: name, input: { status: "in_progress", limit: 6 } });
        break;
      case "list_goals":
        calls.push({ tool: name, input: { status: "active", limit: 5 } });
        break;
      case "list_projects":
        calls.push({ tool: name, input: { status: "active", limit: 6 } });
        break;
      case "list_workspace_members":
        if (!isTaskAssigneeRequest(queryText)) {
          calls.push({ tool: name, input: { limit: 20 } });
        }
        break;
      case "get_team_analytics":
        calls.push({ tool: name, input: { view: "overview" } });
        break;
      case "list_routines":
        calls.push({ tool: name, input: {} });
        break;
      case "get_my_work_calendar":
      case "get_calendar":
        // Yesterday through the next 7 days (covers earlier-today blocks
        // plus the planning horizon) for every turn — no window guessing.
        calls.push({
          tool: name,
          input: {
            from: new Date(now.getTime() - DAY_MS).toISOString(),
            to: new Date(now.getTime() + 7 * DAY_MS).toISOString(),
            limit: 50,
          },
        });
        break;
      case "get_focus_insights":
        calls.push({ tool: name, input: { days: 30 } });
        break;
      case "get_progress":
        calls.push({ tool: name, input: {} });
        break;
      default:
        // Query-specific tools (workspace/document search and project
        // timeline) are left for model-driven tool calling.
        break;
    }
  }
  return calls;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function pick(record: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(keys.filter((key) => record[key] !== undefined).map((key) => [key, record[key]]));
}

/** Keep facts useful for an answer; omit verbose fields and identifiers not needed for this read-only turn. */
export function compactPrefetchValue(tool: string, value: unknown): unknown {
  if (tool === "list_workspace_members" && Array.isArray(value)) {
    return value.slice(0, 20).map((item) => isRecord(item) ? pick(item, ["id", "name", "role"]) : item);
  }
  if (!isRecord(value)) return value;
  if (tool === "list_workspace_members" && Array.isArray(value.items)) {
    return {
      total: value.total,
      sampleMayBeTruncated: value.sampleMayBeTruncated,
      items: value.items.slice(0, 20).map((item) => isRecord(item) ? pick(item, ["id", "name", "role"]) : item),
    };
  }
  switch (tool) {
    case "list_my_work_tasks":
      return {
        total: value.total,
        sampleMayBeTruncated: value.sampleMayBeTruncated,
        items: Array.isArray(value.items) ? value.items.slice(0, 12).map((item) => {
          if (!isRecord(item)) return item;
          const workspace = isRecord(item.workspace) ? pick(item.workspace, ["name", "role"]) : null;
          const project = isRecord(item.project) ? pick(item.project, ["name"]) : null;
          const dependencies = Array.isArray(item.dependencies) ? item.dependencies.slice(0, 5).map((dependency) => isRecord(dependency) ? pick(dependency, ["title", "status"]) : dependency) : [];
          return { ...pick(item, ["id", "title", "status", "priority", "dueAt", "estimatedMinutes", "source", "scheduledState"]), ...(workspace ? { workspace } : {}), ...(project ? { project } : {}), dependencies };
        }) : [],
      };
    case "list_tasks":
      return {
        total: value.total,
        sampleMayBeTruncated: value.sampleMayBeTruncated,
        items: Array.isArray(value.items) ? value.items.slice(0, 10).map((item) => {
          if (!isRecord(item)) return item;
          const assignee = isRecord(item.assignee) ? pick(item.assignee, ["name"]) : null;
          const project = isRecord(item.project) ? pick(item.project, ["name"]) : null;
          return { ...pick(item, ["id", "title", "status", "priority", "startAt", "dueAt", "estimatedMinutes"]), ...(assignee ? { assignee } : {}), ...(project ? { project } : {}) };
        }) : [],
      };
    case "list_goals":
      return {
        total: value.total,
        sampleMayBeTruncated: value.sampleMayBeTruncated,
        items: Array.isArray(value.items) ? value.items.slice(0, 5).map((item) => isRecord(item) ? pick(item, ["id", "title", "status", "deadline", "milestones", "_count"]) : item) : [],
      };
    case "list_projects":
      return {
        total: value.total,
        sampleMayBeTruncated: value.sampleMayBeTruncated,
        items: Array.isArray(value.items) ? value.items.slice(0, 6).map((item) => isRecord(item) ? pick(item, ["id", "name", "status", "priority", "dueAt", "_count"]) : item) : [],
      };
    case "list_routines":
      return Array.isArray(value.items) ? { items: value.items.slice(0, 8).map((item) => isRecord(item) ? pick(item, ["title", "frequency", "interval", "weekdays", "dayOfMonth", "timeOfDay", "durationMinutes", "isActive"]) : item), sampleMayBeTruncated: value.sampleMayBeTruncated } : value;
    case "get_my_work_calendar":
    case "get_calendar":
      return {
        sampleMayBeTruncated: value.sampleMayBeTruncated,
        items: Array.isArray(value.items) ? value.items.slice(0, 12).map((item) => {
          if (!isRecord(item)) return item;
          const task = isRecord(item.task) ? pick(item.task, ["title", "status"]) : null;
          const workspace = isRecord(item.workspace) ? pick(item.workspace, ["name", "type"]) : null;
          return { ...pick(item, ["kind", "title", "startsAt", "endsAt", "status", "isAllDay", "provider", "location"]), ...(task ? { task } : {}), ...(workspace ? { workspace } : {}) };
        }) : [],
      };
    case "get_focus_insights":
      return { ...pick(value, ["periodDays", "completedSessionsInSample", "ratedSessionsInSample", "sampleMayBeTruncated", "averageQualityRating", "averageDurationMinutes", "averageDistractions"]), recentSessions: Array.isArray(value.recentSessions) ? value.recentSessions.slice(0, 5) : [] };
    case "get_progress": {
      const tasks = isRecord(value.tasks) ? pick(value.tasks, ["todo", "in_progress", "done", "cancelled", "overdue", "dueToday", "doneThisWeek"]) : value.tasks;
      const goals = Array.isArray(value.goals) ? value.goals.slice(0, 5).map((item) => isRecord(item) ? pick(item, ["id", "title", "deadline", "progress"]) : item) : value.goals;
      return { ...(tasks !== undefined ? { tasks } : {}), ...(goals !== undefined ? { goals } : {}) };
    }
    case "get_team_analytics": {
      if (Array.isArray(value.members)) {
        const members = value.members.filter(isRecord);
        const sum = (field: string) => members.reduce((total, member) => total + (typeof member[field] === "number" ? member[field] as number : 0), 0);
        const workloadValues = members.map((member) => member.workloadPercent).filter((item): item is number => typeof item === "number");
        const statusCount = (status: string) => members.filter((member) => member.availabilityStatus === status).length;
        return {
          summary: {
            totalMembers: members.length,
            totalOpenTasks: sum("openTasks"),
            totalEstimatedMinutes: sum("estimatedMinutes"),
            totalUnplannedTaskMinutes: sum("unplannedTaskMinutes"),
            totalScheduledMinutesNext7Days: sum("scheduledMinutesNext7Days"),
            totalCalendarBusyMinutesNext7Days: sum("calendarBusyMinutesNext7Days"),
            totalAvailableMinutesNext7Days: sum("availableMinutesNext7Days"),
            averageWorkloadPercent: workloadValues.length ? Math.round(workloadValues.reduce((total, item) => total + item, 0) / workloadValues.length) : null,
            nearCapacityMembers: statusCount("near_capacity"),
            overCapacityMembers: statusCount("over_capacity"),
            notConfiguredMembers: statusCount("not_configured"),
            notSharingAvailabilityMembers: statusCount("not_shared"),
          },
          sampleMayBeTruncated: members.length > 10,
          members: members.slice(0, 10).map((member) => {
            const user = isRecord(member.user) ? pick(member.user, ["name", "timezone"]) : undefined;
            return {
              ...(user ? { user } : {}),
              ...pick(member, ["role", "openTasks", "estimatedMinutes", "unplannedTaskMinutes", "focusSeconds", "scheduledMinutesNext7Days", "calendarBusyMinutesNext7Days", "externalCalendarEventsNext7Days", "availableMinutesNext7Days", "busyMinutesNext7Days", "workloadPercent", "availabilityStatus"]),
            };
          }),
          unassigned: isRecord(value.unassigned) ? pick(value.unassigned, ["openTasks", "estimatedMinutes"]) : value.unassigned,
        };
      }
      const workspace = isRecord(value.workspace) ? pick(value.workspace, ["name", "type", "_count"]) : value.workspace;
      const risks = isRecord(value.risks) ? pick(value.risks, ["overdueTasks", "dueSoonTasks"]) : value.risks;
      const focus = isRecord(value.focus) ? pick(value.focus, ["completedSessions", "elapsedSeconds"]) : value.focus;
      return {
        ...(workspace !== undefined ? { workspace } : {}),
        ...pick(value, ["projects", "tasks", "completedLast30Days"]),
        ...(risks !== undefined ? { risks } : {}),
        ...(focus !== undefined ? { focus } : {}),
        completionTrend: Array.isArray(value.completionTrend) ? value.completionTrend.slice(-14) : [],
        recentActivityMayBeTruncated: Array.isArray(value.recentActivity) && value.recentActivity.length > 5,
        recentActivity: Array.isArray(value.recentActivity) ? value.recentActivity.slice(0, 5).map((activity) => {
          if (!isRecord(activity)) return activity;
          const actor = isRecord(activity.actor) ? pick(activity.actor, ["name"]) : null;
          return { ...pick(activity, ["action", "entityType", "createdAt"]), ...(actor ? { actor } : {}) };
        }) : [],
      };
    }
    case "propose_schedule":
      return {
        ...pick(value, ["proposalId", "expiresAt", "scopeSummary", "taskSummary", "recommendedScenarioId", "recommendationReason"]),
        scenarioComparison: Array.isArray(value.scenarioComparison) ? value.scenarioComparison.slice(0, 3).map((item) => isRecord(item) ? pick(item, ["id", "title", "score", "metrics", "tradeoffs"]) : item) : [],
        blocks: Array.isArray(value.blocks) ? value.blocks.slice(0, 10).map((item) => isRecord(item) ? pick(item, ["taskId", "title", "startsAt", "endsAt"]) : item) : [],
        unscheduled: Array.isArray(value.unscheduled) ? value.unscheduled.slice(0, 6) : [],
        warnings: Array.isArray(value.warnings) ? value.warnings.slice(0, 4) : [],
        safeguards: value.safeguards,
      };
    default:
      return value;
  }
}

/** Input copy without the priority filter, or null when no filter was applied. */
export function priorityFallbackInput(input: Record<string, unknown>): Record<string, unknown> | null {
  if (typeof input.priority !== "string") return null;
  const { priority: _priority, ...rest } = input;
  return rest;
}

/** True when a compacted task slice reports zero matching rows. */
export function isEmptyTaskSlice(content: string): boolean {
  try {
    const value = JSON.parse(content) as unknown;
    return isRecord(value) && value.total === 0 && Array.isArray(value.items) && value.items.length === 0;
  } catch {
    return false;
  }
}

/** Runs read tools through normal validation and stores only compact, bounded results. */
export async function runPrefetch(
  userId: string,
  calls: readonly PrefetchCall[],
  maxCharsPerResult: number,
  workspaceId?: string,
): Promise<PrefetchResult[]> {
  const execute = async (call: PrefetchCall): Promise<PrefetchResult> => {
    const tool = getTool(call.tool);
    if (!tool || tool.mode !== "read") return { tool: call.tool, ok: false, content: "Tool unavailable." };
    const parsed = tool.schema.safeParse(call.input);
    if (!parsed.success) return { tool: call.tool, ok: false, content: "Invalid prefetch arguments." };
    try {
      const result = await tool.execute(userId, parsed.data, workspaceId);
      const text = JSON.stringify(compactPrefetchValue(call.tool, result));
      return { tool: call.tool, ok: true, content: text.length > maxCharsPerResult ? JSON.stringify({ truncated: true, preview: text.slice(0, Math.max(100, maxCharsPerResult - 100)) }) : text };
    } catch {
      return { tool: call.tool, ok: false, content: "This data could not be loaded." };
    }
  };
  return Promise.all(calls.map(async (call): Promise<PrefetchResult> => {
    const first = await execute(call);
    // A priority-filtered slice can be empty while open tasks exist. Retry
    // without the filter so the model never has to claim the list is empty
    // or inaccessible when it is not; the note keeps the substitution honest.
    const fallbackInput = first.ok && (call.tool === "list_tasks" || call.tool === "list_my_work_tasks")
      ? priorityFallbackInput(call.input)
      : null;
    if (!fallbackInput || !isEmptyTaskSlice(first.content)) return first;
    const fallback = await execute({ tool: call.tool, input: fallbackInput });
    if (!fallback.ok) return first;
    try {
      const value = JSON.parse(fallback.content) as Record<string, unknown>;
      return { tool: call.tool, ok: true, content: JSON.stringify({ ...value, note: "No tasks matched the requested priority, so all open tasks are shown instead." }) };
    } catch {
      return fallback;
    }
  }));
}

/** Merge duplicate list-task slices and cap the total injected prefetch context. */
export function formatPrefetch(results: readonly PrefetchResult[], maxTotalChars = 9000): Record<string, unknown> {
  const grouped = new Map<string, unknown[]>();
  for (const result of results) {
    const parsed: unknown = result.ok ? safeParse(result.content) : { unavailable: result.content };
    const values = grouped.get(result.tool) ?? [];
    values.push(parsed);
    grouped.set(result.tool, values);
  }

  const out: Record<string, unknown> = {};
  for (const [tool, values] of grouped) {
    if (tool === "list_tasks" && values.length > 1) {
      const records = values.filter(isRecord);
      const items = records.flatMap((record) => Array.isArray(record.items) ? record.items : []);
      const total = records.reduce((sum, record) => sum + (typeof record.total === "number" ? record.total : 0), 0);
      out[tool] = {
        total,
        sampleMayBeTruncated: records.some((record) => record.sampleMayBeTruncated === true || record.truncated === true) || records.some((record) => record.unavailable !== undefined),
        items: items.slice(0, 14),
        ...(records.some((record) => record.unavailable !== undefined) ? { unavailable: "One task subset could not be loaded." } : {}),
      };
    } else {
      out[tool] = values.length === 1 ? values[0] : values;
    }
  }

  const shrinkOnce = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.length > 1 ? value.slice(0, Math.ceil(value.length / 2)) : value;
    if (!isRecord(value)) return value;
    for (const key of ["items", "members", "goals", "completionTrend", "recentActivity", "recentSessions", "scenarioComparison", "blocks", "unscheduled", "warnings", "safeguards"]) {
      if (Array.isArray(value[key]) && (value[key] as unknown[]).length > 1) {
        return {
          ...value,
          [key]: (value[key] as unknown[]).slice(0, Math.ceil((value[key] as unknown[]).length / 2)),
          ...(Object.hasOwn(value, "sampleMayBeTruncated") ? { sampleMayBeTruncated: true } : { truncated: true }),
        };
      }
    }
    const next = { ...value };
    for (const [key, item] of Object.entries(next)) {
      if (typeof item === "string" && item.length > 240) { next[key] = `${item.slice(0, 240)}…`; return next; }
    }
    return value;
  };

  const serializedLength = () => (JSON.stringify(out) ?? "").length;
  for (let attempt = 0; serializedLength() > maxTotalChars && attempt < 40; attempt += 1) {
    const largest = Object.entries(out).sort((a, b) => JSON.stringify(b[1]).length - JSON.stringify(a[1]).length)[0];
    if (!largest) break;
    const shrunk = shrinkOnce(largest[1]);
    if (shrunk === largest[1]) break;
    out[largest[0]] = shrunk;
  }
  return out;
}

function safeParse(text: string): unknown {
  try { return JSON.parse(text) as unknown; } catch { return text; }
}
