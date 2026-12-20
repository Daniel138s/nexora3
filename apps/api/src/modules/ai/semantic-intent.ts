import { isInstructionalQuestion, normalizeDialogueText } from "./dialogue-intelligence.js";
import { analyzeUserUtterance, hasExplicitCalendarCommitDirective, isExplicitRescheduleDirective, isExplicitSchedulePlanDirective, isPersonalScheduleRead } from "./user-utterance.js";

export type SemanticDomain = "task" | "calendar" | "goal" | "project" | "team" | "document" | "routine" | "focus" | "mixed" | "general";
export type SemanticAction = "create" | "update" | "delete" | "complete" | "assign" | "schedule" | "reschedule" | "plan" | "analyze" | "inspect" | "explain" | "unknown";
export type SemanticOperation = "read" | "write" | "planning" | "mixed" | "unknown";
export type SemanticRoute = "workspace_change" | "workspace_insight" | "planning" | "general_assistance";

export type SemanticIntentFrame = {
  version: 1;
  route: SemanticRoute;
  domain: SemanticDomain;
  domains: Exclude<SemanticDomain, "mixed" | "general">[];
  action: SemanticAction;
  actions: SemanticAction[];
  operation: SemanticOperation;
  confidence: number;
  explicitMutation: boolean;
  instructional: boolean;
  hasTemporalReference: boolean;
  requiresClarification: boolean;
  evidence: string[];
};

type PhraseSignal = { phrase: string; weight: number; evidence: string };

function includesPhrase(text: string, phrase: string): boolean {
  if (/[^\x00-\x7F]/u.test(phrase)) return text.includes(phrase);
  return new RegExp(`(^|[^a-z0-9])${phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z0-9]|$)`, "i").test(text);
}

function matches(text: string, signals: readonly PhraseSignal[]): PhraseSignal[] {
  return signals.filter((signal) => includesPhrase(text, signal.phrase));
}

const DOMAIN_SIGNALS: Record<Exclude<SemanticDomain, "mixed" | "general">, readonly PhraseSignal[]> = {
  task: [
    { phrase: "task", weight: 1.2, evidence: "task" }, { phrase: "tasks", weight: 1.2, evidence: "tasks" },
    { phrase: "todo", weight: 1.1, evidence: "todo" }, { phrase: "to-do", weight: 1.1, evidence: "to-do" },
    { phrase: "تسک", weight: 1.2, evidence: "تسک" }, { phrase: "وظیفه", weight: 1.2, evidence: "وظیفه" },
    { phrase: "وظایف", weight: 1.2, evidence: "وظایف" }, { phrase: "کارهای من", weight: 1.1, evidence: "کارهای من" },
    { phrase: "کارام", weight: 1, evidence: "کارام" }, { phrase: "کارهای", weight: 0.9, evidence: "کارهای" },
    { phrase: "کارای", weight: 0.9, evidence: "کارای" },
  ],
  calendar: [
    { phrase: "calendar", weight: 1.2, evidence: "calendar" }, { phrase: "meeting", weight: 1.1, evidence: "meeting" },
    { phrase: "event", weight: 1.1, evidence: "event" }, { phrase: "appointment", weight: 1.1, evidence: "appointment" },
    { phrase: "تقویم", weight: 1.3, evidence: "تقویم" }, { phrase: "رویداد", weight: 1.1, evidence: "رویداد" },
    { phrase: "جلسه", weight: 1.1, evidence: "جلسه" }, { phrase: "قرار", weight: 0.8, evidence: "قرار" },
    { phrase: "زمان مطالعه", weight: 1.1, evidence: "زمان مطالعه" }, { phrase: "وقت مطالعه", weight: 1.1, evidence: "وقت مطالعه" },
    { phrase: "بازه تمرکز", weight: 1.1, evidence: "بازه تمرکز" }, { phrase: "زمان ورزش", weight: 1.1, evidence: "زمان ورزش" },
    { phrase: "weekly schedule", weight: 1.1, evidence: "weekly schedule" }, { phrase: "daily schedule", weight: 1.1, evidence: "daily schedule" },
    { phrase: "my schedule", weight: 1, evidence: "my schedule" }, { phrase: "time block", weight: 1.1, evidence: "time block" },
    { phrase: "schedule study", weight: 1.1, evidence: "schedule study" }, { phrase: "schedule it", weight: 1.1, evidence: "schedule it" },
    { phrase: "schedule a meeting", weight: 1.1, evidence: "schedule a meeting" },
    { phrase: "schedule an event", weight: 1.1, evidence: "schedule an event" }, { phrase: "study block", weight: 1.1, evidence: "study block" },
    { phrase: "focus block", weight: 1.1, evidence: "focus block" }, { phrase: "workout block", weight: 1.1, evidence: "workout block" },
    { phrase: "study", weight: 0.65, evidence: "study" }, { phrase: "studying", weight: 0.65, evidence: "studying" },
    { phrase: "reading", weight: 0.65, evidence: "reading" }, { phrase: "workout", weight: 0.65, evidence: "workout" },
    { phrase: "exercise", weight: 0.65, evidence: "exercise" }, { phrase: "مطالعه", weight: 0.65, evidence: "مطالعه" },
    { phrase: "ورزش", weight: 0.65, evidence: "ورزش" }, { phrase: "استراحت", weight: 0.65, evidence: "استراحت" },
    { phrase: "برنامه هفتگی", weight: 1.1, evidence: "برنامه هفتگی" }, { phrase: "برنامه روزانه", weight: 1.1, evidence: "برنامه روزانه" },
  ],
  goal: [
    { phrase: "goal", weight: 1.2, evidence: "goal" }, { phrase: "goals", weight: 1.2, evidence: "goals" },
    { phrase: "okr", weight: 1.3, evidence: "OKR" }, { phrase: "objective", weight: 1.1, evidence: "objective" },
    { phrase: "هدف", weight: 1.1, evidence: "هدف" }, { phrase: "اهداف", weight: 1.2, evidence: "اهداف" },
    { phrase: "نتیجه کلیدی", weight: 1.2, evidence: "نتیجه کلیدی" },
  ],
  project: [
    { phrase: "project", weight: 1.2, evidence: "project" }, { phrase: "projects", weight: 1.2, evidence: "projects" },
    { phrase: "پروژه", weight: 1.2, evidence: "پروژه" }, { phrase: "گانت", weight: 1.1, evidence: "گانت" },
    { phrase: "milestone", weight: 1.1, evidence: "milestone" }, { phrase: "مایلستون", weight: 1.1, evidence: "مایلستون" },
  ],
  team: [
    { phrase: "team", weight: 0.45, evidence: "team" }, { phrase: "team capacity", weight: 1.2, evidence: "team capacity" }, { phrase: "team members", weight: 1.2, evidence: "team members" }, { phrase: "teammate", weight: 1.1, evidence: "teammate" },
    { phrase: "members", weight: 1, evidence: "members" }, { phrase: "workload", weight: 1.2, evidence: "workload" },
    { phrase: "ظرفیت تیم", weight: 1.3, evidence: "ظرفیت تیم" }, { phrase: "اعضای تیم", weight: 1.2, evidence: "اعضای تیم" },
    { phrase: "هم تیمی", weight: 1.1, evidence: "هم تیمی" }, { phrase: "بار کاری", weight: 1.1, evidence: "بار کاری" },
    { phrase: "فشار کاری", weight: 1.1, evidence: "فشار کاری" },
    { phrase: "overloaded", weight: 1.1, evidence: "overloaded" }, { phrase: "free capacity", weight: 1.1, evidence: "free capacity" },
    { phrase: "available capacity", weight: 1.1, evidence: "available capacity" }, { phrase: "ظرفیت آزاد", weight: 1.1, evidence: "ظرفیت آزاد" },
    { phrase: "بیش از حد مشغول", weight: 1.1, evidence: "بیش از حد مشغول" },
  ],
  document: [
    { phrase: "document", weight: 1.2, evidence: "document" }, { phrase: "documents", weight: 1.2, evidence: "documents" },
    { phrase: "wiki", weight: 1, evidence: "wiki" }, { phrase: "notes", weight: 1, evidence: "notes" },
    { phrase: "سند", weight: 1.1, evidence: "سند" }, { phrase: "مستند", weight: 1.1, evidence: "مستند" },
    { phrase: "یادداشت", weight: 1, evidence: "یادداشت" },
  ],
  routine: [
    { phrase: "routine", weight: 1.2, evidence: "routine" }, { phrase: "habit", weight: 1.1, evidence: "habit" },
    { phrase: "روتین", weight: 1.2, evidence: "روتین" }, { phrase: "عادت", weight: 1.1, evidence: "عادت" },
    { phrase: "every day", weight: 1.0, evidence: "every day" }, { phrase: "every night", weight: 1.0, evidence: "every night" },
    { phrase: "daily", weight: 1.0, evidence: "daily" }, { phrase: "روزانه", weight: 1.0, evidence: "روزانه" },
    { phrase: "هر روز", weight: 1.0, evidence: "هر روز" }, { phrase: "هر شب", weight: 1.0, evidence: "هر شب" },
    { phrase: "تکرارشونده", weight: 1.0, evidence: "تکرارشونده" }, { phrase: "تکراری", weight: 0.9, evidence: "تکراری" },
    { phrase: "all this week", weight: 1.0, evidence: "all this week" }, { phrase: "this week every", weight: 1.0, evidence: "this week every" },
    { phrase: "کل این هفته", weight: 1.0, evidence: "کل این هفته" }, { phrase: "برای همه این هفته", weight: 1.0, evidence: "برای همه این هفته" },
    { phrase: "همه روزهای این هفته", weight: 1.0, evidence: "همه روزهای این هفته" },
  ],
  focus: [
    { phrase: "focus", weight: 1.1, evidence: "focus" }, { phrase: "deep work", weight: 1.2, evidence: "deep work" },
    { phrase: "تمرکز", weight: 1.1, evidence: "تمرکز" }, { phrase: "کار عمیق", weight: 1.1, evidence: "کار عمیق" },
  ],
};

const ACTION_SIGNALS: Record<Exclude<SemanticAction, "unknown">, readonly PhraseSignal[]> = {
  reschedule: [
    { phrase: "reschedule", weight: 1.5, evidence: "reschedule" }, { phrase: "replan", weight: 1.5, evidence: "replan" },
    { phrase: "catch up", weight: 1.2, evidence: "catch up" }, { phrase: "جبران عقب افتادگی", weight: 1.5, evidence: "جبران عقب افتادگی" },
    { phrase: "دوباره بچین", weight: 1.5, evidence: "دوباره بچین" }, { phrase: "بازبرنامه ریزی", weight: 1.5, evidence: "بازبرنامه ریزی" },
    { phrase: "دوباره برنامه ریزی", weight: 1.4, evidence: "دوباره برنامه ریزی" },
    { phrase: "بازچینی", weight: 1.4, evidence: "بازچینی" }, { phrase: "ری پلن", weight: 1.4, evidence: "ری پلن" },
    { phrase: "ریپلن", weight: 1.4, evidence: "ریپلن" },
    { phrase: "بزارش برای", weight: 1.8, evidence: "بزارش برای" },
    { phrase: "بذارش برای", weight: 1.8, evidence: "بذارش برای" },
    { phrase: "برای پس فردا بزارش", weight: 2, evidence: "برای پس فردا بزارش" },
    { phrase: "برای فردا بزارش", weight: 1.8, evidence: "برای فردا بزارش" },
    { phrase: "برای پس فردا بذارش", weight: 2, evidence: "برای پس فردا بذارش" },
    { phrase: "برای فردا بذارش", weight: 1.8, evidence: "برای فردا بذارش" },
    { phrase: "بگذارَش برای", weight: 1.8, evidence: "بگذارَش برای" },
    { phrase: "move it to", weight: 1.7, evidence: "move it to" },
  ],
  delete: [
    { phrase: "delete", weight: 1.5, evidence: "delete" }, { phrase: "remove", weight: 1.4, evidence: "remove" },
    { phrase: "حذف کن", weight: 1.5, evidence: "حذف کن" }, { phrase: "پاک کن", weight: 1.4, evidence: "پاک کن" },
    // Persian imperatives carry the object as an attached pronoun: «حذفش کن»
    // means "delete it" and must outrank the creation verb of the sentence that
    // introduced the entity, otherwise a delete turn is read as a create.
    { phrase: "حذفش کن", weight: 1.7, evidence: "حذفش کن" }, { phrase: "پاکش کن", weight: 1.6, evidence: "پاکش کن" },
    { phrase: "بندازش", weight: 1.5, evidence: "بندازش" }, { phrase: "حذفش کنید", weight: 1.7, evidence: "حذفش کنید" },
  ],
  complete: [
    { phrase: "complete", weight: 1.4, evidence: "complete" }, { phrase: "mark as done", weight: 1.5, evidence: "mark as done" },
    { phrase: "finish task", weight: 1.3, evidence: "finish task" }, { phrase: "تکمیل کن", weight: 1.5, evidence: "تکمیل کن" },
    { phrase: "کامل کن", weight: 1.4, evidence: "کامل کن" }, { phrase: "تموم کن", weight: 1.3, evidence: "تموم کن" },
  ],
  assign: [
    { phrase: "assign", weight: 1.5, evidence: "assign" }, { phrase: "assign to", weight: 1.6, evidence: "assign to" },
    { phrase: "واگذار کن", weight: 1.5, evidence: "واگذار کن" }, { phrase: "تخصیص بده", weight: 1.5, evidence: "تخصیص بده" },
    { phrase: "بده به", weight: 1.2, evidence: "بده به" }, { phrase: "مسئول کن", weight: 1.4, evidence: "مسئول کن" },
  ],
  update: [
    { phrase: "update", weight: 1.3, evidence: "update" }, { phrase: "edit", weight: 1.3, evidence: "edit" },
    { phrase: "change", weight: 1.1, evidence: "change" }, { phrase: "move", weight: 1.2, evidence: "move" },
    { phrase: "تغییر بده", weight: 1.4, evidence: "تغییر بده" }, { phrase: "ویرایش کن", weight: 1.4, evidence: "ویرایش کن" },
    { phrase: "منتقل کن", weight: 1.4, evidence: "منتقل کن" }, { phrase: "جابه جا کن", weight: 1.4, evidence: "جابه جا کن" },
    { phrase: "ببرش", weight: 1.5, evidence: "ببرش" }, { phrase: "بذارش", weight: 1.5, evidence: "بذارش" }, { phrase: "بزارش", weight: 1.5, evidence: "بزارش" },
  ],
  schedule: [
    { phrase: "schedule", weight: 1.2, evidence: "schedule" }, { phrase: "time block", weight: 1.3, evidence: "time block" },
    { phrase: "block", weight: 0.7, evidence: "block" }, { phrase: "put on my calendar", weight: 1.5, evidence: "put on my calendar" },
    { phrase: "توی تقویم", weight: 1.5, evidence: "توی تقویم" }, { phrase: "داخل تقویم", weight: 1.5, evidence: "داخل تقویم" },
    { phrase: "بذار", weight: 0.7, evidence: "بذار" }, { phrase: "بزار", weight: 0.7, evidence: "بزار" },
    { phrase: "بگذار", weight: 0.7, evidence: "بگذار" }, { phrase: "قرار بده", weight: 1.1, evidence: "قرار بده" },
    { phrase: "زمان بندی کن", weight: 1.3, evidence: "زمان بندی کن" },
  ],
  create: [
    { phrase: "create", weight: 1.4, evidence: "create" }, { phrase: "add", weight: 1.2, evidence: "add" },
    { phrase: "make", weight: 1.2, evidence: "make" }, { phrase: "build", weight: 1.3, evidence: "build" },
    { phrase: "prepare", weight: 1.2, evidence: "prepare" }, { phrase: "design", weight: 1.2, evidence: "design" },
    { phrase: "draft", weight: 1.2, evidence: "draft" }, { phrase: "set up", weight: 1.2, evidence: "set up" }, { phrase: "new", weight: 0.7, evidence: "new" },
    { phrase: "بساز", weight: 1.4, evidence: "بساز" }, { phrase: "درست کن", weight: 1.4, evidence: "درست کن" },
    { phrase: "ایجاد کن", weight: 1.4, evidence: "ایجاد کن" }, { phrase: "اضافه کن", weight: 1.2, evidence: "اضافه کن" },
    { phrase: "ثبت کن", weight: 1.2, evidence: "ثبت کن" },
    { phrase: "تسک بزار", weight: 1.6, evidence: "تسک بزار" }, { phrase: "تسک بذار", weight: 1.6, evidence: "تسک بذار" },
    { phrase: "وظیفه بزار", weight: 1.5, evidence: "وظیفه بزار" }, { phrase: "کار بزار", weight: 1.4, evidence: "کار بزار" },
  ],
  plan: [
    { phrase: "goal plan", weight: 1.2, evidence: "goal plan" }, { phrase: "okr plan", weight: 1.2, evidence: "OKR plan" },
    { phrase: "execution plan", weight: 1.2, evidence: "execution plan" }, { phrase: "plan my", weight: 1.2, evidence: "plan my" }, { phrase: "plan the", weight: 1.1, evidence: "plan the" },
    { phrase: "plan for", weight: 1.1, evidence: "plan for" }, { phrase: "plan a", weight: 1.1, evidence: "plan a" },
    { phrase: "roadmap", weight: 1.2, evidence: "roadmap" },
    { phrase: "برنامه ریزی", weight: 1.3, evidence: "برنامه ریزی" }, { phrase: "برنامه بچین", weight: 1.3, evidence: "برنامه بچین" },
    { phrase: "پلن", weight: 1.1, evidence: "پلن" }, { phrase: "برنامه اجرایی", weight: 1.3, evidence: "برنامه اجرایی" },
  ],
  analyze: [
    { phrase: "analyze", weight: 1.3, evidence: "analyze" }, { phrase: "analyse", weight: 1.3, evidence: "analyse" },
    { phrase: "assess", weight: 1.2, evidence: "assess" }, { phrase: "risk", weight: 1.1, evidence: "risk" },
    { phrase: "تحلیل کن", weight: 1.4, evidence: "تحلیل کن" }, { phrase: "ارزیابی کن", weight: 1.3, evidence: "ارزیابی کن" },
    { phrase: "بررسی کن", weight: 1.1, evidence: "بررسی کن" }, { phrase: "ریسک", weight: 1.1, evidence: "ریسک" },
    { phrase: "واقع بینانه", weight: 1.1, evidence: "واقع بینانه" }, { phrase: "realistic", weight: 1.1, evidence: "realistic" },
    { phrase: "feasible", weight: 1.1, evidence: "feasible" }, { phrase: "on track", weight: 1.1, evidence: "on track" },
    { phrase: "at risk", weight: 1.1, evidence: "at risk" }, { phrase: "شدنی", weight: 1, evidence: "شدنی" },
    { phrase: "در معرض خطر", weight: 1.1, evidence: "در معرض خطر" }, { phrase: "behind schedule", weight: 1.2, evidence: "behind schedule" },
    { phrase: "why is", weight: 0.8, evidence: "why is" }, { phrase: "چرا", weight: 0.8, evidence: "چرا" },
    { phrase: "پیشرفت", weight: 0.8, evidence: "پیشرفت" },
  ],
  inspect: [
    { phrase: "show", weight: 1, evidence: "show" }, { phrase: "list", weight: 1.1, evidence: "list" },
    { phrase: "find", weight: 1, evidence: "find" }, { phrase: "status", weight: 0.9, evidence: "status" },
    { phrase: "نمایش بده", weight: 1.1, evidence: "نمایش بده" }, { phrase: "نشون بده", weight: 1.1, evidence: "نشون بده" },
    { phrase: "لیست کن", weight: 1.1, evidence: "لیست کن" }, { phrase: "وضعیت", weight: 0.9, evidence: "وضعیت" },
    { phrase: "چند تا", weight: 0.9, evidence: "چند تا" }, { phrase: "how many", weight: 1.1, evidence: "how many" },
    { phrase: "what are my", weight: 1.1, evidence: "what are my" }, { phrase: "what is my", weight: 1, evidence: "what is my" },
    { phrase: "what do i have", weight: 1.1, evidence: "what do I have" }, { phrase: "what's left", weight: 1.1, evidence: "what's left" },
    { phrase: "چه کارهایی", weight: 1.1, evidence: "چه کارهایی" }, { phrase: "چی دارم", weight: 1, evidence: "چی دارم" },
    { phrase: "when will", weight: 1.1, evidence: "when will" },
    { phrase: "when is", weight: 1, evidence: "when is" }, { phrase: "چه زمانی", weight: 1.1, evidence: "چه زمانی" },
    { phrase: "کی", weight: 0.8, evidence: "کی" }, { phrase: "چقدر مونده", weight: 1, evidence: "چقدر مونده" },
  ],
  explain: [
    { phrase: "how do i", weight: 1.6, evidence: "how do I" }, { phrase: "what is", weight: 1.4, evidence: "what is" },
    { phrase: "explain", weight: 1.3, evidence: "explain" }, { phrase: "چطور", weight: 1.5, evidence: "چطور" },
    { phrase: "چگونه", weight: 1.5, evidence: "چگونه" }, { phrase: "چیست", weight: 1.4, evidence: "چیست" },
    { phrase: "توضیح بده", weight: 1.3, evidence: "توضیح بده" }, { phrase: "روش ساخت", weight: 1.3, evidence: "روش ساخت" },
  ],
};

const INSTRUCTIONAL = /^(?:how do i|how can i|how to|explain|what is (?:a|an)\s|what are (?:tasks?|goals?|projects?)\b|what is the meaning of|چطور|چگونه|چطوری|روش ساخت|روش ایجاد|فرق .* (?:چیست|چیه))/iu;
const PERSIAN_WORK_HOW_TO = /(?:تسک|وظیفه|کار)[^.!؟?]{0,40}(?:چطور|چگونه|چطوری|چجوری|چه\s+طور)/iu;
const TEMPORAL = /(?:\b(?:today|tomorrow|tonight|next week|next month|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b|\b20\d{2}-\d{2}-\d{2}\b|\b\d{1,2}(?::\d{2})?\s*(?:am|pm)?\b|امروز|فردا|پس فردا|هفته بعد|ماه بعد|شنبه|یکشنبه|دوشنبه|سه شنبه|چهارشنبه|پنجشنبه|جمعه|ساعت\s*\d)/iu;
const HAS_EXPLICIT_TASK_TITLE = /(?:task\s+(?:called|named|to|for)|task\s*[:：-]|(?:تسک|وظیفه|کار)\s*[:：-]|(?:برای|با عنوان|به نام|به اسم|اسمش)\s*[\p{L}\p{N}]{2,})/iu;

function actionRoute(action: SemanticAction, domains: SemanticDomain[]): SemanticRoute {
  if (action === "explain" || action === "unknown") return "general_assistance";
  if (["create", "update", "delete", "complete", "assign", "schedule", "reschedule"].includes(action)) return "workspace_change";
  if (action === "plan" && (domains.includes("goal") || domains.includes("task") || domains.includes("calendar") || domains.includes("project"))) return "planning";
  if (["inspect", "analyze"].includes(action) && domains.length > 0) return "workspace_insight";
  return "general_assistance";
}

export function classifySemanticIntent(input: string): SemanticIntentFrame {
  const utterance = analyzeUserUtterance(input);
  const instructionalUtterance = isInstructionalQuestion(normalizeDialogueText(input));
  if (["advice", "hypothetical", "metalinguistic", "negated"].includes(utterance.mode)
    && !(utterance.mode === "advice" && instructionalUtterance)) {
    return {
      version: 1, route: "general_assistance", domain: "general", domains: [], action: "unknown", actions: [],
      operation: "unknown", confidence: 0.25, explicitMutation: false, instructional: false,
      hasTemporalReference: false, requiresClarification: false, evidence: [`speech-act:${utterance.mode}`],
    };
  }
  const semanticInput = utterance.mode === "command" || utterance.mode === "read" ? utterance.actionableText : input;
  const text = normalizeDialogueText(semanticInput);
  const domainMatches = (Object.entries(DOMAIN_SIGNALS) as [Exclude<SemanticDomain, "mixed" | "general">, readonly PhraseSignal[]][])
    .map(([domain, signals]) => ({ domain, matches: matches(text, signals) }))
    .filter((entry) => entry.matches.length > 0)
    .map((entry) => ({ domain: entry.domain, score: entry.matches.reduce((sum, item) => sum + item.weight, 0), evidence: entry.matches.map((item) => item.evidence) }))
    .sort((a, b) => b.score - a.score);

  const domains = domainMatches.filter((entry) => entry.score >= 0.9).map((entry) => entry.domain);
  const personalScheduleRead = isPersonalScheduleRead(input);
  if (personalScheduleRead && !domains.includes("calendar")) domains.push("calendar");
  const actionMatches = (Object.entries(ACTION_SIGNALS) as [Exclude<SemanticAction, "unknown">, readonly PhraseSignal[]][])
    .map(([action, signals]) => ({ action, matches: matches(text, signals) }))
    .filter((entry) => entry.matches.length > 0)
    .map((entry) => ({ action: entry.action, score: entry.matches.reduce((sum, item) => sum + item.weight, 0), evidence: entry.matches.map((item) => item.evidence) }))
    .sort((a, b) => b.score - a.score);

  const instructional = INSTRUCTIONAL.test(text) || PERSIAN_WORK_HOW_TO.test(text);
  const hasTaskDomain = domains.includes("task");
  const hasGoalCreate = domains.includes("goal") && !hasTaskDomain && actionMatches.some((entry) => entry.action === "create");
  const hasGoalPlanSignal = domains.includes("goal") && (hasGoalCreate || (actionMatches.some((entry) => entry.action === "plan") && !actionMatches.some((entry) => ["inspect", "analyze", "explain"].includes(entry.action))));
  const explicitMutationVerb = /(?:\b(?:create|add|make|build|prepare|design|draft|set up|delete|remove|update|edit|change|move|assign|complete|finish|reschedule|replan|book|put|place|block)\b|بساز(?:ی|ید)?|درست کن(?:ی|ید)?|ایجاد کن(?:ی|ید)?|اضافه کن(?:ی|ید)?|ثبت کن(?:ی|ید)?|حذف کن|پاک کن|تغییر بده|ویرایش کن|واگذار کن|تکمیل کن|بذار(?:ی|ید|ش|شون|م)?|بزار(?:ی|ید|ش|شون|م)?|بگذار(?:ی|ید|ش|شون|م)?|قرار بده(?:ی|ید)?)/iu.test(text);
  const explicitCalendarScheduleVerb = hasExplicitCalendarCommitDirective(input);
  const hasReadAction = actionMatches.some((entry) => ["inspect", "analyze", "explain"].includes(entry.action));
  const explicitSchedulePlanningDirective = isExplicitSchedulePlanDirective(input);
  const explicitScheduleRescheduleDirective = isExplicitRescheduleDirective(input);
  const hasTemporalReference = TEMPORAL.test(text);
  const workloadSchedulePlanning = explicitSchedulePlanningDirective && domains.includes("task")
    && actionMatches.some((entry) => entry.action === "schedule") && !explicitCalendarScheduleVerb;
  // In Persian, «یه تسک برای مطالعه ریاضی بزار» is a task creation even though
  // the verb «بزار» is also part of the calendar vocabulary and the noun and
  // verb are not adjacent. Detecting that shape must also *produce* the write
  // signal, not only suppress the calendar one; otherwise the frame reports
  // "operation: unknown" for an unambiguous create command and every write
  // stays unauthorized.
  // Only a creation: «تسک خواب را از تقویم حذف کن و برای پس فردا بزارش» is a
  // move, and «بزارش برای پس فردا» alone is a reschedule. Those carry their own
  // action signals and must keep them.
  const colloquialTaskCreation = /(?:تسک|وظیفه|کار(?:ها|های)?)(?!\s*(?:رو|را))[^.!؟?]{0,80}(?:بذار(?:ی|ید|ش|شون|م)?|بزار(?:ی|ید|ش|شون|م)?|بگذار(?:ی|ید|ش|شون|م)?)/iu.test(text)
    && !hasGoalPlanSignal
    && !actionMatches.some((entry) => ["delete", "update", "reschedule", "complete", "assign"].includes(entry.action));
  const actionMatchesShape = (
    /(?:\b(?:put|place|book|add|move|schedule)\b)/iu.test(text)
    && domains.includes("calendar")
    && hasTemporalReference
    && !actionMatches.some((entry) => entry.action !== "inspect" && entry.action !== "explain")
  );
  const action = instructional ? "explain"
    : personalScheduleRead ? (/(?:how\s+was|چطور\s+بود|چطور\s+شد)/iu.test(text) ? "analyze" : "inspect")
      : hasGoalPlanSignal ? "plan"
      : colloquialTaskCreation ? "create"
      : workloadSchedulePlanning ? "schedule"
      : explicitScheduleRescheduleDirective ? "reschedule"
        : explicitSchedulePlanningDirective ? "plan"
          : hasReadAction && !explicitMutationVerb && !explicitCalendarScheduleVerb
            ? (actionMatches.find((entry) => ["analyze", "inspect", "explain"].includes(entry.action))?.action ?? "inspect")
            : actionMatches[0]?.action ?? (actionMatchesShape ? "schedule" : "unknown");
  if (action === "plan" && explicitSchedulePlanningDirective && !domains.includes("goal") && !domains.some((item) => ["task", "calendar"].includes(item))) {
    domains.push("calendar");
  }
  if (action === "reschedule" && explicitScheduleRescheduleDirective && !domains.includes("task")) domains.push("task");
  const primaryDomain = domainMatches[0]?.domain ?? domains[0];
  const hasMultipleDomains = domains.length > 1 && (domainMatches[1]?.score ?? 0) >= Math.max(0.9, (domainMatches[0]?.score ?? 0) * 0.55);
  const domain: SemanticDomain = !primaryDomain ? "general" : hasMultipleDomains ? "mixed" : primaryDomain;
  if (colloquialTaskCreation && !domains.includes("task")) domains.push("task");
  // A bare create verb with a time reference and no domain noun still creates a
  // task: «فردا فیزیک ۴ از ساعت شش تا هشت عصر بساز» names its object only in the
  // title slot, which the deterministic frame does not see.
  if (action === "create" && domains.length === 0 && hasTemporalReference) domains.push("task");
  const ignoreScheduleNoun = ["inspect", "analyze", "explain"].includes(action) && !explicitMutationVerb && !explicitCalendarScheduleVerb;
  // In Persian, «تسک بزار برای مطالعه» means create a task. The verb «بزار»
  // also appears in the generic schedule vocabulary, but must not turn this
  // single-domain task creation into a false mixed task+calendar operation.
  const calendarReschedule = domains.includes("calendar") && actionMatches.some((entry) => entry.action === "reschedule");
  const colloquialCreateWrite = colloquialTaskCreation
    ? [{ action: "create" as const, score: 1.6, evidence: ["colloquial-task-create"] }]
    : [];
  // «Put study on my calendar tomorrow from 9 to 10» carries its action in its
  // object, not in a matched phrase; the shape still counts as a write.
  const calendarShapeWrite = action === "schedule" && !actionMatches.some((entry) => entry.action === "schedule")
    ? [{ action: "schedule" as const, score: 1.2, evidence: ["calendar-shape-write"] }]
    : [];
  const writeActions = hasGoalPlanSignal ? [] : [...colloquialCreateWrite, ...calendarShapeWrite, ...actionMatches.filter((entry) =>
    ["create", "update", "delete", "complete", "assign", "schedule", "reschedule"].includes(entry.action)
    && !(entry.action === "schedule" && (ignoreScheduleNoun || colloquialTaskCreation || calendarReschedule))
    && !(calendarReschedule && ["delete", "update"].includes(entry.action))
    && !(colloquialTaskCreation && entry.action === "create"))];
  const operation: SemanticOperation = instructional || personalScheduleRead ? "read" : workloadSchedulePlanning || explicitScheduleRescheduleDirective ? "write" : hasGoalPlanSignal || (action === "plan" && explicitSchedulePlanningDirective) ? "planning" : writeActions.length > 0 && (hasReadAction || writeActions.length > 1) ? "mixed" : writeActions.length > 0 ? "write" : action === "plan" ? "planning" : ["inspect", "analyze", "explain"].includes(action) ? "read" : "unknown";

  let route = actionRoute(action, domains);
  if (instructional) route = "general_assistance";
  if (personalScheduleRead) route = "workspace_insight";
  // Scheduling an actual personal block is a write, but planning a week is a planning proposal.
  if (action === "plan" && domains.includes("calendar")) route = "planning";

  const domainScore = domainMatches[0]?.score ?? 0;
  const actionScore = actionMatches[0]?.score ?? 0;
  const confidence = instructional
    ? 0.96
    : Math.max(0.25, Math.min(0.98, 0.42 + Math.min(domainScore, 2.4) * 0.13 + Math.min(actionScore, 2.4) * 0.13 + (domains.length > 0 && actionMatches.length > 0 ? 0.12 : 0)));
  const evidence = [...new Set([...(domainMatches.flatMap((entry) => entry.evidence)), ...(actionMatches.flatMap((entry) => entry.evidence)), ...(hasTemporalReference ? ["temporal-reference"] : [])])].slice(0, 10);
  const requiresClarification = (operation === "write" || operation === "mixed") && domains.includes("task") && writeActions.some((entry) => entry.action === "create") && !HAS_EXPLICIT_TASK_TITLE.test(text);

  return {
    version: 1,
    route,
    domain,
    domains,
    action,
    actions: actionMatches.map((entry) => entry.action),
    operation,
    confidence: Number(confidence.toFixed(2)),
    explicitMutation: operation === "write" || (operation === "mixed" && writeActions.length > 0),
    instructional,
    hasTemporalReference,
    requiresClarification,
    evidence,
  };
}
