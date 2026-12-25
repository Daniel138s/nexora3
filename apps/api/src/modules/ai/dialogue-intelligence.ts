/**
 * Lightweight, provider-independent dialogue continuity analysis.
 *
 * This layer does not pretend to understand the user's meaning by itself. It
 * detects conversational signals and gives the model a compact frame so the
 * model can interpret the full, trusted conversation history correctly.
 *
 * Design rules (v2):
 * - Text is normalized first (ZWNJ -> space, Arabic letters, Persian digits), and
 *   every pattern is written against the normalized form.
 * - A bare pronoun/demonstrative ("this", "it", "این", "آن") is only a WEAK cue.
 *   It never marks a turn as a reference on its own when the message is a
 *   self-contained command or question, when it is longer than a short reply,
 *   or when it precedes a time word ("this week", "این هفته").
 * - Content intent (planning / change / insight) is computed from the message
 *   itself. "follow_up" is only used when the message has no content intent of
 *   its own, so "move it to Friday" is a workspace change that also references
 *   previous context.
 */

export type DialogueMessage = { role: "user" | "assistant"; content: string; pendingActionIds?: string[] };

export type DialogueTurnKind =
  | "greeting"
  | "confirmation"
  | "rejection"
  | "correction"
  | "continuation"
  | "short_reply"
  | "new_topic"
  | "standalone_request";

export type DialogueIntentHint = "follow_up" | "planning" | "workspace_change" | "workspace_insight" | "general_assistance";
export type DialogueActionRisk = "read_only" | "may_change_data" | "unclear";

export type DialogueFrame = {
  turnKind: DialogueTurnKind;
  intentHint: DialogueIntentHint;
  actionRisk: DialogueActionRisk;
  confidence: "high" | "medium";
  priorTurnsAvailable: boolean;
  assistantAskedQuestion: boolean;
  referencesPreviousContext: boolean;
  requiresContextResolution: boolean;
  referenceCues: string[];
};

// ---------------------------------------------------------------------------
// Normalization
// ---------------------------------------------------------------------------

const PERSIAN_DIGITS = "۰۱۲۳۴۵۶۷۸۹";
const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";

/** Text every pattern below is matched against. ZWNJ becomes a space, not nothing. */
export function normalizeDialogueText(value: string): string {
  return value
    .replace(/[\u200c\u200d]/g, " ")
    .replace(/[\u200e\u200f\u202a-\u202e]/g, "")
    .replace(/[\u064b-\u065f\u0640]/g, "")
    .replace(/ي/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/[۰-۹]/g, (d) => String(PERSIAN_DIGITS.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String(ARABIC_DIGITS.indexOf(d)))
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** Unicode-aware word boundaries: \b does not work for Persian letters. */
const B = "(?<![\\p{L}\\p{N}])";
const E = "(?![\\p{L}\\p{N}])";
function phrase(source: string): RegExp {
  return new RegExp(`${B}(?:${source})${E}`, "iu");
}

// ---------------------------------------------------------------------------
// Whole-message patterns
// ---------------------------------------------------------------------------

const END = "[!.؟?،,\\s]*$";
const GREETING_ONLY = new RegExp(`^(?:سلام(?: و وقت بخیر)?|درود|hi|hello|hey|good morning|good evening)${END}`, "iu");
const EXPLICIT_NEW_TOPIC = new RegExp(`^(?:موضوع جدید|یه موضوع دیگه|یک موضوع دیگر|بریم سراغ|حالا درباره|راستی،? موضوع|new topic|different topic|let's switch to|now about)(?:[\\s:،]|$)`, "iu");
const AFFIRMATIVE = new RegExp(`^(?:آره(?:[،,]?\\s*(?:انجامش بده|همین خوبه|همینه))?|اره(?:[،,]?\\s*(?:انجامش بده|همین خوبه|همینه))?|بله(?:[،,]?\\s*(?:موافقم|ثبت کن|انجام بده))?|باشه(?:[،,]?\\s*(?:ثبت کن|انجامش بده))?|حتما|حتماً|تایید|تأیید|موافقم|اوکی|اوکیه|انجامش بده|ثبتش کن|برو جلو|درسته|(?:من\\s*)?(?:قبلا\\s*)?(?:تایید|تأیید)(?:ش)?\\s*(?:کردم(?:\\s+که)?|می\\s*کنم)|(?:i\\s+)?already\\s+approved|yes(?:[, ]+i agree)?|yeah(?:[, ]+go ahead)?|yep|sure|ok(?:ay)?(?:[, ]+(?:save it|go ahead|please proceed))?|sounds good|i approve|that'?s fine|please proceed|do it|go ahead|i agree)${END}`, "iu");
const NEGATIVE = new RegExp(`^(?:نه|خیر|نمی ?خوام|نمی ?خواهم|نه ممنون|لازم نیست|بی ?خیال|no|nope|nah|don't|do not)${END}`, "iu");

// ---------------------------------------------------------------------------
// Phrase patterns
// ---------------------------------------------------------------------------

const CORRECTION = phrase(
  "نه ?،? ?(?:منظورم|یعنی|اشتباه گفتم)|نه(?:،|,|\\s)+(?!ممنون|مرسی|لازم نیست|خیر)[\\p{L}\\p{N}][^.!؟?]{0,80}|منظورم اینه|اصلاح کنم|در واقع|درواقع|به جاش|اشتباه نوشتم|گفتم که|من گفتم|گفته بودم|actually|i meant|correction|instead|what i meant",
);

const CONTINUATION_PHRASE = phrase(
  "ادامه بده|ادامه ?ش بده|ادامه اش بده|بیشتر توضیح بده|بیشتر بگو|جزئیات بیشتر|کوتاه ?تر|بیشترش کن|کمترش کن|چرا (?:این|اون|همین|همون)(?: کار| تسک| گزینه| مورد| یکی)?|دلیلش چیه|چه دلیلی داره|(?:میشه|می شه) بگی چرا|چرا از این شروع|continue|go on|tell me more|more detail|make it shorter|expand it|elaborate|why (?:this|that)(?: one| task| option| item)?|why should i (?:do|start|choose|pick) (?:this|that)(?: first)?|why did you suggest that|what'?s the reason|what makes it urgent|why start here|why is it more important|explain why",
);

/** Strong referential phrases: unambiguous even inside longer messages. */
const STRONG_REFERENCES: Array<[RegExp, "pronoun_reference" | "ordinal_reference" | "demonstrative_reference"]> = [
  [phrase("همون|همونو|همونی|همان|اونو|اینو|همینو"), "pronoun_reference"],
  [phrase("(?:همین|همون|همان) (?:تسک|وظیفه|کار|هدف|پروژه|رویداد|قرار)(?: (?:قبلی|قبل))?|(?:تسک|وظیفه|کار|هدف|پروژه|رویداد|قرار) (?:قبلی|قبل)|(?:the )?(?:same|previous|last) (?:task|goal|project|event)"), "pronoun_reference"],
  [phrase("(?:این|اون|آن) یکی|(?:این|اون|آن) مورد"), "demonstrative_reference"],
  [phrase("اولی|دومی|سومی|(?:مورد|گزینه) (?:اول|دوم|سوم|[1-3])|(?:اولین|دومین|سومین) (?:مورد|گزینه)"), "ordinal_reference"],
  [phrase("that one|this one|the same|same as before|same time|at the same time|same hour|move it|delete it|remove it|reschedule it|change it|update it|the (?:first|second|third) (?:one|option|item)|(?:first|second|third) (?:one|option|item)|option (?:one|two|three|[1-3])"), "ordinal_reference"],
  [phrase("همین طور|به همین ترتیب|همین ساعت|همون ساعت|همان ساعت|حذفش کن|پاکش کن|بردارش|منتقلش کن|جابه.?جاش کن|بزارش|بذارش"), "pronoun_reference"],
];

/** Weak cues: bare pronouns/demonstratives. Only meaningful in short, non-self-contained turns. */
const WEAK_REFERENCES: Array<[string[], "pronoun_reference" | "ordinal_reference" | "demonstrative_reference"]> = [
  [["it", "that", "this", "same"], "pronoun_reference"],
  [["این", "اون", "آن"], "demonstrative_reference"],
  [["قبلی", "بعدی", "previous", "next"], "ordinal_reference"],
];

/** A weak demonstrative directly before one of these is a determiner ("this week"), not a reference. */
const TIME_NOUNS = new Set([
  "هفته", "ماه", "روز", "سال", "شب", "صبح", "ظهر", "عصر", "امروز", "فردا", "ترم", "فصل", "بار", "دفعه", "آخر", "تابستان", "زمستان", "پاییز", "بهار",
  "week", "month", "day", "year", "time", "morning", "evening", "night", "weekend", "afternoon", "semester", "quarter",
  "شنبه", "یکشنبه", "دوشنبه", "سه شنبه", "چهارشنبه", "پنجشنبه", "جمعه",
  "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday",
]);

const MAX_WEAK_REFERENCE_WORDS = 5;

const HOW_TO_QUESTION = /^(?:(?:how\s+to\b|how\s+(?:do|can|should)\s+i\b|how\s+(?:does|do)\s+(?:someone|you|we)\b|can\s+you\s+(?:show|explain)(?:\s+me)?\s+how\b|could\s+you\s+explain\s+how\b|(?:please\s+)?tell\s+me\s+how\b|explain\s+how\b)|(?:توضیح\s+بده|راهنمایی\s+کن)(?:\s|،)|برای\s+.{1,60}\s+باید\s+چیکار\s+کنم|(?:(?:می\s*شه|میشه|می\s*تونی|میتونی)(?:\s+(?:بهم|به\s+من))?\s+(?:بگی|بگید|توضیح\s+بدی|توضیح\s+بدید|راهنمایی\s+کنی)\s+)?(?:چطور|چگونه|چطوری|چجوری|چه\s+طور)(?:\s|$)|روش\s+(?:ساخت|ایجاد|مدیریت|انجام|برنامه.?ریزی)(?![\p{L}\p{N}])|نحوه\s+(?:ساخت|ایجاد|مدیریت|انجام|برنامه.?ریزی)(?![\p{L}\p{N}]))/iu;
const GENERIC_DEFINITION_QUESTION = /^(?:what\s+(?:is|are|does)\b.{0,80}(?:mean|work|refer to)?|define\b|explain\b|چیست|یعنی چه|تعریف چیست)/iu;
const SPECIFIC_WORKSPACE_FACT_QUESTION = /(?:\b(?:status|progress|deadline|due date|delivery date|completion date|health|risk|capacity)\b.{0,35}\b(?:the|my|our)\s+(?:project|task|goal|team)\b|\b(?:the|my|our)\s+(?:project|task|goal|team)\b.{0,35}\b(?:status|progress|deadline|due date|delivery date|completion date|health|risk|capacity)\b|\b(?:project|task|goal|team)\b.{0,30}\b(?:status|progress|deadline|due date|delivery date|completion date|health|risk|capacity)\b|project delivery date|delivery date|deadline.{0,20}project|when.{0,20}project.{0,25}(?:finish|complete|end|deliver)|تاریخ.{0,20}تحویل.{0,15}پروژه|زمان اتمام پروژه|وضعیت.{0,20}پروژه|پروژه.{0,30}وضعیت)/iu;
const PERSONALIZED_WORKSPACE_ADVICE = /(?:\b(?:prioriti[sz]e|organize|manage|finish|complete|catch up on|plan)\b.{0,45}\bmy\b.{0,20}\b(?:tasks?|projects?|goals?|deadlines?|workload)\b|\bmy\b.{0,20}\b(?:tasks?|projects?|goals?|deadlines?|workload)\b.{0,45}\b(?:prioriti[sz]e|organize|manage|finish|complete|catch up|plan)\b|کارهای?.{0,45}من.{0,45}(?:اولویت|مدیریت|جبران|برنامه)|(?:اولویت.?بندی|مدیریت|جبران).{0,35}(?:کارهای? من|تسک(?:های)? من|وظایف من))/iu;

export function isInstructionalQuestion(text: string): boolean {
  const normalized = normalizeDialogueText(text);
  const personalized = /(?:\b(?:my|our|mine|for me|to me)\b|من|برای من|کارهای من|تسک من)/iu.test(normalized);
  // Trailing "… باید چی کار کنم/بکنم؟" asks for guidance, not execution:
  // "میخواهم برای زندگیم هدف بزارم و برنامه‌ریزی کنم، باید چی کار بکنم؟"
  // must not be routed as a workspace change that demands a tool call.
  const trailingWhatShouldIDo = /(?:چی\s*کار|چیکار|چه\s*کار(?:ی)?)\s+(?:کنم|بکنم)\s*[؟?]?$/iu.test(normalized)
    && /(?:برنامه|هدف|(?:می\s*خواهم|می\s*خوام)|باید)/iu.test(normalized);
  return (HOW_TO_QUESTION.test(normalized) || trailingWhatShouldIDo || (GENERIC_DEFINITION_QUESTION.test(normalized) && !personalized && !SPECIFIC_WORKSPACE_FACT_QUESTION.test(normalized))) && !PERSONALIZED_WORKSPACE_ADVICE.test(normalized);
}

const WORKSPACE_CHANGE = phrase(
  [
    "ایجاد کن(?:ی|ید)?|اضافه کن(?:ی|ید)?|ثبت کن(?:ی|ید)?|بساز(?:ی|ید)?|درست کن(?:ی|ید)?|حذف کن|پاک کن|جابه ?جا کن|جا ?به ?جا کن|منتقل کن|تغییر بده|اصلاح کن|دوباره بچین|علامت بزن|تکمیل کن|کامل کن|تموم کن|بنداز|بنداز روی|قرار بده(?:ی|ید)?|بذار(?:ی|ید|ش|شون|م)?|بزار(?:ی|ید|ش|شون|م)?|بگذار(?:ی|ید|ش|شون|م)?|یادآوری کن|یادآور بذار|یادآور بگذار|کنسل کن|لغو کن",
    "(?:create|add|delete|remove|update|move|put|place|reschedule|replan|cancel|book|complete|finish)\s+(?:(?:a|an|the|my|this|that|new)\s+){0,2}(?:tasks?|goals?|events?|meetings?|reminders?|routines?|calendar blocks?|appointments?)",
    "(?:move|put|push|reschedule|cancel|delete|remove|add)\\s+(?:it|this|that)\\b",
    "mark (?:it )?(?:as )?(?:done|complete|completed)",
    "set (?:a |the |my )?reminder|remind me|schedule (?:it|this|that|(?:(?:a|an|the|my) )?tasks?|(?:(?:a|an|the) )?meeting|(?:(?:a|an|the) )?event|(?:a |the )?reminder|(?:a |the |my )?(?:study|reading|workout|exercise|focus block|break|deep work))|book (?:a|an|the)\s+(?:meeting|event|appointment)|change (?:the|my) (?:time|date|task)",
  ].join("|"),
);

const GOAL_PLAN_REQUEST = phrase(
  "(?:create|build|make|prepare|design|set up|draft).{0,40}(?:goal|okr)|want.{0,20}(?:goal|okr).{0,20}(?:plan|roadmap)|(?:goal|okr).{0,35}(?:plan|roadmap).{0,20}(?:create|build|make|prepare|design|draft)|turn.{0,25}goal.{0,25}into.{0,20}(?:an? )?(?:execution )?plan|هدف.{0,100}(?:برنامه اجرایی|برنامه سه.?ماهه|برنامه فصلی)|(?:هدف|اهداف).{0,35}(?:بساز|درست کن|ایجاد کن|تعریف کن)",
);
const EXPLICIT_TASK_CREATE_REQUEST = /(?:\b(?:create|make|add)\b.{0,35}\b(?:a |an |new )?tasks?\b|(?:تسک|وظیفه|کار)(?!\s*(?:رو|را))[^.!؟?]{0,80}(?:بساز(?:ی|ید)?|درست کن(?:ی|ید)?|ایجاد کن(?:ی|ید)?|اضافه کن(?:ی|ید)?|ثبت کن(?:ی|ید)?|بذار(?:ی|ید|ش|شون|م)?|بزار(?:ی|ید|ش|شون|م)?|بگذار(?:ی|ید|ش|شون|م)?|قرار بده(?:ی|ید)?))/iu;
const EXPLICIT_RESCHEDULE_REQUEST = /(?:\b(?:please\s+)?(?:reschedule|replan|re.?schedule)\b|(?:دوباره|مجدد|اصلاح).{0,35}(?:برنامه|زمان.?بندی)|برنامه.{0,35}(?:دوباره بچین|اصلاح کن)|زمان.?بندی.{0,40}(?:دوباره انجام بده|اصلاح کن))/iu;
const EXPLICIT_CALENDAR_WRITE_REQUEST = /(?:\b(?:schedule|block|put|add)\b.{0,55}\b(?:study|reading|workout|exercise|focus|break|meeting|event)\b|\b(?:create|add|make|book)\s+(?:(?:a|an|the|new)\s+)?(?:meeting|event|appointment)\b|\bschedule\b.{0,45}\bmeeting\b|\bput\b.{0,45}\bmeeting\b.{0,30}\bcalendar\b|(?:جلسه|رویداد|قرار).{0,45}(?:بساز|درست کن|ثبت کن|ایجاد کن|اضافه کن|بذار|بگذار|قرار بده)|(?:زمان|وقت|بازه).{0,40}(?:مطالعه|کار|تمرکز|ورزش|استراحت).{0,25}(?:بذار|بزار|بگذار|قرار بده|ثبت کن|اضافه کن))/iu;
const PLANNING_REQUEST = phrase(
  "برنامه.{0,35}(?:بچین|تنظیم کن|تنظیم|ریزی کن|برنامه.?ریزی کن|بساز|طراحی کن|می.?خواهم|میخوام)|تنظیم.{0,20}برنامه|جبران عقب.?افتادگی|پلن.{0,25}(?:بساز|بچین|تنظیم|طراحی|می.?خواهم|میخوام)|want.{0,20}(?:(?:a|my|our) )?(?:plan|schedule|roadmap).{0,30}(?:week|day|tasks?|workload|project)|need.{0,20}(?:(?:a|my|our) )?(?:plan|schedule).{0,30}(?:week|day|tasks?|workload)|want.{0,20}(?:(?:a|my|our) )?(?:weekly|daily) schedule|need.{0,20}(?:(?:a|my|our) )?(?:weekly|daily) schedule|\\bplan\\b.{0,35}\\b(?:my|our|week|day|schedule|tasks?|workload|next|today|tomorrow|project)\\b|\\b(?:create|build|make|prepare|design|draft)\\b.{0,35}\\b(?:plan|roadmap|schedule)\\b|\\b(?:create|build|make|prepare)\\b.{0,20}\\b(?:weekly|daily) schedule\\b|\\btime.?block\\b.{0,20}\\b(?:my|week|day|schedule)\\b",
);

const WORKSPACE_INSIGHT = phrase(
  "وضعیت|پیشرفت|چقدر مونده|چند(?:\\s+تا)?\\s*(?:تسک|وظیفه|کار|عضو|همکار|پروژه|هدف)|چه کارهایی|عقب.?افتاده|موعد.{0,12}گذشته|موعدشان گذشته|گزارش|آمار|لیست کار|progress|status|overdue|past due|unfinished|not completed|open tasks|how many tasks|how many (?:urgent |high priority |overdue |completed |open |in progress )tasks|how many (?:team )?members|how many projects|how many goals|all tasks|all projects|all goals|all team members|همه.{0,8}(?:تسک|وظیفه|کار|پروژه|هدف|عضو)|what is left|show my tasks|my schedule|how am i doing|am i on track",
);

const SELF_CONTAINED_QUESTION = new RegExp(
  `^(?:چطور|چگونه|چرا|چیست|چی|چه|کجا|کی|آیا|بهم بگو|به من بگو|توضیح بده|what|how|why|where|when|who|can you|could you|explain|tell me)${E}`,
  "iu",
);

const ASSISTANT_QUESTION_WORDS = phrase(
  "آیا|کدام|کدوم|چه زمانی|چه ساعتی|چقدر|چند تا|می ?خواهی|می ?خوای|میخواهی|میخوای|دوست داری|موافقی|can you|would you|do you want|which one|what time|how many|should i",
);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function isAssistantQuestion(content: string): boolean {
  const value = normalizeDialogueText(content);
  // Persian assistant replies sometimes contain a question followed by a
  // second explanatory sentence. The question mark is then not the final
  // character, but a short answer in the next turn still belongs to that
  // clarification.
  if (/[؟?]/u.test(value)) return true;
  return ASSISTANT_QUESTION_WORDS.test(value);
}

function words(value: string): string[] {
  return value.split(/[^\p{L}\p{N}']+/u).filter(Boolean);
}

function strongReferenceCues(text: string): string[] {
  const cues: string[] = [];
  for (const [pattern, cue] of STRONG_REFERENCES) {
    if (pattern.test(text) && !cues.includes(cue)) cues.push(cue);
  }
  return cues;
}

function weakReferenceCues(tokens: string[]): string[] {
  const cues: string[] = [];
  tokens.forEach((token, index) => {
    for (const [list, cue] of WEAK_REFERENCES) {
      if (!list.includes(token)) continue;
      const next = tokens[index + 1];
      if (next && TIME_NOUNS.has(next)) continue;
      if (!cues.includes(cue)) cues.push(cue);
    }
  });
  return cues;
}

type ContentIntent = "planning" | "workspace_change" | "workspace_insight" | null;

function contentIntent(text: string): ContentIntent {
  // Instructional questions explain how the user could do something; they do not
  // authorize NEXORA to create or change a workspace record.
  if (isInstructionalQuestion(text)) return null;
  // An explicit task command wins even when its title contains words like
  // "goal", "plan" or "roadmap".
  if (EXPLICIT_TASK_CREATE_REQUEST.test(text)) return "workspace_change";
  if (GOAL_PLAN_REQUEST.test(text)) return "planning";
  if (EXPLICIT_RESCHEDULE_REQUEST.test(text) || EXPLICIT_CALENDAR_WRITE_REQUEST.test(text)) return "workspace_change";
  // Explicit mutations take precedence over planning vocabulary in the payload.
  // Example: "Create a task to prepare the roadmap" is a task write, not a
  // request for a roadmap/planning explanation.
  if (WORKSPACE_CHANGE.test(text)) return "workspace_change";
  if (PLANNING_REQUEST.test(text)) return "planning";
  if (WORKSPACE_INSIGHT.test(text)) return "workspace_insight";
  return null;
}

/**
 * Analyze only the conversational shape. Actual semantic interpretation stays
 * with the language model, which receives the complete bounded history.
 */
export function buildDialogueFrame(messages: DialogueMessage[]): DialogueFrame {
  const current = messages.at(-1);
  const prior = messages.slice(0, -1);
  const lastAssistant = [...prior].reverse().find((message) => message.role === "assistant");
  const currentText = normalizeDialogueText(current?.content ?? "");
  const tokens = words(currentText);
  const assistantAskedQuestion = lastAssistant ? isAssistantQuestion(lastAssistant.content) : false;
  const hasPriorTurns = prior.length > 0;
  const short = currentText.length <= 64;

  const intent = contentIntent(currentText);
  const selfContainedQuestion = SELF_CONTAINED_QUESTION.test(currentText);
  const strongCues = strongReferenceCues(currentText);
  const weakCues =
    hasPriorTurns && tokens.length <= MAX_WEAK_REFERENCE_WORDS && intent === null && !selfContainedQuestion
      ? weakReferenceCues(tokens)
      : [];
  // A command that carries a bare pronoun ("move it to friday") still references context.
  const pronounInCommand =
    hasPriorTurns && intent === "workspace_change" && tokens.length <= 8 ? weakReferenceCues(tokens) : [];
  const cues = hasPriorTurns
    ? [...new Set([...strongCues, ...weakCues, ...pronounInCommand])]
    : [];

  let turnKind: DialogueTurnKind = "standalone_request";
  let confidence: DialogueFrame["confidence"] = "medium";
  let referencesPreviousContext = false;
  let requiresContextResolution = false;

  if (GREETING_ONLY.test(currentText)) {
    turnKind = "greeting";
    confidence = "high";
  } else if (EXPLICIT_NEW_TOPIC.test(currentText)) {
    turnKind = "new_topic";
    confidence = "high";
  } else if (CORRECTION.test(currentText)) {
    turnKind = "correction";
    confidence = "high";
    referencesPreviousContext = hasPriorTurns;
    requiresContextResolution = hasPriorTurns;
  } else if (AFFIRMATIVE.test(currentText)) {
    turnKind = "confirmation";
    confidence = "high";
    referencesPreviousContext = hasPriorTurns;
    requiresContextResolution = true;
  } else if (NEGATIVE.test(currentText)) {
    turnKind = "rejection";
    confidence = "high";
    referencesPreviousContext = hasPriorTurns;
    requiresContextResolution = true;
  } else if (CONTINUATION_PHRASE.test(currentText) || cues.length > 0) {
    turnKind = "continuation";
    confidence = strongCues.length > 0 || CONTINUATION_PHRASE.test(currentText) ? "high" : "medium";
    referencesPreviousContext = hasPriorTurns;
    requiresContextResolution = true;
  } else if (short && assistantAskedQuestion && hasPriorTurns && !selfContainedQuestion
    && (intent === null || (intent === "workspace_insight" && tokens.length <= 3))) {
    // Only turns with no content intent of their own are treated as answers to the assistant's question.
    turnKind = "short_reply";
    confidence = "high";
    referencesPreviousContext = true;
    requiresContextResolution = true;
  }

  const intentHint: DialogueIntentHint =
    turnKind === "new_topic" || turnKind === "greeting"
      ? (intent ?? "general_assistance")
      : turnKind === "short_reply"
        ? "follow_up"
        : intent ?? (referencesPreviousContext ? "follow_up" : "general_assistance");

  const actionRisk: DialogueActionRisk =
    requiresContextResolution && !lastAssistant
      ? "unclear"
      : turnKind === "confirmation" || intent === "workspace_change"
        ? "may_change_data"
        : "read_only";

  return {
    turnKind,
    intentHint,
    actionRisk,
    confidence,
    priorTurnsAvailable: hasPriorTurns,
    assistantAskedQuestion,
    referencesPreviousContext,
    requiresContextResolution,
    referenceCues: cues,
  };
}
