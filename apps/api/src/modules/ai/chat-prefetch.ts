import { AppError } from "../../common/errors/app-error.js";
import { getTool } from "./ai.tools.js";
import { isTaskAssigneeRequest } from "./task-assignee-resolution.js";

/**
 * Deterministic context assembly for read-only chat requests. The router runs
 * only read tools it can parameterize safely; any selected tool requiring a
 * user-specific query/id stays available to the model for a later round.
 */
export type PrefetchCall = { tool: string; input: Record<string, unknown> };
export type PrefetchFailureCategory = "unavailable" | "invalid_arguments" | "permission_denied" | "retrieval_failed";
export type PrefetchResult = { tool: string; ok: boolean; content: string; failureCategory?: PrefetchFailureCategory };

export function classifyPrefetchFailure(error: unknown): PrefetchFailureCategory {
  if (error instanceof AppError && (error.statusCode === 401 || error.statusCode === 403)) return "permission_denied";
  return "retrieval_failed";
}

const DAY_MS = 24 * 60 * 60 * 1000;
const OVERDUE_CUE = /(?:\boverdue\b|\bpast due\b|عقب.?افتاده|دیرکرد|موعد(?:شان|ش)? گذشته)/iu;
const COMPLETED_CUE = /(?:\bcompleted\b|\bdone tasks?\b|\bfinished tasks?\b|تکمیل.?شده|انجام.?شده|تمام.?شده)/iu;
const IN_PROGRESS_CUE = /(?:\bin progress\b|\bcurrently working\b|در حال انجام|در.?جریان)/iu;
const HIGH_PRIORITY_CUE = /(?:\bhigh[- ]priority\b|\bimportant tasks?\b|\bpriority tasks?\b|کارهای? مهم|تسک(?:[\s\u200c]*های)?[\s\u200c]*مهم)/iu;
const URGENT_CUE = /(?:\burgent\b|\bcritical tasks?\b|فوری|اضطراری)/iu;
const CAPACITY_REQUEST_CUE = /(?:\bcapacity\b|\bworkload\b|team load|ظرفیت|بار کاری|حجم کار|مشغولیت)/iu;
const ARCHIVED_CUE = /(?:\barchived\b|\barchive\b|بایگانی|آرشیو)/iu;
const INACTIVE_CUE = /(?:\binactive\b|\bpaused routines?\b|غیرفعال|متوقف شده)/iu;
const PAST_CALENDAR_CUE = /(?:\blast week\b|\bpast week\b|\byesterday\b|\brecent meetings?\b|هفته گذشته|هفته قبل|دیروز)/iu;
const SHORT_FOCUS_PERIOD_CUE = /(?:\blast 7 days\b|\blast week\b|\bthis week\b|هفته گذشته|هفته قبل|این هفته)/iu;
const LONG_FOCUS_PERIOD_CUE = /(?:\blast 90 days\b|\bthree months\b|\bquarter\b|سه ماه|فصل گذشته)/iu;
const ALL_ITEMS_CUE = /(?:\ball\b|\beverything\b|همه|تمام)/iu;
const COUNT_CUE = /(?:\bhow many\b|\bcount\b|\bnumber of\b|چند(?:\s+تا)?\s*(?:تسک|وظیفه|کار|عضو|همکار|پروژه|هدف)|تعداد)/iu;
const PAST_DAY_CUE = /(?:\byesterday\b|دیروز)/iu;
const TODAY_CUE = /(?:\btoday\b|امروز)/iu;

/** Maps selected read-tool names to bounded arguments tailored to the request. */
export function planPrefetch(names: readonly string[], now: Date, queryText = ""): PrefetchCall[] {
  const calls: PrefetchCall[] = [];
  for (const name of names) {
    switch (name) {
      case "list_my_work_tasks": {
        const priority = URGENT_CUE.test(queryText) ? "urgent" : HIGH_PRIORITY_CUE.test(queryText) ? "high" : undefined;
        const extra = priority ? { priority } : {};
        if (OVERDUE_CUE.test(queryText)) calls.push({ tool: name, input: { overdue: true, limit: 10, ...extra } });
        else if (COMPLETED_CUE.test(queryText)) calls.push({ tool: name, input: { status: "done", limit: 8, ...extra } });
        else if (IN_PROGRESS_CUE.test(queryText)) calls.push({ tool: name, input: { status: "in_progress", limit: 10, ...extra } });
        else if (COUNT_CUE.test(queryText)) calls.push({ tool: name, input: { status: ALL_ITEMS_CUE.test(queryText) ? "all" : "open", limit: 1, ...extra } });
        else if (ALL_ITEMS_CUE.test(queryText)) calls.push({ tool: name, input: { status: "all", limit: 14, ...extra } });
        else calls.push({ tool: name, input: { status: "open", limit: 14, ...extra } });
        break;
      }
      case "list_tasks": {
        const priority = URGENT_CUE.test(queryText) ? "urgent" : HIGH_PRIORITY_CUE.test(queryText) ? "high" : undefined;
        const extra = priority ? { priority } : {};
        if (OVERDUE_CUE.test(queryText)) {
          calls.push({ tool: name, input: { overdue: true, limit: 10, ...extra } });
        } else if (COMPLETED_CUE.test(queryText)) {
          calls.push({ tool: name, input: { status: "done", limit: 8, ...extra } });
        } else if (IN_PROGRESS_CUE.test(queryText)) {
          calls.push({ tool: name, input: { status: "in_progress", limit: 10, ...extra } });
        } else if (ALL_ITEMS_CUE.test(queryText)) {
          calls.push({ tool: name, input: { limit: 14, ...extra } });
        } else {
          calls.push({ tool: name, input: { status: "todo", limit: 8, ...extra } });
          calls.push({ tool: name, input: { status: "in_progress", limit: 6, ...extra } });
        }
        break;
      }
      case "list_goals": {
        const countQuestion = /\bhow many\b|\bcount\b|\bnumber of\b|چند|تعداد/iu.test(queryText);
        const status = /\bpaused\b|متوقف/iu.test(queryText) ? "paused" : /\babandoned\b|رها شده|کنار گذاشته/iu.test(queryText) ? "abandoned" : COMPLETED_CUE.test(queryText) ? "completed" : /\bactive\b|فعال/iu.test(queryText) ? "active" : countQuestion || ALL_ITEMS_CUE.test(queryText) ? undefined : "active";
        calls.push({ tool: name, input: { ...(status ? { status } : {}), limit: countQuestion ? 1 : 5 } });
        break;
      }
      case "list_projects": {
        const countQuestion = /\bhow many\b|\bcount\b|\bnumber of\b|چند|تعداد/iu.test(queryText);
        const status = ARCHIVED_CUE.test(queryText) ? "archived" : /\bactive\b|فعال/iu.test(queryText) ? "active" : countQuestion || ALL_ITEMS_CUE.test(queryText) ? undefined : "active";
        calls.push({ tool: name, input: { ...(status ? { status } : {}), limit: countQuestion ? 1 : 6 } });
        break;
      }
      case "list_workspace_members":
        // Assignment needs a verified member ID in the model/tool transcript.
        // Keep this lookup as a visible tool round so the server can bind the
        // requested name to the exact returned UUID before preparing the write.
        if (!isTaskAssigneeRequest(queryText)) {
          calls.push({ tool: name, input: /\bhow many\b|\bcount\b|\bnumber of\b|چند|تعداد/iu.test(queryText) ? { countOnly: true, limit: 1 } : { limit: 20 } });
        }
        break;
      case "get_team_analytics":
        calls.push({ tool: name, input: { view: CAPACITY_REQUEST_CUE.test(queryText) ? "capacity" : "overview" } });
        break;
      case "list_routines":
        calls.push({ tool: name, input: INACTIVE_CUE.test(queryText) ? { activeOnly: false } : {} });
        break;
      case "get_my_work_next_actions":
        // The planner includes current/upcoming commitments, so this single
        // read replaces separate task and calendar lookups for recommendations.
        calls.push({ tool: name, input: { horizonDays: TODAY_CUE.test(queryText) ? 1 : 7 } });
        break;
      case "get_my_work_calendar":
      case "get_calendar": {
        const past = PAST_CALENDAR_CUE.test(queryText);
        const pastDays = PAST_DAY_CUE.test(queryText) ? 1 : past ? 7 : 0;
        calls.push({
          tool: name,
          input: {
            from: new Date(now.getTime() - pastDays * DAY_MS).toISOString(),
            to: past ? now.toISOString() : new Date(now.getTime() + 7 * DAY_MS).toISOString(),
            limit: 12,
          },
        });
        break;
      }
      case "get_focus_insights":
        calls.push({ tool: name, input: { days: LONG_FOCUS_PERIOD_CUE.test(queryText) ? 90 : SHORT_FOCUS_PERIOD_CUE.test(queryText) ? 7 : 30 } });
        break;
      case "get_progress":
        calls.push({ tool: name, input: {} });
        break;
      default:
        // Query-specific tools (workspace/document search and project timeline)
        // are deliberately left for model-driven tool calling.
        break;
    }
  }
  return calls;
}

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
      if (!result.ok) return result.failureCategory !== "permission_denied" && result.failureCategory !== "unavailable";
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
    case "get_my_work_next_actions": {
      const compactAction = (item: unknown) => isRecord(item) ? {
        ...pick(item, ["kind", "taskId", "title", "startsAt", "endsAt", "minutes", "estimateEvidence", "estimateAdjusted", "estimateReason", "blockedBy", "source", "workspaceName", "projectName", "priority", "dueAt", "originalEstimateMinutes", "planningEstimateMinutes", "estimateAdjustmentReason"]),
        ...(isRecord(item.goal) ? { goal: pick(item.goal, ["title", "status", "deadline"]) } : {}),
        ...(isRecord(item.task) ? { task: pick(item.task, ["title", "status"]) } : {}),
      } : item;
      return {
        ...pick(value, ["version", "generatedAt", "horizonDays", "summary", "scopeSummary", "taskSummary", "selectedScenario", "plannerWarnings", "writesPerformed", "proposalPersisted"]),
        ...(isRecord(value.selectedScenario) ? { selectedScenario: pick(value.selectedScenario, ["title", "reason", "tradeoffs"]) } : {}),
        nextActions: Array.isArray(value.nextActions) ? value.nextActions.slice(0, 3).map(compactAction) : [],
        ...(value.recommendedNextAction === null || value.recommendedNextAction === undefined
          ? { recommendedNextAction: null }
          : { recommendedNextAction: compactAction(value.recommendedNextAction) }),
        calendarCommitments: Array.isArray(value.calendarCommitments) ? value.calendarCommitments.slice(0, 10).map((item) => isRecord(item) ? {
          ...pick(item, ["kind", "title", "startsAt", "endsAt", "status", "isAllDay", "provider", "location"]),
          ...(isRecord(item.task) ? { task: pick(item.task, ["title", "status"]) } : {}),
        } : item) : [],
        unscheduled: Array.isArray(value.unscheduled) ? value.unscheduled.slice(0, 6).map((item) => isRecord(item) ? pick(item, ["title", "reason"]) : item) : [],
        dailyCapacity: Array.isArray(value.dailyCapacity) ? value.dailyCapacity.slice(0, 7).map((item) => isRecord(item) ? pick(item, ["date", "freeWindowMinutes", "availableMinutes", "maxDailyMinutes", "committedMinutes", "scheduledMinutes", "remainingCapacityMinutes", "utilizationPercent"]) : item) : [],
        plannerWarnings: Array.isArray(value.plannerWarnings) ? value.plannerWarnings.slice(0, 4) : [],
        limitations: Array.isArray(value.limitations) ? value.limitations.slice(0, 3) : [],
      };
    }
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

/** Runs read tools through normal validation and stores only compact, bounded results. */
export async function runPrefetch(
  userId: string,
  calls: readonly PrefetchCall[],
  maxCharsPerResult: number,
  workspaceId?: string,
): Promise<PrefetchResult[]> {
  return Promise.all(calls.map(async (call): Promise<PrefetchResult> => {
    const tool = getTool(call.tool);
    if (!tool || tool.mode !== "read") return { tool: call.tool, ok: false, content: "Tool unavailable.", failureCategory: "unavailable" };
    const parsed = tool.schema.safeParse(call.input);
    if (!parsed.success) return { tool: call.tool, ok: false, content: "Invalid prefetch arguments.", failureCategory: "invalid_arguments" };
    try {
      const result = await tool.execute(userId, parsed.data, workspaceId);
      const text = JSON.stringify(compactPrefetchValue(call.tool, result));
      return { tool: call.tool, ok: true, content: text.length > maxCharsPerResult ? JSON.stringify({ truncated: true, preview: text.slice(0, Math.max(100, maxCharsPerResult - 100)) }) : text };
    } catch (error) {
      const failureCategory = classifyPrefetchFailure(error);
      const content = failureCategory === "permission_denied"
        ? "Permission denied while retrieving this data. Do not retry this tool or claim the data is missing."
        : "Data retrieval failed. Do not claim there are no records; explain that the data could not be verified. A single fallback read may be attempted if useful.";
      return { tool: call.tool, ok: false, content, failureCategory };
    }
  }));
}

/** Merge duplicate list-task slices and cap the total injected prefetch context. */
export function formatPrefetch(results: readonly PrefetchResult[], maxTotalChars = 9000): Record<string, unknown> {
  const grouped = new Map<string, unknown[]>();
  for (const result of results) {
    const parsed: unknown = result.ok
      ? safeParse(result.content)
      : { toolError: { category: result.failureCategory ?? "retrieval_failed", message: result.content } };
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
