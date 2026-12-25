import { z } from "zod";
import { logger } from "../../infrastructure/logger.js";
import { toLocalIsoDateTime } from "../../common/utils/time.js";
import { aiGateway } from "./gateway.js";
import { normalizeDialogueText, type DialogueMessage, type DialogueFrame } from "./dialogue-intelligence.js";
import { hasNearMissIntentCue, isConservativeSpellingCorrection } from "./intent-typo-detection.js";
import type { DialogueState } from "./dialogue-state.js";
import type { SemanticIntentFrame } from "./semantic-intent.js";

export { hasNearMissIntentCue } from "./intent-typo-detection.js";

/**
 * Model-assisted understanding interprets non-canonical language and active
 * dialogue when the deterministic fast path is incomplete. It never authorizes
 * writes. Every extracted entity must carry evidence from one user message.
 */
const groundedTextSchema = z.object({
  value: z.string().trim().min(1).max(240),
  evidence: z.string().trim().min(1).max(240),
}).strict();

const domains = ["task", "calendar", "goal", "project", "team", "document", "routine", "focus", "reminder", "draft", "action", "notification"] as const;
const actions = ["create", "update", "delete", "complete", "assign", "schedule", "reschedule", "plan", "analyze", "inspect", "explain", "unknown"] as const;

export const conversationUnderstandingSchema = z.object({
  turnKind: z.enum(["casual", "question", "request", "clarification_answer", "correction", "continuation", "mixed"]),
  route: z.enum(["workspace_change", "workspace_insight", "planning", "general_assistance", "follow_up"]),
  domains: z.array(z.enum(domains)).max(5),
  action: z.enum(actions),
  operation: z.enum(["read", "write", "planning", "mixed", "unknown"]),
  confidence: z.number().min(0).max(1),
  explicitness: z.enum(["none", "ambiguous", "inferred", "explicit"]),
  referencesPreviousContext: z.boolean(),
  slots: z.object({
    taskTitle: groundedTextSchema.nullable(),
    calendarTitle: groundedTextSchema.nullable(),
    goalTitle: groundedTextSchema.nullable(),
    projectTitle: groundedTextSchema.nullable(),
    dateExpression: groundedTextSchema.nullable(),
    timeRange: groundedTextSchema.nullable(),
    normalizedTimeRange24: groundedTextSchema.nullable(),
    dayPart: groundedTextSchema.nullable(),
    targetReference: groundedTextSchema.nullable(),
    assigneeName: groundedTextSchema.nullable(),
  }).strict(),
  missingSlots: z.array(z.enum(["title", "date", "time_range", "target", "assignee", "deadline", "workspace"])).max(7),
  clarification: z.string().trim().max(240).nullable(),
}).strict();

export type ConversationUnderstanding = z.infer<typeof conversationUnderstandingSchema>;

export type ConversationUnderstandingInput = {
  userId: string;
  messages: DialogueMessage[];
  locale: string;
  timezone: string;
  now: Date;
  frame: DialogueFrame;
  semanticHint: SemanticIntentFrame;
  state: DialogueState | null;
  conversationTurnId?: string;
};

const ACTIVE_DIALOGUE_STATUSES = new Set(["processing", "collecting", "ready_for_execution", "awaiting_approval", "needs_retry"]);

const ACTION_TRIGGER_TERMS = [
  "create", "make", "add", "build", "put", "schedule", "move", "delete", "remove", "update",
  "change", "complete", "finish", "plan", "organize", "arrange", "reschedule", "set", "book", "cancel",
  "fit", "slot", "reserve", "pencil", "squeeze", "include", "place", "insert",
  "بساز", "بذار", "بزار", "بگذار", "حذف", "پاک", "منتقل", "جابجا", "تغییر", "ویرایش",
  "تکمیل", "انجام", "بچین", "تنظیم", "اضافه", "ثبت", "قرار", "بنداز", "زمانبندی",
];

function hasActionVerbCue(text: string): boolean {
  const tokens = text.split(/[^\p{L}\p{N}]+/u).filter((token) => token.length >= 3);
  const phraseCue = /(?:جا\s*(?:باز|خالی)?\s*بده|جا\s*(?:باز|خالی)\s*کن|ببر(?:ش)?\s+تو\s+(?:برنامه|تقویم)|بنداز(?:ش)?\s+(?:برای|تو)|وقت.{0,18}(?:خالی|آزاد|پیدا|جور).{0,12}(?:کن|بده)|(?:یه|یک)?\s*(?:وقت|زمان|تایم).{0,20}(?:پیدا|جور|خالی|آزاد).{0,12}(?:کن|بده)|(?:پیدا|جور)\s*کن.{0,20}(?:وقت|زمان|تایم)|(?:make|find|get).{0,18}(?:some )?(?:time|room)|fit.{0,30}in|slot.{0,30}in|make.{0,20}room|pencil.{0,15}in|squeeze.{0,20}in)/iu.test(text);
  return phraseCue || tokens.some((token) => ACTION_TRIGGER_TERMS.includes(token));
}

type EvidenceSource = string | DialogueMessage[];

function hasGroundedEvidence(evidence: string, source: EvidenceSource): boolean {
  const needle = normalizeDialogueText(evidence);
  if (needle.length < 2) return false;
  if (typeof source === "string") return normalizeDialogueText(source).includes(needle);
  // Evidence must exist inside one actual user message. A phrase stitched
  // together from separate turns is not a valid source span.
  return source.some((message) => message.role === "user" && normalizeDialogueText(message.content).includes(needle));
}

function sanitizeGroundedSlot(
  value: ConversationUnderstanding["slots"][keyof ConversationUnderstanding["slots"]],
  source: EvidenceSource,
  allowIntentSpellingCorrection = false,
): { value: string; evidence: string } | null {
  if (!value || !hasGroundedEvidence(value.evidence, source)) return null;
  const normalizedValue = value.value.trim().replace(/\s+/g, " ");
  if (!normalizedValue || normalizedValue.length > 240) return null;
  if (allowIntentSpellingCorrection
    && normalizeDialogueText(normalizedValue) !== normalizeDialogueText(value.evidence)
    && !isConservativeSpellingCorrection(normalizedValue, value.evidence)) return null;
  return { value: normalizedValue, evidence: value.evidence.trim() };
}

function sanitizeNormalizedTimeRange24(
  value: ConversationUnderstanding["slots"]["normalizedTimeRange24"],
  source: EvidenceSource,
): { value: string; evidence: string } | null {
  const grounded = sanitizeGroundedSlot(value, source);
  if (!grounded) return null;
  const match = grounded.value.match(/^(\d{2}):(\d{2})\s*(?:-|–|to|تا)\s*(\d{2}):(\d{2})$/iu);
  if (!match) return null;
  const startHour = Number(match[1]);
  const startMinute = Number(match[2]);
  const endHour = Number(match[3]);
  const endMinute = Number(match[4]);
  if ([startHour, endHour].some((hour) => hour < 0 || hour > 23)
    || [startMinute, endMinute].some((minute) => minute < 0 || minute > 59)
    || endHour * 60 + endMinute <= startHour * 60 + startMinute) return null;

  const evidence = normalizeDialogueText(grounded.evidence);
  const explicitDayPart = /(?:صبح|بامداد|ظهر|عصر|بعد\s*از\s*ظهر|شب|\bam\b|\bpm\b|morning|afternoon|evening|night)/iu.test(evidence);
  const explicit24Hour = /(?:^|\D)(?:1[3-9]|2[0-3])(?::[0-5]\d)?(?:\D|$)/u.test(evidence)
    || /\b\d{1,2}:[0-5]\d\b/u.test(evidence);
  if (!explicitDayPart && !explicit24Hour) return null;
  return grounded;
}

function compactState(state: DialogueState | null) {
  if (!state || !ACTIVE_DIALOGUE_STATUSES.has(state.status)) return null;
  return {
    status: state.status,
    intent: state.intent ? {
      route: state.intent.route,
      domain: state.intent.domain,
      action: state.intent.action,
      originalRequest: state.intent.originalRequest.slice(0, 500),
    } : null,
    slots: Object.fromEntries(Object.entries(state.slots).map(([key, slot]) => [key, slot.value]).slice(0, 10)),
    missingSlots: state.missingSlots.slice(0, 7),
    lastQuestion: state.lastQuestion ? {
      text: state.lastQuestion.text.slice(0, 240),
      expectedSlot: state.lastQuestion.expectedSlot,
    } : null,
  };
}

/**
 * Model-assisted interpretation is the semantic authority for non-canonical
 * workspace/planning language and unresolved dialogue. The deterministic layer
 * remains a low-cost fast path only when the request is explicit, high-signal,
 * and already structurally understood. Active clarifications are escalated
 * whenever required context is not durably present.
 */
export function parseGroundedConversationUnderstanding(raw: unknown, source: EvidenceSource): ConversationUnderstanding | null {
  const parsed = conversationUnderstandingSchema.safeParse(raw);
  if (!parsed.success) return null;
  const value = parsed.data;
  const slots = Object.fromEntries(
    Object.entries(value.slots).map(([key, slot]) => [
      key,
      key === "normalizedTimeRange24"
        ? sanitizeNormalizedTimeRange24(value.slots.normalizedTimeRange24, source)
        : sanitizeGroundedSlot(slot, source, ["taskTitle", "calendarTitle", "goalTitle", "projectTitle"].includes(key)),
    ]),
  ) as ConversationUnderstanding["slots"];
  return {
    ...value,
    slots,
    confidence: Number(Math.max(0, Math.min(1, value.confidence)).toFixed(2)),
  };
}

export function shouldUseConversationUnderstanding(input: {
  messages: DialogueMessage[];
  frame: DialogueFrame;
  semanticHint: SemanticIntentFrame;
  state: DialogueState | null;
  hasUnparsedEntityCue?: boolean;
  hasDeterministicallyResolvedReply?: boolean;
  hasDeterministicallyResolvedRequest?: boolean;
}): boolean {
  const latest = normalizeDialogueText(input.messages.at(-1)?.content ?? "");
  if (!latest || latest.length < 2) return false;
  if (input.frame.turnKind === "greeting") return false;
  const nonExecutionIntentCue = /(?:نمی.?خوام|نمی.?خواهم|نمی.?خوام\s*(?:بسازی|بسازم|ایجاد)|نمی.?خواهم\s*(?:بسازی|بسازم|ایجاد)|don't|do not|never|not yet|should\s+i\b|should\s+we\b|what if|maybe|perhaps|would it be|is it better|به\s*نظرت|بهتره|آیا|می.?خوام\s*بدونم|می.?خواهم\s*بدانم|شاید|اگر|اگه)/iu.test(latest);
  const typoTolerantIntentCue = hasNearMissIntentCue(latest);

  const activeState = Boolean(input.state && ACTIVE_DIALOGUE_STATUSES.has(input.state.status));
  const pendingApprovalConfirmation = input.state?.pendingOperation?.status === "pending"
    && input.frame.turnKind === "confirmation";
  // Approval is handled by the deterministic, ID-bound approval path. Sending
  // a simple "yes" through semantic interpretation would add cost without
  // improving safety or understanding.
  if (pendingApprovalConfirmation) return false;

  if (!nonExecutionIntentCue && !typoTolerantIntentCue && input.frame.turnKind !== "correction"
    && (input.hasDeterministicallyResolvedReply || input.hasDeterministicallyResolvedRequest)) return false;

  const dayPartAnswer = input.state?.lastQuestion?.expectedSlot === "date_time"
    && /^(?:صبح|بامداد|ظهر|عصر|بعدازظهر|بعد از ظهر|شب|morning|afternoon|evening|night)$/iu.test(latest);
  if (dayPartAnswer && input.state) {
    const original = normalizeDialogueText(input.state.intent?.originalRequest ?? "");
    const hasTitle = Boolean(
      input.state.slots.title?.value
      || input.state.slots.calendarTitle?.value
      || input.state.slots.taskTitle?.value
    );
    const hasDate = Boolean(
      input.state.slots.date?.value
      || input.state.slots.dateExpression?.value
      || input.state.slots.dueAt?.value
      || /(?:\b20\d{2}-\d{2}-\d{2}\b|امروز|فردا|پس\s*فردا|today|tomorrow)/iu.test(original),
    );
    const hasRange = Boolean(
      (input.state.slots.startsAt?.value && input.state.slots.endsAt?.value)
      || input.state.slots.timeRangeExpression?.value
      || /(?:\d{1,2}(?::\d{2})?\s*(?:تا|الی|to|until|[-–—])\s*\d{1,2}(?::\d{2})?)/iu.test(original),
    );
    // A simple day-part answer can stay on the fast path only if the earlier
    // request's required entities are already durable. If the title/date/range
    // was lost, ask the model to recover it from the conversation instead of
    // asking the user to repeat information.
    // A day-part answer only resolves the time ambiguity. If a required title
    // was lost from durable state, escalate so the model can recover it from
    // the active request's evidence; the model must still leave it missing if
    // the user never supplied one.
    if (hasTitle && hasDate && hasRange) return false;
    return true;
  }

  const activeClarification = activeState && (
    input.frame.referencesPreviousContext
    || input.frame.turnKind === "short_reply"
    || input.frame.turnKind === "continuation"
    || input.frame.turnKind === "correction"
    || Boolean(input.state?.lastQuestion)
  );
  if (activeClarification) return true;
  if (input.frame.turnKind === "correction") return true;

  const hasTemporalMarker = /(?:\b20\d{2}-\d{2}-\d{2}\b|امروز|فردا|پس\s*فردا|امشب|این\s*هفته|هفته\s*بعد|ماه\s*بعد|شنبه|یکشنبه|دوشنبه|سه\s*شنبه|چهارشنبه|پنجشنبه|جمعه|tomorrow|today|tonight|this week|next week|next month)/iu.test(latest);
  const hasTimeDetail = /(?:\b\d{1,2}(?::\d{2})?\b|ساعت|از\s+.+\s+تا|\bfrom\b.+\bto\b|\bat\b)/iu.test(latest);
  const compactTemporalRequest = hasTemporalMarker
    && hasTimeDetail
    && latest.length >= 8
    && (!input.semanticHint.explicitMutation || input.semanticHint.confidence < 0.82);
  const unparsedEntity = Boolean(input.hasUnparsedEntityCue);
  const hasActionableDomain = input.semanticHint.domains.length > 0
    || input.semanticHint.route !== "general_assistance"
    || input.frame.intentHint !== "general_assistance";
  const naturalPlanningSignal = /(?:سرم\s*شلوغه|کار\s*(?:ام|هام|های من)\s*(?:زیاده|زیادن|ریخته|تلنبار|مونده رو هم)|نمی.?رسم|وقت\s*کم\s*دارم|وقت.{0,18}(?:خالی|آزاد).{0,12}(?:کن|بده)|(?:یه|یک)?\s*(?:وقت|زمان|تایم).{0,20}(?:پیدا|جور|خالی|آزاد).{0,12}(?:کن|بده)|جا\s*(?:باز|خالی)\s*کن|جا\s*ندارم|سبک.?تر(?:ش)?\s*کن|فشار\s*کاری|از\s*برنامه\s*عقب|همه\s*کار(?:ام|هام)|به\s*همه\s*کارام\s*برسم|برنامه\s*(?:م|ام|مون|مان)?.{0,30}(?:مرتب|سبک|بچین|تنظیم|سامان|جمع|به\s*هم\s*ریخته)|همه\s*چی\s*قاطی\s*شده|سروسامان\s*(?:بده|بدش)|از\s*کجا\s*شروع\s*کنم|overwhelmed|overwhelming|too much on my plate|too much going on|can't keep up|cannot keep up|can't manage my workload|my workload is too much|my schedule is a mess|make room for|find.{0,18}(?:some )?time|lighten my (?:week|schedule|workload)|my week is packed|behind on my work|help me organize (?:my )?(?:week|day|schedule|work)|sort out my (?:week|schedule|workload)|get my schedule under control|make my workload manageable|fit everything in|prioriti[sz]e my (?:day|week|tasks)|too much work)/iu.test(latest);

  // Keep the genuinely obvious, fully explicit command on the low-cost path.
  // Non-canonical phrasing, typo-heavy text, active clarifications, and
  // incomplete entities are escalated even when a keyword router happens to
  // assign a reasonably high score.
  const deterministicPlanningFastPath = input.frame.intentHint === "planning"
    && input.frame.turnKind === "standalone_request"
    && !unparsedEntity
    && !typoTolerantIntentCue
    && !naturalPlanningSignal
    && !nonExecutionIntentCue;
  if (deterministicPlanningFastPath) return false;

  const deterministicFastPath = input.semanticHint.confidence >= 0.82
    && input.semanticHint.domains.length > 0
    && !unparsedEntity
    && !typoTolerantIntentCue
    && !compactTemporalRequest
    && !nonExecutionIntentCue
    && input.frame.turnKind === "standalone_request";
  if (deterministicFastPath) return false;

  const lowConfidenceWithEvidence = input.semanticHint.confidence < 0.82
    && (input.semanticHint.domains.length > 0 || input.frame.referencesPreviousContext);
  const unanchoredActionCue = input.semanticHint.domains.length === 0
    && input.semanticHint.confidence < 0.82
    && input.frame.intentHint === "general_assistance"
    && hasActionVerbCue(latest);

  return unparsedEntity
    || typoTolerantIntentCue
    || compactTemporalRequest
    || naturalPlanningSignal
    || nonExecutionIntentCue
    || lowConfidenceWithEvidence
    || unanchoredActionCue
    || hasActionableDomain;
}

export function conversationUnderstandingRoute(
  understanding: ConversationUnderstanding | null,
): "workspace_change" | "workspace_insight" | "planning" | "general_assistance" | undefined {
  if (!understanding || understanding.confidence < 0.72) return undefined;
  if (understanding.route === "follow_up") return undefined;
  const proposalAction = ["plan", "schedule", "reschedule"].includes(understanding.action)
    && understanding.operation === "planning";
  const mutatingAction = ["create", "update", "delete", "complete", "assign", "schedule", "reschedule"].includes(understanding.action);
  if (mutatingAction && !proposalAction && (
    (understanding.operation !== "write" && understanding.operation !== "mixed")
    || understanding.explicitness !== "explicit"
  )) return undefined;
  return understanding.route;
}

export function conversationUnderstandingTools(understanding: ConversationUnderstanding | null): string[] {
  if (!understanding || understanding.confidence < 0.72) return [];
  const domainsSet = new Set(understanding.domains);
  const { action, operation, explicitness } = understanding;
  if (understanding.route === "general_assistance" || understanding.route === "follow_up") return [];
  const writesAllowed = operation === "write" || operation === "mixed";
  const proposalAction = ["plan", "schedule", "reschedule"].includes(action) && operation === "planning";
  const mutatingAction = ["create", "update", "delete", "complete", "assign", "schedule", "reschedule"].includes(action);
  if (mutatingAction && !proposalAction && (!writesAllowed || explicitness !== "explicit")) return [];

  const names = new Set<string>();
  const recurringRoutineRequest = domainsSet.has("routine") && !domainsSet.has("team") && !domainsSet.has("project");
  if (action === "create" && domainsSet.has("task") && !recurringRoutineRequest) {
    names.add("create_task");
    if (understanding.slots.assigneeName) names.add("list_workspace_members");
  }
  if (action === "create" && domainsSet.has("project")) names.add("create_project");
  if (action === "create" && domainsSet.has("document")) names.add("create_document");
  if (domainsSet.has("routine")) {
    if (action === "create") names.add("create_routine");
    else if (action === "update" || action === "reschedule") names.add("update_routine");
    else if (action === "delete") names.add("delete_routine");
    if (action !== "create") names.add("list_routines");
  }
  if (["update", "delete", "complete", "assign"].includes(action) && domainsSet.has("task")) {
    names.add("list_my_work_tasks");
    if (action === "delete") names.add("delete_task");
    else names.add("update_task");
    if (action === "assign") names.add("list_workspace_members");
  }
  if (action === "reschedule" && domainsSet.has("task")) {
    names.add("list_my_work_tasks");
    names.add("propose_reschedule");
  }
  if (["update", "delete", "reschedule"].includes(action) && domainsSet.has("calendar")) {
    names.add("get_my_work_calendar");
    names.add(action === "delete" ? "delete_calendar_block" : "update_calendar_block");
  }
  if (action === "update" && domainsSet.has("project")) {
    names.add("list_projects");
    names.add("update_project");
  }
  if (action === "update" && domainsSet.has("document")) {
    names.add("search_documents");
    names.add("update_document");
  }
  if (action === "create" && domainsSet.has("calendar")) {
    if (domainsSet.has("task")) names.add("create_task");
    else {
      names.add("get_my_work_calendar");
      names.add("commit_schedule");
    }
  }
  if (action === "schedule" && domainsSet.has("routine") && !domainsSet.has("team") && !domainsSet.has("project")) {
    names.add("create_routine");
  }
  if (action === "schedule" && domainsSet.has("calendar")) {
    if (operation === "planning") {
      names.add("list_my_work_tasks");
      names.add("get_my_work_calendar");
      names.add("propose_schedule");
    } else {
      names.add("get_my_work_calendar");
      names.add("commit_schedule");
      if (domainsSet.has("task")) names.add("list_my_work_tasks");
    }
  }
  if (domainsSet.has("goal") && (action === "create" || action === "update" || action === "delete")) {
    names.add("list_goals");
    names.add("create_goal");
    names.add("update_goal");
    names.add("delete_goal");
    names.add("create_key_result");
    names.add("update_key_result_value");
    names.add("delete_key_result");
    names.add("create_milestone");
    names.add("update_milestone");
    names.add("delete_milestone");
  }
  if (domainsSet.has("reminder")) {
    names.add("list_reminders");
    names.add("create_reminder");
  }
  if (domainsSet.has("draft")) {
    names.add("list_goal_plan_drafts");
    names.add("apply_goal_plan");
  }
  if (domainsSet.has("notification")) {
    names.add("list_notifications");
    names.add("mark_notification_read");
    names.add("mark_all_notifications_read");
  }
  if (domainsSet.has("focus")) {
    names.add("list_focus_sessions");
    names.add("create_focus_session");
    names.add("update_focus_session");
  }
  if (domainsSet.has("action")) {
    names.add("list_pending_actions");
  }
  if (action === "plan" && domainsSet.has("goal")) {
    names.add("list_goals");
    names.add("propose_goal_plan");
  }
  if (action === "plan" && (domainsSet.has("task") || domainsSet.has("calendar"))) {
    names.add("list_my_work_tasks");
    names.add("list_goals");
    names.add("get_my_work_calendar");
    names.add("propose_schedule");
  }
  if (["inspect", "analyze"].includes(action)) {
    if (domainsSet.has("task")) names.add("list_my_work_tasks");
    if (domainsSet.has("goal")) {
      names.add("list_goals");
      names.add("get_progress");
      if (action === "analyze") names.add("goal_intelligence");
    }
    if (domainsSet.has("project")) {
      names.add("list_projects");
      names.add("get_project_timeline");
    }
    if (domainsSet.has("calendar")) {
      names.add("get_my_work_calendar");
      names.add("get_calendar");
    }
    if (domainsSet.has("team")) names.add("get_team_analytics");
    if (domainsSet.has("document")) {
      names.add("search_documents");
      names.add("search_workspace");
    }
    if (domainsSet.has("routine")) names.add("list_routines");
    if (domainsSet.has("focus")) names.add("get_focus_insights");
  }
  return [...names];
}

export function conversationUnderstandingSemanticFrame(
  understanding: ConversationUnderstanding | null,
  fallback: SemanticIntentFrame,
): SemanticIntentFrame {
  if (!understanding || understanding.confidence < 0.72) return fallback;
  const route = conversationUnderstandingRoute(understanding) ?? fallback.route;
  const operation = understanding.operation;
  const domain = understanding.domains.length > 1
    ? "mixed"
    : understanding.domains[0] ?? "general";
  return {
    version: 1,
    route,
    domain,
    domains: [...understanding.domains],
    action: understanding.action,
    actions: [understanding.action],
    operation,
    confidence: understanding.confidence,
    explicitMutation: (operation === "write" || operation === "mixed") && understanding.explicitness === "explicit",
    instructional: understanding.turnKind === "question" && understanding.action === "explain",
    hasTemporalReference: Boolean(understanding.slots.dateExpression || understanding.slots.timeRange),
    requiresClarification: understanding.missingSlots.length > 0
      || understanding.explicitness === "ambiguous"
      || (["create", "update", "delete", "complete", "assign", "schedule", "reschedule"].includes(understanding.action)
        && understanding.explicitness !== "explicit"),
    evidence: ["model-assisted-conversation-understanding"],
  };
}

export async function understandConversation(input: ConversationUnderstandingInput): Promise<ConversationUnderstanding | null> {
  const userMessages = input.messages.filter((message) => message.role === "user").slice(-6);
  const evidenceMessages = [...userMessages];
  const persistedOriginalRequest = input.state?.intent?.originalRequest?.trim();
  if (persistedOriginalRequest && !evidenceMessages.some((message) => message.content === persistedOriginalRequest)) {
    // DialogueState.originalRequest is copied from a real user turn. Retaining
    // it as an evidence source lets long clarification chains recover the
    // original request even after it falls outside the recent message window.
    evidenceMessages.unshift({ role: "user", content: persistedOriginalRequest });
  }
  const history = input.messages.slice(-10).map((message) => ({
    role: message.role,
    content: message.content.slice(0, 700),
  }));
  const compactInput = {
    locale: input.locale,
    timezone: input.timezone,
    currentLocalDateTime: toLocalIsoDateTime(input.now, input.timezone),
    latestUserMessage: userMessages.at(-1)?.content ?? "",
    recentConversation: history,
    persistedDialogue: compactState(input.state),
    fastRoutingHint: {
      route: input.semanticHint.route,
      domains: input.semanticHint.domains,
      action: input.semanticHint.action,
      confidence: input.semanticHint.confidence,
      evidence: input.semanticHint.evidence.slice(0, 8),
      dialogueTurnKind: input.frame.turnKind,
      referencesPreviousContext: input.frame.referencesPreviousContext,
    },
  };

  const system = [
    "You are NEXORA's natural-language conversation interpreter.",
    "Understand the user's intended meaning, not only literal keywords or exact command templates.",
    "Handle colloquial Persian, informal Persian spelling, Arabic/Persian digits, typos, missing verbs, fragments, mixed Persian-English, corrections, ellipsis, and short answers.",
    "When a spelling mistake has one obvious correction in context, return the corrected spelling in the relevant title/name slot while keeping evidence as the exact original user text (for example, value=«مطالعه ریاضی», evidence=«مطاله ریاضی»). Preserve proper names, numbers, acronyms, and user-chosen labels unless the correction is unambiguous. If multiple interpretations are plausible, do not guess; leave the slot missing and ask one focused question.",
    "Use the recent conversation and persisted dialogue state to resolve references such as «همونو»، «اون یکی»، «عصر»، «نه فیزیک ۴»، «یکم عقب‌تر».",
    "When the user answers a clarification question, merge that answer with the original request and preserve every still-valid slot. A reply such as «بعدازظهر» is not a new task and must not erase the task title or date.",
    "When the user corrects one field, replace only that field; keep all other previously grounded fields unchanged.",
    "If the time range and its day-part were supplied in different user messages, extract them as separate grounded slots. Do not fabricate a combined evidence span that does not exist in one user message.",
    "The latest explicit user correction supersedes earlier values. Do not ask again for information already present.",
    "Distinguish ordinary conversation, advice, questions, planning, hypothetical questions, negated commands, implied intent, and explicit requests to change NEXORA data. Asking «به نظرت بسازم؟» or saying «نمی‌خوام بسازی» is not an explicit write request.",
    "Capability map (domains = what the request is about, actions = what to do): task -> create/list/update/complete/delete/assign tasks; calendar -> read schedule, propose a schedule for existing work (planning), or write exact-time blocks (explicit write); goal -> goals, goal intelligence, goal-plan drafts, creating/editing/deleting goals, adding/editing/removing Key Results and milestones, and applying an approved draft; reminder -> reminders (create or list); draft -> prepared plan drafts awaiting review/apply; action -> prepared approval actions the user can review; routine -> recurring personal activities and their occurrences; project -> projects and timelines; document -> documents; team -> members and analytics; focus -> focus history and starting/controlling focus sessions; notification -> workspace notifications (list, mark read). A schedule proposal does not write anything; only an explicit exact-time request becomes a calendar write.",
    "Colloquial mappings to generalize from (meaning, not wording): «برنامم رو بچین و توی تقویم باشه» mentioning a goal = domains goal+calendar, action schedule or plan; «یه عادت ورزش شبانه می‌خوام» = routine+calendar, action create, operation write; «کارام رو بچین که فردا انجامشون بدم» = task+calendar, action schedule, operation planning; «امروز چی دارم؟» = task+calendar, action inspect. Short answers to the assistant's questions (level «مبتدی», capacity «۱ ساعت هر روز», duration «تا آخر تابستان») keep the domains/action of the request they answer, with referencesPreviousContext=true.",
    "A named piece of work the user asks to create as a task belongs to the task domain. If that new task has an exact time range, include both task and calendar domains so the server can create one linked Task + Calendar Block. A standalone study/focus/fitness time block without a task request is calendar-only.",
    "A write is explicit only when the user clearly asks NEXORA to perform it. If the intent is merely implied or ambiguous, do not classify it as explicit; ask one natural, focused question.",
    "Never invent task titles, dates, times, owners, workspace names, entity IDs, or approvals.",
    "For every non-null extracted slot, evidence must be an exact short span copied from a USER message in recentConversation or from persistedDialogue.originalRequest (a verbatim copy of an earlier user turn). Never cite assistant text as evidence. If no user evidence exists, return null for that slot.",
    "Return dateExpression and timeRange as the user's original natural-language expression, not an ISO timestamp. The server will parse and validate dates/times in the user's timezone.",
    "You may also return normalizedTimeRange24 as HH:mm–HH:mm only when the user's evidence explicitly resolves AM/PM (for example 6 PM, عصر, شب, صبح) or clearly uses 24-hour values. For ambiguous «6 تا 8» without a day-part, set normalizedTimeRange24=null and include time_range in missingSlots.",
    "Do not return tool names, database IDs, hidden reasoning, or long explanations. Keep clarification in the user's language.",
    "If the user is simply chatting, set route=general_assistance, action=unknown or explain, operation=unknown/read, explicitness=none, and no domains.",
    "Return only the requested structured object.",
  ].join(" ");

  try {
    const raw = await aiGateway.generateStructured(input.userId, "chat", {
      name: "understand_conversation",
      description: "Interpret one natural-language turn using bounded conversation context and return grounded intent and entity slots.",
      system,
      prompt: JSON.stringify(compactInput),
      schema: conversationUnderstandingSchema,
      context: compactInput,
      maxOutputTokens: 420,
    }, input.conversationTurnId ? { conversationTurnId: input.conversationTurnId } : {});
    const parsed = parseGroundedConversationUnderstanding(raw, evidenceMessages);
    if (!parsed) {
      logger.warn({
        feature: "chat",
        event: "conversation_understanding_invalid_output",
      }, "Model-assisted conversation understanding returned an invalid or ungrounded structure");
      return null;
    }
    return parsed;
  } catch (error) {
    logger.warn({
      err: error,
      feature: "chat",
      event: "conversation_understanding_unavailable",
    }, "Model-assisted conversation understanding failed; deterministic routing will continue");
    return null;
  }
}
