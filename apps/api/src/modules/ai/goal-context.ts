import { randomUUID } from "node:crypto";
import { normalizeDialogueText } from "./dialogue-intelligence.js";

export type GoalProvenance = {
  source: "user" | "system" | "model" | "verified_action";
  evidence: string;
  confidence: number;
  updatedAt: string;
};

export type PersistedGoalContext = {
  id: string;
  title: string;
  description: string;
  subject: string;
  desiredOutcome: string;
  targetDurationDays: number | null;
  planWeeks: number | null;
  startDate: string;
  targetDate: string | null;
  availableDailyMinutes: number | null;
  currentSkillLevel: string | null;
  constraints: string[];
  plan: Record<string, unknown> | null;
  planDraftId: string | null;
  appliedGoalId: string | null;
  scheduleProposalId: string | null;
  planStatus: "not_generated" | "current" | "stale" | "draft" | "applied";
  associatedTasks: string[];
  associatedCalendarEvents: string[];
  schedulingStatus: "not_requested" | "needs_availability" | "proposal_ready" | "awaiting_confirmation" | "scheduled" | "partially_scheduled";
  userApprovalStatus: "not_requested" | "plan_review" | "tasks_review" | "calendar_review" | "approved" | "rejected";
  sourceConversationId: string | null;
  confidence: number;
  provenance: Record<string, GoalProvenance>;
  stage: "understanding" | "planning" | "review" | "task_decomposition" | "scheduling" | "execution" | "completed";
  updatedAt: string;
};

const NUMBER_WORDS: Record<string, number> = {
  one: 1, a: 1, an: 1, two: 2, three: 3, four: 4, five: 5, six: 6,
  seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  یک: 1, دو: 2, سه: 3, چهار: 4, پنج: 5, شش: 6, هفت: 7, هشت: 8,
  نه: 9, ده: 10, یازده: 11, دوازده: 12,
};

export function parseCount(value: string): number | null {
  const normalized = value.replace(/[۰-۹]/g, (digit) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)))
    .replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit))).trim().toLocaleLowerCase();
  const numeric = Number(normalized);
  if (Number.isFinite(numeric) && numeric > 0 && numeric <= 730) return Math.floor(numeric);
  return NUMBER_WORDS[normalized] ?? null;
}

const SEASON_ENDS: Array<{ pattern: RegExp; month: number; day: number }> = [
  { pattern: /(?:بهار|\bspring\b)/iu, month: 2, day: 20 },
  { pattern: /(?:تابستان|\bsummer\b)/iu, month: 8, day: 22 },
  { pattern: /(?:پاییز|پائیز|\b(?:autumn|fall)\b)/iu, month: 11, day: 21 },
  { pattern: /(?:زمستان|\bwinter\b)/iu, month: 1, day: 20 },
];

/** "تا آخر تابستان" / "end of summer" is a grounded user deadline: the season's end date. */
function extractSeasonEndDuration(normalized: string, now: Date): { durationDays: number; planWeeks: number } | null {
  const season = SEASON_ENDS.find(({ pattern }) => pattern.test(normalized));
  if (!season || !/(?:آخر|پایان|انتها|end of|by the end)/iu.test(normalized)) return null;
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  let target = Date.UTC(now.getUTCFullYear(), season.month, season.day);
  if (target <= today) target = Date.UTC(now.getUTCFullYear() + 1, season.month, season.day);
  const durationDays = Math.round((target - today) / 86_400_000);
  if (durationDays < 1 || durationDays > 3650) return null;
  return { durationDays, planWeeks: Math.max(1, Math.ceil(durationDays / 7)) };
}

export function extractGoalDuration(text: string, now: Date = new Date()): { durationDays: number; planWeeks: number } | null {
  const normalized = normalizeDialogueText(text);
  const match = normalized.match(/(?:for|over\s+the\s+next|within|in\s+the\s+next|next)?\s*([\p{L}\p{N}۰-۹٠-٩]+)\s*(days?|weeks?|months?|years?|روز|هفته|ماه|سال)/iu);
  if (!match) return extractSeasonEndDuration(normalized, now);
  const count = parseCount(match[1]!);
  if (!count) return null;
  const unit = match[2]!.toLocaleLowerCase();
  const durationDays = /weeks?|هفته/iu.test(unit) ? count * 7
    : /months?|ماه/iu.test(unit) ? count * 30
      : /years?|سال/iu.test(unit) ? count * 365 : count;
  if (durationDays < 1 || durationDays > 3650) return null;
  const planWeeks = /weeks?|هفته/iu.test(unit) ? count
    : /months?|ماه/iu.test(unit) ? count * 4
      : Math.max(1, Math.round(durationDays / 7));
  return { durationDays, planWeeks };
}

export function extractDailyCapacityMinutes(text: string): number | null {
  const normalized = normalizeDialogueText(text);
  const match = normalized.match(/(?:(روزانه|هر\s*روز|every\s+day|daily)\s*)?(?:(?:i\s+have|available|can\s+study|study\s+for|spend)\s+)?([\p{L}\p{N}۰-۹٠-٩]+(?:\.\d+)?)\s*(hours?|hrs?|minutes?|mins?|ساعت|دقیقه)\s*(?:available\s*)?(?:(each\s+day|per\s+day|a\s+day|daily|every\s+day|روزانه|هر\s*روز|در\s*روز|روز))?/iu);
  if (!match || !(match[1] || match[4])) return null;
  const amount = parseCount(match[2]!) ?? Number(match[2]);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const minutes = /hours?|hrs?|ساعت/iu.test(match[3]!) ? Math.round(amount * 60) : Math.round(amount);
  return minutes <= 1440 ? minutes : null;
}

export function extractLearningObjective(text: string, now: Date = new Date()): { title: string; subject: string; durationDays: number | null; planWeeks: number | null } | null {
  const value = text.replace(/\s+/gu, " ").trim();
  const start = value.match(/(?:i\s+(?:want|would\s+like|hope|plan|need)\s+to\s+(?:learn|study|master)|help\s+me\s+learn|learn|study|می\s*خوام\s*(?:که\s*)?(?:یاد\s*بگیرم|یادگیری|بخونم)|می\s*خواهم\s*(?:که\s*)?(?:یاد\s*بگیرم|یادگیری|مطالعه\s*کنم)|قصد\s*دارم\s*(?:یاد\s*بگیرم|مطالعه\s*کنم)|یادگیری|یاد\s*بگیرم)/iu);
  if (!start || start.index === undefined) return null;
  const tail = value.slice(start.index + start[0].length).trim().replace(/^(?:the|a|an|fundamentals?\s+of|basics?\s+of|مبانی|اصول|مقدمات)\s+/iu, "");
  const subject = tail.split(/\s+(?:over\s+the\s+next|for\s+the\s+next|within|in\s+the\s+next|by\s+\d{4}|and\s+(?:tell|show|help)|تا\s+مدت)|[.!?؟،؛]/iu)[0]
    ?.replace(/\s+(?:tell me what to do|and how to organize.*)$/iu, "").trim();
  if (!subject || subject.length < 2 || subject.length > 300) return null;
  const duration = extractGoalDuration(value, now);
  return {
    title: `Learn ${subject}`,
    subject,
    durationDays: duration?.durationDays ?? null,
    planWeeks: duration?.planWeeks ?? null,
  };
}

export function isLearningPlanRequest(text: string): boolean {
  if (!extractLearningObjective(text)) return false;
  const value = normalizeDialogueText(text);
  return /(?:\b(?:tell me what to do|how to organize|organize my learning|make a roadmap|learning plan|plan my learning|what should i do|roadmap|study plan)\b|\b(?:organize|structure|plan)\s+my\s+learning\b|چطور\s+(?:یادگیری|مطالعه).{0,20}(?:برنامه|سازمان)|برنامه.?ریزی\s+(?:یادگیری|مطالعه)|مسیر\s+یادگیری|برنامه\s+مطالعه|برای\s+یادگیری.{0,40}(?:برنامه|مسیر|چیکار))/iu.test(value);
}

export function isGoalPlanningFollowUp(text: string): boolean {
  const value = normalizeDialogueText(text);
  return /(?:\b(?:let'?s\s+)?(?:make|build|prepare|create|write)\s+(?:a\s+)?plan\s+(?:for\s+me|for\s+this|for\s+it)?\b|\buse\s+the\s+previous\s+plan\b|\bturn\s+that\s+into\s+(?:a\s+)?plan\b|\bcontinue\s+(?:with\s+)?my\s+(?:previous\s+)?objective\b|همون\s+برنامه|همان\s+برنامه|برنامه\s+رو\s+ادامه|ادامه\s+همون\s+برنامه|برام\s+(?:یه\s+)?برنامه\s+(?:بچین|بساز|درست\s+کن)|برنامه\s+برای\s+همین\s+هدف|برنام(?:ه\s*(?:ام|ات|اش|مون|تون|مان|تان)|م|ت|ش)\s*(?:رو|را)?\s*(?:بچین|بچینی|بساز|بسازی|درست\s+کن|تنظیم\s+کن)|برنامه\s+(?:رو\s+)?(?:بچین|بساز|درست\s+کن|تنظیم\s+کن)|(?:بچین|بساز|درست\s+کن|تنظیم\s+کن)\s*(?:برام\s+)?برنام(?:ه\s*(?:ام|ات|اش|مون|تون|مان|تان)|م|ت|ش))/iu.test(value);
}

export function isGoalExecutionRequest(text: string): boolean {
  const value = normalizeDialogueText(text);
  return /(?:\b(?:create|make|turn)\s+(?:the\s+)?(?:plan|milestones?)\s+into\s+tasks?\b|\bcreate\s+(?:my\s+)?tasks?\b.{0,60}\b(?:schedule|calendar)\b|\bput\s+(?:them|those|the tasks?)\s+(?:into|on|in)\s+(?:my\s+)?(?:schedule|calendar)\b|\b(?:schedule|calendar)\b.{0,50}\b(?:tasks?|plan)\b|(?:تسک|وظیفه|کارها)\s*(?:رو|را)?\s*(?:بساز|ایجاد\s*کن|درست\s*کن|تبدیل\s*کن).{0,60}(?:تقویم|برنامه|زمان.?بندی)|(?:تسک|وظیفه|کارها).{0,50}(?:تو|داخل|در)\s*(?:تقویم|برنامه)|(?:بذار|بزار|بگذار).{0,35}(?:تسک|کارها|همونا).{0,35}(?:تقویم|برنامه))/iu.test(value);
}

export function referencesActiveGoal(text: string): boolean {
  const value = normalizeDialogueText(text);
  return /(?:\b(?:same\s+goal|same\s+thing\s+i\s+mentioned|previous\s+(?:goal|plan|objective)|that\s+goal|this\s+goal|turn\s+that\s+into\s+tasks|schedule\s+the\s+same\s+thing|continue\s+with\s+my\s+previous\s+objective)\b|همون\s+قبلی|همون\s+چیزی\s+که\s+گفتم|همین\s+هدف|همون\s+برنامه|قبلی\s+رو\s+تسک\s+کن|همونو\s+توی\s+تقویم\s+بذار|ادامه\s+همون\s+برنامه|این\s+رو\s+به\s+تسک\s+تبدیل\s+کن|برنام(?:ه\s*(?:ام|ات|اش|مون|تون|مان|تان)|م|ت|ش)\s*(?:رو|را)?\s*(?:بچین|بساز|درست\s+کن|تنظیم\s+کن)|برنامه\s+(?:رو\s+)?(?:بچین|بساز|درست\s+کن|تنظیم\s+کن))/iu.test(value);
}

export function createGoalContext(input: { text: string; now: Date; conversationId?: string }): PersistedGoalContext | null {
  const objective = extractLearningObjective(input.text, input.now);
  if (!objective) return null;
  const timestamp = input.now.toISOString();
  const source: GoalProvenance = { source: "user", evidence: input.text.slice(0, 500), confidence: 0.95, updatedAt: timestamp };
  return {
    id: randomUUID(),
    title: objective.title.slice(0, 160),
    description: input.text.slice(0, 2000),
    subject: objective.subject,
    desiredOutcome: input.text.slice(0, 1000),
    targetDurationDays: objective.durationDays,
    planWeeks: objective.planWeeks,
    startDate: timestamp,
    targetDate: objective.durationDays ? new Date(input.now.getTime() + objective.durationDays * 86_400_000).toISOString() : null,
    availableDailyMinutes: null,
    currentSkillLevel: null,
    constraints: [],
    plan: null,
    planDraftId: null,
    appliedGoalId: null,
    scheduleProposalId: null,
    planStatus: "not_generated",
    associatedTasks: [],
    associatedCalendarEvents: [],
    schedulingStatus: "not_requested",
    userApprovalStatus: "not_requested",
    sourceConversationId: input.conversationId ?? null,
    confidence: 0.95,
    provenance: { title: source, description: source, subject: source, duration: source },
    stage: "understanding",
    updatedAt: timestamp,
  };
}

const SKILL_LEVEL_CUE = /(?:مبتدی|تازه\s*کار|متوسط|پیشرفته|حرفه\s*ای|\bbeginner\b|\belementary\b|\bintermediate\b|\badvanced\b)/iu;

/** A one-word skill answer ("مبتدی") to the assistant's level question. */
export function extractSkillLevel(text: string): string | null {
  const match = normalizeDialogueText(text).match(SKILL_LEVEL_CUE);
  return match ? match[0] : null;
}

export function updateGoalSkillLevel(goal: PersistedGoalContext, text: string, now: Date): PersistedGoalContext {
  const level = extractSkillLevel(text);
  if (!level || goal.currentSkillLevel === level) return goal;
  return {
    ...goal,
    currentSkillLevel: level,
    updatedAt: now.toISOString(),
    provenance: { ...goal.provenance, currentSkillLevel: { source: "user", evidence: text.slice(0, 300), confidence: 0.9, updatedAt: now.toISOString() } },
  };
}

export function mentionsGoalSubject(goal: PersistedGoalContext, text: string): boolean {
  const normalized = normalizeDialogueText(text);
  const words = normalizeDialogueText(goal.subject).split(/\s+/u).filter((part) => part.length > 2);
  return words.some((word) => normalized.includes(word));
}

export function resolveActiveGoalReference(goals: readonly PersistedGoalContext[], text: string): { goal: PersistedGoalContext | null; ambiguous: boolean } {
  if (!goals.length) return { goal: null, ambiguous: false };
  const matches = goals.filter((goal) => mentionsGoalSubject(goal, text));
  if (matches.length === 1) return { goal: matches[0]!, ambiguous: false };
  if (matches.length > 1) return { goal: null, ambiguous: true };
  const continuation = referencesActiveGoal(text) || isGoalPlanningFollowUp(text) || isGoalExecutionRequest(text)
    || extractDailyCapacityMinutes(text) !== null || extractGoalDuration(text) !== null || extractSkillLevel(text) !== null;
  if (goals.length === 1 && continuation) return { goal: goals[0]!, ambiguous: false };
  if (goals.length > 1 && continuation) return { goal: null, ambiguous: true };
  return { goal: null, ambiguous: false };
}

export function updateGoalDailyCapacity(goal: PersistedGoalContext, text: string, now: Date): PersistedGoalContext {
  const minutes = extractDailyCapacityMinutes(text);
  if (!minutes) return goal;
  const updatedAt = now.toISOString();
  return {
    ...goal,
    availableDailyMinutes: minutes,
    plan: goal.plan,
    planStatus: goal.plan ? "stale" : goal.planStatus,
    updatedAt,
    provenance: { ...goal.provenance, availableDailyMinutes: { source: "user", evidence: text.slice(0, 300), confidence: 0.98, updatedAt } },
  };
}

export function updateGoalDuration(goal: PersistedGoalContext, text: string, now: Date): PersistedGoalContext {
  const duration = extractGoalDuration(text, now);
  if (!duration) return goal;
  const updatedAt = now.toISOString();
  return {
    ...goal,
    targetDurationDays: duration.durationDays,
    planWeeks: duration.planWeeks,
    targetDate: new Date(now.getTime() + duration.durationDays * 86_400_000).toISOString(),
    plan: null,
    planDraftId: null,
    planStatus: "not_generated",
    userApprovalStatus: "not_requested",
    updatedAt,
    provenance: { ...goal.provenance, duration: { source: "user", evidence: text.slice(0, 300), confidence: 0.98, updatedAt } },
  };
}

export function goalContextFromPlanDraft(input: {
  id: string;
  status: string;
  goalId?: string | null;
  input: unknown;
  plan: unknown;
  createdAt?: Date;
}): PersistedGoalContext | null {
  if (!input.input || typeof input.input !== "object" || Array.isArray(input.input)) return null;
  const draftInput = input.input as Record<string, unknown>;
  if (typeof draftInput.goal !== "string" || typeof draftInput.workspaceId !== "string") return null;
  const objective = extractLearningObjective(draftInput.goal);
  const plan = input.plan && typeof input.plan === "object" && !Array.isArray(input.plan) ? input.plan as Record<string, unknown> : null;
  const milestones = plan && Array.isArray(plan.milestones) ? plan.milestones : [];
  const timestamp = (input.createdAt ?? new Date()).toISOString();
  const durationDays = typeof draftInput.targetDurationDays === "number" ? draftInput.targetDurationDays
    : objective?.durationDays ?? null;
  const planWeeks = typeof draftInput.milestoneWeeks === "number" ? draftInput.milestoneWeeks
    : objective?.planWeeks ?? (milestones.length || null);
  const evidence = draftInput.goal.slice(0, 500);
  const provenance: GoalProvenance = { source: "user", evidence, confidence: 0.95, updatedAt: timestamp };
  const deadline = typeof draftInput.deadline === "string" ? draftInput.deadline : null;
  const schedulingStatus = ["not_requested", "needs_availability", "proposal_ready", "awaiting_confirmation", "scheduled", "partially_scheduled"]
    .find((status) => status === draftInput.schedulingStatus) as PersistedGoalContext["schedulingStatus"] | undefined;
  const userApprovalStatus = ["not_requested", "plan_review", "tasks_review", "calendar_review", "approved", "rejected"]
    .find((status) => status === draftInput.userApprovalStatus) as PersistedGoalContext["userApprovalStatus"] | undefined;
  return {
    id: typeof draftInput.goalContextId === "string" ? draftInput.goalContextId : input.id,
    title: objective?.title ?? (typeof plan?.title === "string" ? plan.title.slice(0, 160) : evidence.slice(0, 160)),
    description: draftInput.goal.slice(0, 2000),
    subject: objective?.subject ?? draftInput.goal.slice(0, 300),
    desiredOutcome: draftInput.goal.slice(0, 1000),
    targetDurationDays: durationDays,
    planWeeks,
    startDate: timestamp,
    targetDate: deadline && /^\d{4}-\d{2}-\d{2}$/u.test(deadline) ? `${deadline}T12:00:00.000Z` : null,
    availableDailyMinutes: typeof draftInput.weeklyHours === "number" ? Math.min(1440, Math.round(draftInput.weeklyHours * 60 / 7)) : null,
    currentSkillLevel: typeof draftInput.currentLevel === "string" ? draftInput.currentLevel.slice(0, 300) : null,
    constraints: typeof draftInput.constraints === "string" ? [draftInput.constraints.slice(0, 300)] : [],
    plan,
    planDraftId: input.id,
    appliedGoalId: input.status === "applied" && typeof input.goalId === "string" ? input.goalId : null,
    scheduleProposalId: typeof draftInput.scheduleProposalId === "string" ? draftInput.scheduleProposalId : null,
    planStatus: input.status === "applied" ? "applied" : "draft",
    associatedTasks: Array.isArray(draftInput.associatedTasks) ? draftInput.associatedTasks.filter((id): id is string => typeof id === "string").slice(0, 100) : [],
    associatedCalendarEvents: Array.isArray(draftInput.associatedCalendarEvents) ? draftInput.associatedCalendarEvents.filter((id): id is string => typeof id === "string").slice(0, 100) : [],
    schedulingStatus: schedulingStatus ?? "not_requested",
    userApprovalStatus: userApprovalStatus ?? (input.status === "applied" ? "approved" : "plan_review"),
    sourceConversationId: null,
    confidence: 0.95,
    provenance: { description: provenance, subject: provenance, duration: provenance },
    stage: input.status === "applied" ? "task_decomposition" : "review",
    updatedAt: timestamp,
  };
}

export function parsePersistedGoals(value: unknown): PersistedGoalContext[] {
  if (!Array.isArray(value)) return [];
  const isRecord = (item: unknown): item is Record<string, unknown> => Boolean(item) && typeof item === "object" && !Array.isArray(item);
  const validIso = (item: unknown): item is string => typeof item === "string" && Number.isFinite(Date.parse(item));
  const validEnum = <T extends string>(item: unknown, options: readonly T[], fallback: T): T =>
    typeof item === "string" && options.includes(item as T) ? item as T : fallback;
  return value.filter(isRecord).filter((item) => typeof item.id === "string" && typeof item.title === "string"
    && typeof item.description === "string" && typeof item.subject === "string" && validIso(item.startDate))
    .slice(-5).map((item) => {
      const provenance: Record<string, GoalProvenance> = {};
      if (isRecord(item.provenance)) for (const [key, raw] of Object.entries(item.provenance)) {
        if (!isRecord(raw) || !validIso(raw.updatedAt) || typeof raw.evidence !== "string") continue;
        provenance[key] = {
          source: validEnum(raw.source, ["user", "system", "model", "verified_action"] as const, "system"),
          evidence: raw.evidence.slice(0, 500),
          confidence: typeof raw.confidence === "number" && Number.isFinite(raw.confidence) ? Math.max(0, Math.min(1, raw.confidence)) : 0.5,
          updatedAt: raw.updatedAt,
        };
      }
      return {
        id: item.id as string,
        title: (item.title as string).slice(0, 160),
        description: (item.description as string).slice(0, 2000),
        subject: (item.subject as string).slice(0, 300),
        desiredOutcome: typeof item.desiredOutcome === "string" ? item.desiredOutcome.slice(0, 1000) : (item.description as string).slice(0, 1000),
        targetDurationDays: typeof item.targetDurationDays === "number" && Number.isFinite(item.targetDurationDays) ? Math.max(1, Math.min(3650, Math.floor(item.targetDurationDays))) : null,
        planWeeks: typeof item.planWeeks === "number" && Number.isFinite(item.planWeeks) ? Math.max(1, Math.min(52, Math.floor(item.planWeeks))) : null,
        startDate: item.startDate as string,
        targetDate: validIso(item.targetDate) ? item.targetDate : null,
        availableDailyMinutes: typeof item.availableDailyMinutes === "number" && Number.isFinite(item.availableDailyMinutes) ? Math.max(1, Math.min(1440, Math.floor(item.availableDailyMinutes))) : null,
        currentSkillLevel: typeof item.currentSkillLevel === "string" ? item.currentSkillLevel.slice(0, 300) : null,
        constraints: Array.isArray(item.constraints) ? item.constraints.filter((entry): entry is string => typeof entry === "string").slice(0, 12).map((entry) => entry.slice(0, 300)) : [],
        plan: isRecord(item.plan) ? item.plan : null,
        planDraftId: typeof item.planDraftId === "string" ? item.planDraftId.slice(0, 100) : null,
        appliedGoalId: typeof item.appliedGoalId === "string" ? item.appliedGoalId.slice(0, 100) : null,
        scheduleProposalId: typeof item.scheduleProposalId === "string" ? item.scheduleProposalId.slice(0, 100) : null,
        planStatus: validEnum(item.planStatus, ["not_generated", "current", "stale", "draft", "applied"] as const, "not_generated"),
        associatedTasks: Array.isArray(item.associatedTasks) ? item.associatedTasks.filter((entry): entry is string => typeof entry === "string").slice(0, 100) : [],
        associatedCalendarEvents: Array.isArray(item.associatedCalendarEvents) ? item.associatedCalendarEvents.filter((entry): entry is string => typeof entry === "string").slice(0, 100) : [],
        schedulingStatus: validEnum(item.schedulingStatus, ["not_requested", "needs_availability", "proposal_ready", "awaiting_confirmation", "scheduled", "partially_scheduled"] as const, "not_requested"),
        userApprovalStatus: validEnum(item.userApprovalStatus, ["not_requested", "plan_review", "tasks_review", "calendar_review", "approved", "rejected"] as const, "not_requested"),
        sourceConversationId: typeof item.sourceConversationId === "string" ? item.sourceConversationId.slice(0, 100) : null,
        confidence: typeof item.confidence === "number" && Number.isFinite(item.confidence) ? Math.max(0, Math.min(1, item.confidence)) : 0.5,
        provenance,
        stage: validEnum(item.stage, ["understanding", "planning", "review", "task_decomposition", "scheduling", "execution", "completed"] as const, "understanding"),
        updatedAt: validIso(item.updatedAt) ? item.updatedAt : item.startDate as string,
      };
    });
}
