import { isTaskAssigneeRequest } from "./task-assignee-resolution.js";
import { isPrefetchEligibleToolName } from "./ai-tool-policy.js";

export type PrefetchCall = { tool: string; input: Record<string, unknown> };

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

/** Maps selected read-tool names to bounded arguments tailored to the request. */
export function planPrefetch(names: readonly string[], now: Date, queryText = ""): PrefetchCall[] {
  const calls: PrefetchCall[] = [];
  for (const name of names) {
    if (!isPrefetchEligibleToolName(name)) continue;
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
