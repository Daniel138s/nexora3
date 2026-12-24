import { normalizeDialogueText } from "./dialogue-intelligence.js";

export type UserUtteranceMode = "command" | "read" | "advice" | "hypothetical" | "metalinguistic" | "negated" | "none";
export type UserWriteEffect = "all.write" | "all.draft" | "task.create" | "calendar.write" | "schedule.plan" | "schedule.replan";

export type UserUtteranceAnalysis = {
  mode: UserUtteranceMode;
  /** Text outside quotations and non-directive clauses; original input is never mutated. */
  actionableText: string;
  asksPersonalData: boolean;
  forbiddenEffects: UserWriteEffect[];
};

const META_LANGUAGE = /(?:\btranslate\b|\btranslation\b|\bdefine\b|\bmeaning\b|\bwhat\s+does\b.{0,50}\bmean\b|\bhow\s+do\s+you\s+say\b|\bexplain\s+(?:(?:the|this)\s+)?(?:phrase|sentence|expression|word)\b|ترجمه|معنی|مفهوم|یعنی\s*چی|یعنی\s*چه|عبارت.{0,40}توضیح|به\s+فارسی\s+چی\s+می.?شه)/iu;
const HYPOTHETICAL = /(?:\bwhat\s+if\b|\bsuppose\b|\bimagine\s+if\b|\bif\s+i\s+(?:were\s+to\s+)?(?:plan|schedule|replan|reschedule|create|change|apply)\b|\bwhat\s+would\s+happen\s+if\b|اگه|اگر|فرض\s+کن(?:یم)?|تصور\s+کن(?:یم)?)/iu;
const ADVICE = /(?:\bshould\s+i\b|\bshould\s+we\b|\bdo\s+you\s+think\s+i\s+should\b|\bwould\s+it\s+be\s+(?:wise|better|a\s+good\s+idea)\b|\bwould\s+you\s+recommend\b|\bwhat\s+do\s+you\s+recommend\s+i\b|به\s+نظرت|به\s+نظر\s+شما|فکر\s+می.?کنی.{0,35}(?:باید|بهتره|خوبه)|آیا.{0,45}(?:بهتره|خوبه|باید|پیشنهاد\s+می.?کنی))/iu;
const PERSONAL_WORK_ADVICE = /(?:\bfocus\b|\bwhat\s+to\s+work\s+on\b|\bwhat\s+should\s+i\s+do\b|\bwhere\s+should\s+i\s+start\b|\bwhat\s+should\s+i\s+tackle\b|\bwhat\s+should\s+i\s+knock\s+out\b|\bwhat\s+should\s+i\s+work\s+on\b|\bwhat\s+comes\s+first\b|\bwhich\s+(?:task|item)\b|\btop\s+priority\b|\bbest\s+next\s+step\b|\bwith\s+everything\s+on\s+my\s+plate\b|\bwhat\s+do\s+you\s+recommend\s+i\s+do\b|\bbased\s+on\s+my\s+(?:tasks?|work)\b|(?:today|امروز).{0,40}(?:focus|work\s+on|روی\s+چی\s+کار|چه\s+کاری)|(?:کارام|کارهای\s+من).{0,35}(?:پیشنهاد|اول|اولویت)|(?:کدوم|چه).{0,25}(?:کار|تسک).{0,25}(?:اول|مهم)|اول.{0,20}(?:کدوم|چه).{0,15}(?:کار|تسک)|(?:از\s+کجا\s+شروع|با\s+این\s+همه\s+کار|اولویت.{0,20}امروز|چی\s+از\s+همه\s+مهم\s+تر|کار\s+بعدی))/iu;
const READ_ACTION = /(?:\b(?:show|list|check|look\s+at|review|inspect|tell\s+me|what(?:'s|\s+is)\s+on|what\s+do\s+i\s+have|when\s+am\s+i\s+free)\b|نشون\s+بده|نشان\s+بده|نمایش\s+بده|لیست\s+کن|بررسی\s+کن|چک\s+کن|نگاه\s+کن|بگو|چطور\s+بود|چطور\s+شد|چه\s+خبر)/iu;
const TASK_REFERENCE = /(?:\b(?:tasks?|todos?|workload|work\s+items?)\b|تسک|وظیفه|کار(?:ها|های|ام|ای)?)/iu;
const SCHEDULE_REFERENCE = /(?:\b(?:schedule|calendar|agenda|day|week|time.?block)\b|برنامه|تقویم|زمان.?بندی|زمان\s*(?:مطالعه|کار)|وقت\s*(?:مطالعه|کار))/iu;
const TEMPORAL_REFERENCE = /(?:\b(?:today|tomorrow|tonight|yesterday|next\s+week|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b|امروز|فردا|دیروز|روز\s+قبل|پس\s*فردا|هفته\s+بعد)/iu;
const SCHEDULE_VERB = /(?:\b(?:plan|organize|arrange|schedule|replan|reschedule|reorganize|rearrange|adjust|optimi[sz]e)\b|بچین(?:ی|ید|م)?|زمان.?بندی\s+کن(?:ی|ید)?|برنامه.?ریزی\s+کن(?:ی|ید)?|تنظیم\s+کن(?:ی|ید)?|بازچینی\s+کن(?:ی|ید)?)/iu;
// One imperative-mutation vocabulary, shared by the speech-act parser and
// the mutation detector. Two lists drifted apart and made «تکمیل کن» read as
// a plain read request.
const PERSIAN_DIRECTIVE_MUTATION = /(?:بساز(?:ی|ید|م)?|ایجاد(?:ش|شون|مون|ت|تون)?\s*کن(?:ی|ید)?|اضافه(?:ش|شون|مون|ت|تون)?\s*کن(?:ی|ید)?|ثبت(?:ش|شون|مون|ت|تون)?\s*کن(?:ی|ید)?|تغییر(?:ش|شون|مون|ت|تون)?\s*بده|ویرایش\s*کن(?:ی|ید)?|جابه.?جا(?:ش|شون|مون|ت|تون)?\s*کن|حذف(?:ش|شون|مون|ت|تون)?\s*کن|پاک(?:ش|شون|مون|ت|تون)?\s*کن|کامل(?:ش|شون|مون|ت|تون)?\s*کن|تکمیل(?:ش|شون|مون|ت|تون)?\s*کن|تموم(?:ش|شون|مون|ت|تون)?\s*کن|عوض(?:ش|شون|مون|ت|تون)?\s*کن|انتقال(?:ش|شون|مون|ت|تون)?\s*بده|انجام\s*بده|ببر(?:ش|شون|مون|ت|تون)?|بفرست(?:ش|شون|مون|ت|تون)?|ذخیره\s*کن(?:ی|ید)?|بچین(?:ی|ید|م)?|بذار(?:ی|ید|ش|شون|م)?|بزار(?:ی|ید|ش|شون|م)?|بگذار(?:ی|ید|ش|شون|م)?|قرار\s*بده(?:ی|ید)?|زمان.?بندی\s*کن(?:ی|ید)?|برنامه.?ریزی\s*کن(?:ی|ید)?|تنظیم\s*کن(?:ی|ید)?)/iu;
const MUTATION_VERB = new RegExp(`(?:\\b(?:create|add|make|build|update|edit|change|move|delete|remove|save|persist|commit|apply|book|put|place|plan|schedule|replan|reschedule|organize|arrange|mark|complete|finish|assign)\\b|${PERSIAN_DIRECTIVE_MUTATION.source})`, "iu");
const PERSIAN_FIRST_PERSON_ACTION = /(?:بچینم|زمان.?بندی\s+کنم|برنامه.?ریزی\s+کنم|تنظیم\s+کنم|بسازم|ایجاد\s+کنم|اضافه\s+کنم|ثبت\s+کنم|تغییر\s+بدم|جابه.?جا\s+کنم|حذف\s+کنم)/iu;
const PERSIAN_NEGATED_DESIRE = /(?:(?:نمی\s*(?:خوام|خواهم)|نمی\s*خواهم|لازم\s+نیست|نیازی\s+نیست|ضرورتی\s+نداره|ضرورتی\s+ندارد|قرار\s+نیست|نباید|نبایستی).{0,90}(?:بچین(?:ی|ید|م)?|زمان.?بندی\s+کن(?:ی|ید|م)?|برنامه.?ریزی\s+کن(?:ی|ید|م)?|تنظیم\s+کن(?:ی|ید|م)?|بساز(?:ی|ید|م)?|ایجاد\s+کن(?:ی|ید|م)?|اضافه\s+کن(?:ی|ید|م)?|ثبت\s+کن(?:ی|ید|م)?|تغییر\s+بده|جابه.?جا\s+کن)|(?:نچین(?:ی|ید|م)?|زمان.?بندی\s+نکن(?:ی|ید|م)?|برنامه.?ریزی\s+نکن(?:ی|ید|م)?|تنظیم\s+نکن(?:ی|ید|م)?|نساز(?:ی|ید|م)?|ایجاد\s+نکن(?:ی|ید|م)?|ثبت\s+نکن(?:ی|ید|م)?))/iu;
const SELF_DIRECTED_ACTION = /(?:\b(?:i|we)\s+(?:want|need|intend|prefer)\b.{0,90}\b(?:myself|ourselves|on\s+my\s+own|on\s+our\s+own)\b|(?:می\s*(?:خوام|خواهم)|باید|لازمه|چطور|چگونه|چطوری).{0,90}(?:خودم.{0,45})?(?:بچینم|زمان.?بندی\s+کنم|برنامه.?ریزی\s+کنم|تنظیم\s+کنم|بسازم|ایجاد\s+کنم|اضافه\s+کنم|ثبت\s+کنم|تغییر\s+بدم|جابه.?جا\s+کنم))/iu;
const TASK_CREATION_FRAME = /(?:\b(?:create|add|make)\b.{0,35}\b(?:a\s+)?tasks?\b|(?:تسک|وظیفه|کار).{0,25}(?:بساز|ایجاد\s+کن|درست\s+کن))/iu;
const DIRECTIVE_FRAME = /^(?:please\b|kindly\b|help\s+me\b|can\s+you\b|could\s+you\b|would\s+you\b|will\s+you\b|i\s+want\s+you\s+to\b|i\s+need\s+you\s+to\b|میشه\b|می.?شه\b|لطفا\b|لطفاً\b|خواهشا\b|خواهشاً\b)/iu;
const PLAN_REQUEST = /(?:\b(?:i\s+want|i\s+need|give\s+me|make\s+me)\b.{0,24}\b(?:a\s+|my\s+|our\s+)?(?:plan|schedule)\b|برنامه.{0,18}(?:می.?خواهم|می.?خوام))/iu;
const NEGATED_ACTION = /(?:\b(?:do\s+not|don['’]t|never|won['’]t|wouldn['’]t)\b.{0,70}\b(?:want\s+you\s+to\s+)?(?:plan|schedule|replan|reschedule|organize|create|save|persist|apply|commit|change|move|book|put|place)\b|\b(?:i\s+do\s+not|i\s+don['’]t)\s+want\s+you\s+to\b.{0,45}\b(?:plan|schedule|replan|reschedule)\b|(?:نچین(?:ی|ید|م)?|زمان.?بندی\s+نکن(?:ی|ید)?|برنامه.?ریزی\s+نکن(?:ی|ید)?|ذخیره\s+نکن(?:ی|ید)?|ثبت\s+نکن(?:ی|ید)?|اعمال\s+نکن(?:ی|ید)?|تغییر\s+نده|(?:حذف|پاک|عوض|تموم|کامل|انتقال|ببر|بنداز|بفرست|جابه.?جا|تغییر)(?:ش|شون|مون|ت|تون|م)?\s*(?:نکن|نده|نکنید|ندهید|نکنم)|ایجاد\s+نکن(?:ی|ید)?|نساز(?:ی|ید)?))/iu;
const NEGATED_TASK_CREATE = /(?:\b(?:do\s+not|don['’]t|never)\b.{0,40}\b(?:create|add|make)\s+(?:a\s+)?tasks?\b|تسک\s+نساز|تسک\s+ایجاد\s+نکن|کار\s+نساز)/iu;
const NEGATED_DRAFT = /(?:\b(?:do\s+not|don['’]t|never)\b.{0,45}\b(?:save|persist|apply|commit|create|change|update|delete|schedule|replan)\b|\bwithout\s+(?:saving|persisting|applying|committing)\b|(?:ذخیره|ثبت|اعمال|تغییر|برنامه.?ریزی).{0,18}(?:نکن|نده|نکنید|ندهید))/iu;
const EXACT_TIME = /(?:\b(?:at|from)\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?\b|ساعت\s*\d{1,2}(?::\d{2})?|\d{1,2}\s*(?:تا|الی)\s*\d{1,2})/iu;

/** Replaces only paired quoted spans; apostrophes inside contractions are not quote delimiters. */
function maskQuotedSpans(value: string): string {
  const chars = [...value];
  const pairs = new Map<string, string>([["\"", "\""], ["“", "”"], ["«", "»"], ["‘", "’"]]);
  let index = 0;
  while (index < chars.length) {
    const char = chars[index]!;
    const close = pairs.get(char) ?? (char === "'" && !/[\p{L}\p{N}]/u.test(chars[index - 1] ?? "") ? "'" : undefined);
    if (!close) { index++; continue; }
    let end = index + 1;
    while (end < chars.length && chars[end] !== close) end++;
    if (end === chars.length) { index++; continue; }
    for (let cursor = index + 1; cursor < end; cursor++) if (chars[cursor] !== "\n") chars[cursor] = " ";
    index = end + 1;
  }
  return chars.join("");
}

function splitClauses(value: string): string[] {
  // «1.5 روز» or «10,5» are numbers, not sentence breaks: protect a separator that
  // sits between two digits before the punctuation split below.
  const guarded = value.replace(/(\d)([.,])(?=\d)/gu, (_match, digit: string, separator: string) =>
    `${digit}${separator === "." ? "\u0000" : "\u0001"}`);
  return guarded.split(/(?:[.!?؟؛;،,]+|(?<![\p{L}\p{N}])(?:but|however|instead|and\s+then)(?![\p{L}\p{N}])|(?:^|\s)(?:ولی|اما|بلکه|در\s+عوض|بعدش|فقط)(?=\s|$))/iu).map((part) => part.replace(/\u0000/gu, ".").replace(/\u0001/gu, ",").trim()).filter(Boolean);
}

function writeEffectForClause(clause: string): UserWriteEffect[] {
  if (NEGATED_DRAFT.test(clause) && /(?:\b(?:draft|save|persist|apply|commit)\b|ذخیره|ثبت|اعمال)/iu.test(clause)) return ["all.draft"];
  if (PERSIAN_NEGATED_DESIRE.test(clause)) {
    if (TASK_CREATION_FRAME.test(clause)) return ["task.create"];
    if (/(?:\b(?:replan|reschedule)\b|دوباره|مجدد|بازچینی)/iu.test(clause)) return ["schedule.replan"];
    if (SCHEDULE_VERB.test(clause)) return ["schedule.plan"];
    if (TASK_REFERENCE.test(clause)) return ["task.create"];
    return ["calendar.write"];
  }
  const effects: UserWriteEffect[] = [];
  if (NEGATED_TASK_CREATE.test(clause)) effects.push("task.create");
  if (NEGATED_ACTION.test(clause) && !effects.length) {
    if (/(?:\b(?:replan|reschedule)\b|دوباره|مجدد|بازچینی)/iu.test(clause)) effects.push("schedule.replan");
    else if (SCHEDULE_VERB.test(clause)) effects.push("schedule.plan");
    else if (TASK_REFERENCE.test(clause)) effects.push("task.create");
    else effects.push("calendar.write");
  }
  return effects;
}

function hasDirectedMutation(clause: string): boolean {
  if (!MUTATION_VERB.test(clause) && !PLAN_REQUEST.test(clause) && !/\bhelp\s+me\b.{0,45}\b(?:catch\s+up|recover)\b/iu.test(clause)) return false;
  return DIRECTIVE_FRAME.test(clause)
    || /^(?:create|add|make|build|update|edit|change|move|delete|remove|save|persist|commit|apply|book|put|place|plan|schedule|replan|reschedule|organize|arrange|mark|complete|finish|assign)\b/iu.test(clause)
    // An imperative may carry its object as an attached pronoun («حذفش کن»,
    // «تغییرش بده», «ببرش»); that is still a directed mutation.
    || PERSIAN_DIRECTIVE_MUTATION.test(clause)
    || /\bhelp\s+me\b.{0,45}\b(?:catch\s+up|recover)\b/iu.test(clause);
}

function hasExplicitPersonalRead(clause: string): boolean {
  return READ_ACTION.test(clause) && (/(?:\bmy\b|\bi\s+have\b|\bfor\s+me\b|من|امروز|فردا|دیروز|برنامه|تقویم|وقت|کارام|کارهای)/iu.test(clause));
}

/**
 * One classification pass per clause, shared by the effect analysis and by the
 * schedule-start scope resolver so the two can never disagree about which
 * clause carries the positive directive.
 */
type ClauseClassification = {
  role: UtteranceClauseRole;
  forbiddenEffects: UserWriteEffect[];
  actionable: boolean;
  asksPersonalData: boolean;
};

function classifyClause(clause: string): ClauseClassification {
  const plain: ClauseClassification = { role: "other", forbiddenEffects: [], actionable: false, asksPersonalData: false };
  if (META_LANGUAGE.test(clause)) return { ...plain, role: "metalinguistic" };
  if (HYPOTHETICAL.test(clause)) return { ...plain, role: "hypothetical" };
  if (ADVICE.test(clause)) {
    return { ...plain, role: "advice", asksPersonalData: hasExplicitPersonalRead(clause) || PERSONAL_WORK_ADVICE.test(clause) };
  }
  if (SELF_DIRECTED_ACTION.test(clause)) return { ...plain, role: "advice" };
  const denied = writeEffectForClause(clause);
  if (denied.length > 0) return { ...plain, role: "negated", forbiddenEffects: denied };
  if (PERSIAN_FIRST_PERSON_ACTION.test(clause)) return { ...plain, role: "advice" };
  if (hasDirectedMutation(clause)) return { ...plain, role: "directive", actionable: true };
  if (hasExplicitPersonalRead(clause)) return { ...plain, role: "read", actionable: true, asksPersonalData: true };
  return plain;
}

export function analyzeUserUtterance(input: string): UserUtteranceAnalysis {
  const normalized = normalizeDialogueText(input);
  const visibleText = maskQuotedSpans(normalized);
  const clauses = splitClauses(visibleText);
  const forbiddenEffects = new Set<UserWriteEffect>();
  const actionable: string[] = [];
  let sawMeta = false;
  let sawHypothetical = false;
  let sawAdvice = false;
  let sawNegation = false;
  let sawRead = false;
  let asksPersonalData = false;

  for (const clause of clauses) {
    if (!clause) continue;
    const classification = classifyClause(clause);
    switch (classification.role) {
      case "metalinguistic": sawMeta = true; continue;
      case "hypothetical": sawHypothetical = true; continue;
      case "advice":
        sawAdvice = true;
        asksPersonalData ||= classification.asksPersonalData;
        continue;
      case "negated":
        sawNegation = true;
        classification.forbiddenEffects.forEach((effect) => forbiddenEffects.add(effect));
        continue;
      case "read":
        sawRead = true;
        asksPersonalData = true;
        actionable.push(clause);
        continue;
      case "directive":
        actionable.push(clause);
        continue;
      default:
        continue;
    }
  }

  const independentlyAuthorizedEffects = new Set<UserWriteEffect>();
  for (const clause of actionable) {
    if (/(?:\b(?:replan|reschedule|reorganize|rearrange|reset)\b|دوباره|مجدد|بازچینی)/iu.test(clause)) {
      independentlyAuthorizedEffects.add("schedule.replan");
    } else if (TASK_CREATION_FRAME.test(clause)) {
      independentlyAuthorizedEffects.add("task.create");
    } else if (SCHEDULE_VERB.test(clause) && (SCHEDULE_REFERENCE.test(clause) || TEMPORAL_REFERENCE.test(clause))) {
      independentlyAuthorizedEffects.add("schedule.plan");
    } else if (/(?:\b(?:calendar|meeting|event|appointment)\b|تقویم|جلسه|رویداد|قرار)/iu.test(clause)
      && MUTATION_VERB.test(clause)) {
      independentlyAuthorizedEffects.add("calendar.write");
    }
  }
  for (const effect of independentlyAuthorizedEffects) forbiddenEffects.delete(effect);

  const mode: UserUtteranceMode = actionable.some(hasDirectedMutation) ? "command"
    : sawRead ? "read"
      : sawAdvice ? "advice"
        : sawHypothetical ? "hypothetical"
          : sawMeta ? "metalinguistic"
            : sawNegation ? "negated"
              : "none";
  return { mode, actionableText: actionable.join("; "), asksPersonalData, forbiddenEffects: [...forbiddenEffects] };
}

export type UtteranceClauseRole = "directive" | "read" | "negated" | "advice" | "hypothetical" | "metalinguistic" | "other";
export type UtteranceClause = { text: string; role: UtteranceClauseRole };

/**
 * Clause-level view of an utterance. `directive` and `other` clauses are the
 * only ones a server may read a scheduling scope from: negated, advisory,
 * hypothetical and quoted/metalinguistic spans never authorize an effect.
 */
export function classifyUtteranceClauses(input: string): UtteranceClause[] {
  const normalized = normalizeDialogueText(input);
  const visibleText = maskQuotedSpans(normalized);
  return splitClauses(visibleText)
    .filter(Boolean)
    .map((clause) => ({ text: clause, role: classifyClause(clause).role }));
}

export function isUserEffectForbidden(input: string, effect: UserWriteEffect): boolean {
  const analysis = analyzeUserUtterance(input);
  return analysis.forbiddenEffects.includes("all.write")
    || analysis.forbiddenEffects.includes("all.draft") && effect.startsWith("schedule.")
    || analysis.forbiddenEffects.includes(effect);
}

export function mayDispatchMutationForUtterance(input: string): boolean {
  const analysis = analyzeUserUtterance(input);
  return analysis.mode === "command" && !analysis.forbiddenEffects.includes("all.write")
    && !analysis.forbiddenEffects.includes("all.draft");
}

export function isReadOnlyUtterance(input: string): boolean {
  return analyzeUserUtterance(input).mode === "read";
}

export function isPersonalScheduleRead(input: string): boolean {
  const analysis = analyzeUserUtterance(input);
  const text = normalizeDialogueText(analysis.actionableText);
  const availability = /(?:\b(?:free|available|availability)\b|وقت\s+دارم|وقت\s+آزاد)/iu.test(text);
  const personalScope = /(?:\bmy\b|\bfor me\b|\bdo i have\b|\bi have\b|\bwhen am i\b|\bmy own\b|من|برنام(?:ه)?(?:‌|\s)?(?:م|ام|مو)|تقویم(?:‌|\s)?(?:م|ام|من)|(?:امروز|فردا|دیروز)(?:م|مو))/iu.test(text);
  const implicitPersianAgenda = /برنامه(?!\s*(?:جلسات|رویدادها|کلاس(?:ها|‌ها)?))/u.test(text);
  return analysis.mode === "read" && (SCHEDULE_REFERENCE.test(text) || availability) && (TEMPORAL_REFERENCE.test(text) || availability) && (personalScope || implicitPersianAgenda || availability);
}

export function isPersonalDataRequest(input: string): boolean {
  return analyzeUserUtterance(input).asksPersonalData;
}

export function hasExplicitCalendarCommitDirective(input: string): boolean {
  const analysis = analyzeUserUtterance(input);
  if (analysis.mode !== "command" || isUserEffectForbidden(input, "calendar.write")) return false;
  const text = normalizeDialogueText(analysis.actionableText);
  const hasEntity = /(?:\b(?:calendar|schedule|agenda|meeting|event|appointment|study|workout|exercise|focus|break|task|tasks)\b|جلسه|رویداد|قرار|مطالعه|ورزش|تمرکز|استراحت|تسک|وظیفه|کار|تقویم|برن{1,2}ام(?:ه)?[\u200c]?(?:م|مو|ام|امو)?)/iu.test(text);
  const explicitCalendarVerb = /(?:\b(?:put|place|add|book|schedule)\b.{0,45}\b(?:calendar|schedule|meeting|event|appointment|study|workout|exercise|focus|break|task|tasks)\b|\b(?:calendar|schedule)\b.{0,35}\b(?:put|place|add|book|schedule)\b|\b(?:create|make)\s+(?:(?:a|an)\s+)?(?:(?:team|work|client|project)\s+)?(?:meeting|event|appointment|study|workout|exercise|focus\s+block|break)\b|(?:توی|داخل|به|در)\s*(?:تقویم|برن{1,2}ام(?:ه)?[\u200c]?(?:م|مو|ام|امو)?).{0,35}(?:بذار|بزار|بگذار|ثبت|اضافه|قرار\s+بده)|(?:جلسه|رویداد|قرار|مطالعه|ورزش|تمرکز|استراحت|تسک|وظیفه|کار).{0,45}(?:بذار|بزار|بگذار|ثبت\s+کن|اضافه\s+کن|زمان.?بندی\s+کن|قرار\s+بده|بساز|ایجاد\s+کن|درست\s+کن)|(?:بذار|بزار|بگذار|قرار\s+بده).{0,45}(?:تو|توی|داخل|در)\s*(?:تقویم|برن{1,2}ام(?:ه)?[\u200c]?(?:م|مو|ام|امو)?))/iu.test(text);
  const workloadPlan = TASK_REFERENCE.test(text) && SCHEDULE_VERB.test(text) && TEMPORAL_REFERENCE.test(text) && !EXACT_TIME.test(text);
  const contextualPlacement = /(?:\b(?:put|place|add)\b.{0,35}\b(?:it|that|this)\b|(?:بذار|بزار|بگذار).{0,8}(?:ش|شون)?)/iu.test(text)
    && (SCHEDULE_REFERENCE.test(text) || TEMPORAL_REFERENCE.test(text) || /(?:free|available|وقت|زمان|کی\s+خوبه)/iu.test(text));
  // Approving an already proposed plan is an explicit write on the schedule
  // entity, in the same sense as placing a named item on the calendar. Without
  // this branch a commit directive such as "Apply the proposed plan." or
  // «برنامه پیشنهادی رو ثبت کن.» could never reach commit_schedule. The
  // apply/commit verb is required, so planning requests ("plan my day") and
  // non-persistent constraint turns stay planning/read-only.
  const proposedPlanCommit = /(?:\b(?:apply|commit|accept)\b.{0,35}\b(?:the\s+|that\s+|this\s+)?(?:proposed\s+|suggested\s+|draft\s+)?(?:plan|schedule|proposal)\b|\b(?:proposed|suggested|draft)\s+(?:plan|schedule|proposal)\b.{0,25}\b(?:apply|commit|accept|save)\b|(?:برنامه|پلن|پیشنهاد)\s*(?:پیشنهادی|پیشنهاد\s*شده)[^.!؟?]{0,30}(?:ثبت|اعمال|اجرا|ذخیره)|(?:ثبت|اعمال|اجرا|ذخیره)[^.!؟?]{0,20}(?:برنامه|پلن)\s*(?:پیشنهادی|پیشنهاد\s*شده))/iu.test(text);
  return proposedPlanCommit || ((hasEntity && explicitCalendarVerb || contextualPlacement) && !workloadPlan);
}

export function isExplicitSchedulePlanDirective(input: string): boolean {
  const analysis = analyzeUserUtterance(input);
  if (analysis.mode !== "command" || isUserEffectForbidden(input, "schedule.plan") || hasExplicitCalendarCommitDirective(input) || TASK_CREATION_FRAME.test(analysis.actionableText)) return false;
  const text = normalizeDialogueText(analysis.actionableText);
  const scopedSchedule = /\b(?:day|week|schedule|tasks?|workload)\b|(?:هفته|روز|کارام|کارهای|تسک|وظایف|زمان.?بندی|برنامه روزانه|برنامه هفتگی)/iu.test(text);
  if (isExplicitRescheduleDirective(input)) return false;
  return (SCHEDULE_VERB.test(text) && (SCHEDULE_REFERENCE.test(text) || TEMPORAL_REFERENCE.test(text)) && (TEMPORAL_REFERENCE.test(text) || scopedSchedule))
    || (PLAN_REQUEST.test(text) && (TEMPORAL_REFERENCE.test(text) || scopedSchedule));
}

export function isExplicitRescheduleDirective(input: string): boolean {
  const analysis = analyzeUserUtterance(input);
  if (analysis.mode !== "command" || isUserEffectForbidden(input, "schedule.replan")) return false;
  const text = analysis.actionableText;
  const explicitRecovery = /(?:\b(?:overdue|missed|unfinished|unfinished|backlog|behind)\b.{0,45}\b(?:schedule|plan|tasks?)\b|\b(?:schedule|plan|tasks?)\b.{0,45}\b(?:overdue|missed|unfinished|backlog|behind)\b|(?:تسک(?:‌?های| ها)?|وظایف|کار(?:های|ام|ها)?).{0,35}(?:عقب.?افتاده|عقب.?مونده|انجام.?نشده|عقب.?مانده)|برنامه.{0,35}عقب.?افتاده)/iu.test(text)
    && (SCHEDULE_VERB.test(text) || /(?:\b(?:rebuild|adjust|change|revise|fix)\b|اصلاح\s+کن|تنظیم\s+کن|بازسازی)/iu.test(text));
  return /(?:\b(?:replan|reschedule|reorganize|rearrange|reset)\b|\bhelp\s+me\b.{0,45}\b(?:catch\s+up|recover|replan|reschedule)\b|(?:دوباره|مجدد|از\s*نو).{0,25}(?:برنامه|چین|زمان.?بندی)|(?:برنامه|کارها|کارام|تسک).{0,30}(?:دوباره بچین|از نو بچین|بازچینی کن))/iu.test(text) || explicitRecovery;
}
