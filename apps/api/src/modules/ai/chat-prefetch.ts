import { executeAiTool } from "./tool-executor.js";
import type { PrefetchCall } from "./chat-prefetch-planner.js";
export type { PrefetchCall } from "./chat-prefetch-planner.js";

/**
 * Deterministic context assembly for read-only chat requests. The router runs
 * only read tools it can parameterize safely; any selected tool requiring a
 * user-specific query/id stays available to the model for a later round.
 */
export type PrefetchResult = { tool: string; ok: boolean; content: string };

export { planPrefetch } from "./chat-prefetch-planner.js";


/** Return selected tools that were not safely covered by deterministic prefetch. */
export function remainingToolNames(
  selectedNames: readonly string[],
  calls: readonly PrefetchCall[],
  results?: readonly PrefetchResult[],
): string[] {
  const callsByTool = new Map<string, PrefetchCall[]>();
  for (const call of calls) callsByTool.set(call.tool, [...(callsByTool.get(call.tool) ?? []), call]);
  const resultsByTool = new Map<string, PrefetchResult[]>();
  for (const result of results ?? []) resultsByTool.set(result.tool, [...(resultsByTool.get(result.tool) ?? []), result]);
  return selectedNames.filter((name) => {
    const matchingCalls = callsByTool.get(name);
    if (!matchingCalls?.length) return true;
    if (!results) return false;
    const matchingResults = resultsByTool.get(name) ?? [];
    // Keep the tool available if any deterministic slice failed or did not return.
    return matchingResults.length !== matchingCalls.length || matchingResults.some((result) => {
      if (!result.ok) return true;
      try { return (JSON.parse(result.content) as { truncated?: boolean }).truncated === true; } catch { return false; }
    });
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function pick(record: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(keys.filter((key) => record[key] !== undefined).map((key) => [key, record[key]]));
}

/** Project read results without dropping record IDs, task permissions, or truncation indicators. */
export function compactPrefetchValue(tool: string, value: unknown): unknown {
  if (tool === "list_workspace_members" && Array.isArray(value)) {
    return value.map((item) => isRecord(item) ? pick(item, ["id", "name", "role"]) : item);
  }
  if (!isRecord(value)) return value;
  if (tool === "list_workspace_members" && Array.isArray(value.items)) {
    return {
      total: value.total,
      sampleMayBeTruncated: value.sampleMayBeTruncated,
      items: value.items.map((item) => isRecord(item) ? pick(item, ["id", "name", "role"]) : item),
    };
  }
  switch (tool) {
    case "list_my_work_tasks":
      return {
        total: value.total,
        sampleMayBeTruncated: value.sampleMayBeTruncated,
        items: Array.isArray(value.items) ? value.items.map((item) => {
          if (!isRecord(item)) return item;
          const workspace = isRecord(item.workspace) ? pick(item.workspace, ["id", "name", "role"]) : null;
          const project = isRecord(item.project) ? pick(item.project, ["id", "name"]) : null;
          const dependencies = Array.isArray(item.dependencies) ? item.dependencies.map((dependency) => isRecord(dependency) ? pick(dependency, ["id", "title", "status"]) : dependency) : [];
          return { ...pick(item, ["id", "title", "status", "priority", "dueAt", "estimatedMinutes", "source", "scheduledState", "permissions"]), ...(workspace ? { workspace } : {}), ...(project ? { project } : {}), dependencies };
        }) : [],
      };
    case "list_tasks":
      return {
        total: value.total,
        sampleMayBeTruncated: value.sampleMayBeTruncated,
        items: Array.isArray(value.items) ? value.items.map((item) => {
          if (!isRecord(item)) return item;
          const assignee = isRecord(item.assignee) ? pick(item.assignee, ["id", "name"]) : null;
          const project = isRecord(item.project) ? pick(item.project, ["id", "name"]) : null;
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
      return Array.isArray(value.items) ? { items: value.items.slice(0, 8).map((item) => isRecord(item) ? pick(item, ["id", "title", "frequency", "interval", "weekdays", "dayOfMonth", "timeOfDay", "durationMinutes", "isActive"]) : item), sampleMayBeTruncated: value.sampleMayBeTruncated } : value;
    case "get_my_work_calendar":
    case "get_calendar":
      return {
        sampleMayBeTruncated: value.sampleMayBeTruncated,
        items: Array.isArray(value.items) ? value.items.map((item) => {
          if (!isRecord(item)) return item;
          const task = isRecord(item.task) ? pick(item.task, ["id", "title", "status"]) : null;
          const workspace = isRecord(item.workspace) ? pick(item.workspace, ["id", "name", "type"]) : null;
          return { ...pick(item, ["kind", "id", "title", "startsAt", "endsAt", "status", "isAllDay", "provider", "location"]), ...(task ? { task } : {}), ...(workspace ? { workspace } : {}) };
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
            const user = isRecord(member.user) ? pick(member.user, ["id", "name", "timezone"]) : undefined;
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

/** Runs read tools through normal validation and stores only compact, bounded results. */
export async function runPrefetch(
  userId: string,
  calls: readonly PrefetchCall[],
  maxCharsPerResult: number,
  workspaceId?: string,
  signal?: AbortSignal,
): Promise<PrefetchResult[]> {
  return Promise.all(calls.map(async (call): Promise<PrefetchResult> => {
    try {
      const execution = await executeAiTool({
        toolName: call.tool,
        input: call.input,
        context: {
          source: "prefetch",
          userId,
          ...(workspaceId !== undefined ? { workspaceId } : {}),
          ...(signal ? { signal } : {}),
        },
      });
      if (execution.status !== "success") {
        return {
          tool: call.tool,
          ok: false,
          content: execution.status === "invalid_input" ? "Invalid prefetch arguments." : "Tool unavailable.",
        };
      }
      const text = JSON.stringify(compactPrefetchValue(call.tool, execution.data));
      return { tool: call.tool, ok: true, content: text.length > maxCharsPerResult ? JSON.stringify({ truncated: true, preview: text.slice(0, Math.max(100, maxCharsPerResult - 100)) }) : text };
    } catch {
      return { tool: call.tool, ok: false, content: "This data could not be loaded." };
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
