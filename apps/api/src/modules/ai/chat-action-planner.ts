import { addDays, localDate, toLocalIsoDate, zonedTimeToUtc } from "../../common/utils/time.js";
import { isInstructionalQuestion, normalizeDialogueText } from "./dialogue-intelligence.js";

const PERSIAN_CREATE_VERB = /(?:بذار(?:ی|ید|ش|شون|م)?|بزار(?:ی|ید|ش|شون|م)?|بگذار(?:ی|ید|ش|شون|م)?|بساز(?:ی|ید|م)?|درست\s+کن(?:ی|ید)?|ایجاد\s+کن(?:ی|ید)?|ثبت\s+کن(?:ی|ید)?|اضافه\s+کن(?:ی|ید)?)/iu;
const PERSIAN_TASK_NOUN = /(?:تسک|وظیفه|کار(?:ها|های)?)/iu;
const PERSIAN_BAZAN_TASK = /(?:(?:یه|یک)\s+(?:تسک|وظیفه|کار)\s+(?:(?:برام|واسم)\s+)?بزن(?:ی|ید)?|(?:برام|واسم)\s+(?:یه|یک)\s+(?:تسک|وظیفه|کار)\s+بزن(?:ی|ید)?)/iu;
const ENGLISH_CREATE_VERB = /\b(?:create|make|add|set\s+up)\b/iu;
const ENGLISH_PUT_TASK_IN = /\bput\s+(?:(?:a|an|new)\s+)?task\s+in\b/iu;
const AFFIRMATIVE = /^(?:آره|اره|بله|باشه|خوبه(?:\s+همین)?|حتما|حتماً|اوکی|اوکیه|تایید|تأیید|تأیید کن|تایید کن|موافقم|yes|yeah|yep|sure|ok|okay|yes do it|go ahead)$/iu;

function preserveCaseNormalize(value: string): string {
  return value
    .replace(/[\u200c\u200d]/g, " ")
    .replace(/[\u200e\u200f\u202a-\u202e]/g, "")
    .replace(/[\u064b-\u065f\u0640]/g, "")
    .replace(/ي/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

function cleanTitle(candidate: string): string | undefined {
  let value = candidate.trim();
  value = value.replace(/^[\s:：،,؛\-–—"'«“]+/u, "").replace(/[\s،,؛.؟?!\-–—"'»”]+$/u, "");
  value = value.replace(/\s+(?:بذار(?:ی|ید|ش|شون|م)?|بزار(?:ی|ید|ش|شون|م)?|بگذار(?:ی|ید|ش|شون|م)?|بساز(?:ی|ید)?|درست\s+کن(?:ی|ید)?|ایجاد\s+کن(?:ی|ید)?|ثبت\s+کن(?:ی|ید)?|اضافه\s+کن(?:ی|ید)?)\s*$/iu, "");
  value = value.replace(/\s+(?:in|on|to)\s+(?:the|my)\s+calendar\s*$/iu, "");
  value = value.replace(/\s+(?:and\s+)?(?:schedule|put|add|place)\s+(?:it\s+)?(?:on\s+)?(?:the\s+)?calendar\s*$/iu, "");
  value = value.replace(/\s+(?:برای\s+)?(?:امروز|فردا|پس\s*فردا|امشب|امروز|today|tomorrow|tonight)\b.*$/iu, "");
  value = value.replace(/\s+(?:از\s*)?ساعت\s*[0-9۰-۹٠-٩]{1,2}(?:[:.][0-9۰-۹٠-٩]{2})?.*$/iu, "");
  value = value.replace(/\s+(?:at|from)\s+[0-9۰-۹٠-٩]{1,2}(?:[:.][0-9۰-۹٠-٩]{2})?.*$/iu, "");
  value = value.replace(/\s+/g, " ").trim();
  if (!value || value.length > 120 || AFFIRMATIVE.test(normalizeDialogueText(value))) return undefined;
  if (/^(?:me|myself|something|anything|a task|the task|new task|امروز|فردا|پس\s*فردا|today|tomorrow|tonight|صبح|ظهر|عصر|شب|morning|afternoon|evening|night)$/iu.test(normalizeDialogueText(value))) return undefined;
  return value;
}

export function isTaskCreationCommand(input: string): boolean {
  const text = normalizeDialogueText(preserveCaseNormalize(input));
  if (isInstructionalQuestion(text)) return false;
  return (PERSIAN_TASK_NOUN.test(text) && PERSIAN_CREATE_VERB.test(text))
    || PERSIAN_BAZAN_TASK.test(text)
    || ENGLISH_PUT_TASK_IN.test(text)
    || (ENGLISH_CREATE_VERB.test(text) && /\btask\b/iu.test(text));
}

/**
 * Extract a task title from an explicit task command or a short answer to a
 * title clarification. This parser is deliberately conservative: it returns
 * undefined rather than inventing a title from a date/time phrase.
 */
export function extractTaskTitle(input: string): string | undefined {
  const text = preserveCaseNormalize(input);
  if (!text || isInstructionalQuestion(text)) return undefined;
  const lines = text.split(/\r?\n+/).map((line) => line.trim()).filter(Boolean);

  // A follow-up may create a second item using the previous time range but
  // a new title (e.g. "همین طور برای پس فردا همین ساعت بزار خواب"). Prefer the
  // title after the latest imperative over an older title in the first request.
  const latestLine = lines.at(-1) ?? "";
  const latestVerbTitle = latestLine.match(/(?:بذار|بزار|بگذار|ثبت\s+کن|اضافه\s+کن)\s+(.+?)\s*$/iu)
    ?? latestLine.match(/\b(?:add|put|schedule|place)\s+(?!(?:(?:a|an|the|new)\s+)?task\b)(.+?)\s*$/iu);
  if (latestVerbTitle?.[1]) {
    const rawTitle = latestVerbTitle[1]
      .replace(/^(?:(?:a|an|the|new)\s+)?task\s*[:：-]\s*/iu, "")
      .replace(/^(?:برای|به)\s+/iu, "")
      .replace(/^(?:عنوان|عهوان|موضوع|اسم)\s+/iu, "");
    const title = cleanTitle(rawTitle);
    if (title && /[\p{L}]{2,}/u.test(title) && !/^(?:it|this|that|همین|همان|این|آن)$/iu.test(title)) return title;
  }

  const subjectPatterns = [
    /(?:با\s*(?:موضوع|عنوان)|موضوع|عنوان|به\s*نام|به\s*اسم|اسم(?:ش)?)\s*[:：]?\s*["'«“]?(.+?)["'»”]?\s*(?=$|\s+(?:بذار|بزار|بگذار|بساز|درست\s+کن|ایجاد\s+کن|ثبت\s+کن|اضافه\s+کن))/iu,
    /\b(?:task\s*)?(?:called|named|titled)\s*["'“]?(.+?)["'”]?\s*(?=$|\s+(?:for|on|at|from|tomorrow|today|tonight|and\s+schedule|in\s+the\s+calendar))/iu,
    /\btask\s*[:：-]\s*["'“]?(.+?)["'”]?\s*$/iu,
  ];
  for (const line of [...lines].reverse()) {
    for (const pattern of subjectPatterns) {
      const match = line.match(pattern);
      if (match?.[1]) {
        const title = cleanTitle(match[1]);
        if (title) return title;
      }
    }
  }

  const englishTaskPatterns = [
    /\bput\s+(?:(?:a|an|new)\s+)?task\s+in\s+(?:for|to)\s+(.+?)(?=\s+(?:tomorrow|today|tonight|on\s+\d|at\s+\d)|$)/iu,
    /\b(?:create|make|add|set\s+up)\s+(?:(?:me|my|a|an|the|new)\s+){0,3}task\s+for\s+me\s+to\s+(.+?)(?=\s+(?:and\s+(?:schedule|put|add)|tomorrow|today|tonight|on\s+\d|at\s+\d|from\s+\d|in\s+the\s+calendar)|$)/iu,
    /\b(?:create|make|add|set\s+up)\s+(?:(?:me|my|a|an|the|new)\s+){0,3}task\s+(?:to|for|about)\s+(?!me\b|myself\b)(.+?)(?=\s+(?:and\s+(?:schedule|put|add)|tomorrow|today|tonight|on\s+\d|at\s+\d|from\s+\d|in\s+the\s+calendar)|$)/iu,
  ];
  for (const pattern of englishTaskPatterns) {
    const match = text.match(pattern);
    if (match?.[1]) {
      const title = cleanTitle(match[1]);
      if (title) return title;
    }
  }

  const persianTaskPatterns = [
    /(?:تسک|وظیفه|کار(?:ها|های)?)(?:\s+جدید)?[^.!؟?]{0,45}?برای\s+(.+?)\s+(?:بساز(?:ی|ید|م)?|درست\s+کن(?:ی|ید)?|ایجاد\s+کن(?:ی|ید)?|اضافه\s+کن(?:ی|ید)?|ثبت\s+کن(?:ی|ید)?)/iu,
    /(?:تسک|وظیفه|کار(?:ها|های)?)\s+(.+?)\s+(?:رو|را)\s*(?:بساز(?:ی|ید|م)?|درست\s+کن(?:ی|ید)?|ایجاد\s+کن(?:ی|ید)?|اضافه\s+کن(?:ی|ید)?|ثبت\s+کن(?:ی|ید)?)/iu,
    /(?:یه|یک)\s+(?:تسک|وظیفه|کار)\s+(?:(?:برام|واسم)\s+)?بزن(?:ی|ید)?\s+(?:برای\s+)?(?:(?:امروز|فردا|پس\s*فردا)\s+)?(.+)$/iu,
    /(?:تسک|وظیفه|کار(?:ها|های)?)(?:\s+جدید)?[^.!؟?]{0,55}?(?:با\s*(?:موضوع|عنوان)|به\s*نام|به\s*اسم|اسم(?:ش)?)\s*(.+)$/iu,
    /(?:تسک|وظیفه|کار(?:ها|های)?)[^.!؟?]{0,45}?(?:بذار|بزار|بگذار|بساز|درست\s+کن|ایجاد\s+کن|ثبت\s+کن|اضافه\s+کن)[^.!؟?]{0,25}?(?:برای|با\s*(?:موضوع|عنوان))\s*(.+)$/iu,
  ];
  for (const line of [...lines].reverse()) {
    for (const pattern of persianTaskPatterns) {
      const match = line.match(pattern);
      if (match?.[1]) {
        const title = cleanTitle(match[1]);
        if (title) return title;
      }
    }
  }

  // When the assistant asked for a title, the latest user line is often just
  // the title (e.g. "طراحی دیجیتال"). Only accept it if an earlier line has
  // an explicit task-creation command and this line is not date/time metadata.
  const creationIndex = lines.findIndex((line) => (PERSIAN_TASK_NOUN.test(line) && PERSIAN_CREATE_VERB.test(line)) || PERSIAN_BAZAN_TASK.test(line) || (ENGLISH_CREATE_VERB.test(line) && /\btask\b/iu.test(line)));
  if (creationIndex >= 0 && creationIndex < lines.length - 1) {
    for (const line of lines.slice(creationIndex + 1).reverse()) {
      const normalized = normalizeDialogueText(line);
      if (AFFIRMATIVE.test(normalized)) continue;
      if (/(?:امروز|فردا|پس\s*فردا|امشب|صبح|ظهر|عصر|شب|ساعت|از\s*\d|\d{1,2}(?::\d{2})?\s*(?:تا|الی|to)|today|tomorrow|tonight|morning|afternoon|evening|night|\b\d{1,2}(?::\d{2})?\s*(?:am|pm)?\b)/iu.test(normalized)) continue;
      const title = cleanTitle(line);
      if (title && /[\p{L}]{2,}/u.test(title)) return title;
    }
  }

  return undefined;
}

/** True for a write request that explicitly asks for a calendar entry. */
export function isExplicitCalendarRequest(input: string): boolean {
  const text = normalizeDialogueText(input);
  // A move/delete request can contain both a removal verb and a later "put it
  // there" phrase. Do not reinterpret that mutation as a new calendar add.
  if (detectCalendarMutationKind(text)) return false;
  const mentionsCalendar = /(?:تقویم|calendar|\bmy\s+schedule\b|(?:توی|تو|داخل|به|در)\s*(?:برنامه|برنامم|برنامه‌م|برنامه‌ام|برنامه ام|برنامهٔ من|برنامه من|برننامم))/iu.test(text);
  const calendarAction = /(?:بذار(?:ی|ید|ش|شون|م)?|بزار(?:ی|ید|ش|شون|م)?|بگذار(?:ی|ید|ش|شون|م)?|قرار\s+بده(?:ی|ید)?|ثبت\s+کن(?:ی|ید)?|اضافه\s+کن(?:ی|ید)?|بنداز|\b(?:put|add|place|schedule|book)\b)/iu.test(text);
  // Natural Persian placement often omits the literal word "calendar":
  // «برای فردا ساعت ۱۵ تا ۱۶ زمان مطالعه بگذار». This is still an explicit
  // request to create a personal calendar block, not a request for advice.
  const personalBlockAction = /(?:(?:زمان|وقت|بازه)\s*(?:مطالعه|کار|تمرکز|ورزش|استراحت|کار\s+عمیق)|(?:مطالعه|کار\s+عمیق|ورزش|استراحت|تمرکز))[^.!؟?]{0,35}(?:بذار(?:ی|ید|ش|شون|م)?|بزار(?:ی|ید|ش|شون|م)?|بگذار(?:ی|ید|ش|شون|م)?|قرار\s+بده(?:ی|ید)?|ثبت\s+کن(?:ی|ید)?|اضافه\s+کن(?:ی|ید)?)/iu.test(text);
  const mealBlockAction = /(?:(?:\b(?:breakfast|lunch|dinner|meal|snack)\b|ناهار|صبحانه|شام|میان.?وعده|وعده\s*غذایی)[^.!؟?]{0,45}(?:بذار(?:ی|ید|ش|شون|م)?|بزار(?:ی|ید|ش|شون|م)?|بگذار(?:ی|ید|ش|شون|م)?|قرار\s+بده(?:ی|ید)?|ثبت\s+کن(?:ی|ید)?|اضافه\s+کن(?:ی|ید)?|\b(?:schedule|add|put|book)\b)|(?:بذار(?:ی|ید|ش|شون|م)?|بزار(?:ی|ید|ش|شون|م)?|بگذار(?:ی|ید|ش|شون|م)?|قرار\s+بده(?:ی|ید)?|ثبت\s+کن(?:ی|ید)?|اضافه\s+کن(?:ی|ید)?|\b(?:schedule|add|put|book)\b)[^.!؟?]{0,45}(?:\b(?:breakfast|lunch|dinner|meal|snack)\b|ناهار|صبحانه|شام|میان.?وعده|وعده\s*غذایی))/iu.test(text);
  return (mentionsCalendar && calendarAction) || personalBlockAction || mealBlockAction;
}


export function extractCalendarBlockTitle(input: string): string | undefined {
  const text = preserveCaseNormalize(input);
  const lines = text.split(/\r?\n+/).map((line) => line.trim()).filter(Boolean);
  const meetingRequest = /(?:جلسه|ملاقات|قرار)\s*(?:دارم|بذار(?:ش|شون)?|بزار(?:ش|شون)?|بگذار(?:ش|شون)?|ثبت\s+کن(?:ی|ید)?|اضافه\s+کن(?:ی|ید)?)/iu;
  if (lines.some((line) => meetingRequest.test(line)) && isExplicitCalendarRequest(text)) return "جلسه";
  const patterns = [
    /(?:برنامه\s+)?(ناهار|صبحانه|شام|میان.?وعده|وعده\s+غذایی|lunch|breakfast|dinner|snack)\s*(?:بذار(?:ی|ید|ش|شون|م)?|بزار(?:ی|ید|ش|شون|م)?|بگذار(?:ی|ید|ش|شون|م)?|ثبت\s+کن(?:ی|ید)?|اضافه\s+کن(?:ی|ید)?|\b(?:schedule|add|put|book)\b)/iu,
    /(?:با\s*(?:موضوع|عنوان)|موضوع|عنوان|به\s*نام|به\s*اسم|اسم(?:ش)?)\s*[:：]?\s*["'«“]?(.+?)["'»”]?\s*(?=$|\s+(?:بذار|بزار|بگذار|ثبت\s+کن|اضافه\s+کن))/iu,
    /\b(?:put|add|schedule|place)\s+(.+?)\s+(?:on|in|to)\s+(?:my|the)?\s*calendar\b/iu,
    /(.+?)\s+(?:رو|را)\s*(?:بذار|بزار|بگذار|قرار\s+بده|ثبت\s+کن|اضافه\s+کن)(?:\s+دیگه)?\s*$/iu,
    /(?<![\p{L}\p{N}-])(?:ساعت\s*)?[0-9۰-۹٠-٩]{1,2}(?:[:.][0-9۰-۹٠-٩]{2})?\s*(?:am|pm|صبح|بامداد|ظهر|عصر|شب)?\s*(?:تا|الی|to|until|[-–—])\s*[0-9۰-۹٠-٩]{1,2}(?:[:.][0-9۰-۹٠-٩]{2})?\s*(?:am|pm|صبح|بامداد|ظهر|عصر|شب)?\s+(.+?)\s*(?:بذار(?:ی|ید|ش|شون|م)?|بزار(?:ی|ید|ش|شون|م)?|بگذار(?:ی|ید|ش|شون|م)?|ثبت\s+کن(?:ی|ید)?|اضافه\s+کن(?:ی|ید)?)\s*$/iu,
  ];
  for (const line of [...lines].reverse()) {
    for (const pattern of patterns) {
      const match = line.match(pattern);
      if (match?.[1]) {
        const title = cleanTitle(match[1])?.replace(/^(?:زمان|وقت|بازه|برنامه)\s+/u, "");
        if (title) return title;
      }
    }
  }
  return undefined;
}

/**
 * Attach a short day-part clarification to the latest ambiguous clock range.
 * This is only called when the user is answering the assistant's explicit
 * AM/PM question; it never invents a day-part from surrounding context.
 */
export function normalizeCalendarDayPartAnswer(answer: string): string | undefined {
  const value = normalizeDialogueText(answer).trim().replace(/[.!؟?،,]+$/u, "");
  const match = value.match(/^(?:(?:برای|بازه|این\s+بازه|منظورم|ترجیحا|ترجیحاً|آره|اره|بله)\s+)*(صبح|صبخ|بامداد|ظهر|بعد\s*از\s*ظهر|عصر|شب|morning|afternoon|evening|night)$/iu);
  if (!match) return undefined;
  const answerPart = match[1]!.replace(/\s+/gu, " ");
  return /^صبخ$/iu.test(answerPart) ? "صبح" : answerPart.replace(/بعدازظهر/iu, "بعد از ظهر");
}

export function applyCalendarDayPartClarification(input: string, answer: string): string {
  const dayPart = normalizeCalendarDayPartAnswer(answer);
  if (!dayPart) return input;
  const normalizedInput = preserveCaseNormalize(input);

  const dayPartPattern = "(?:morning|afternoon|evening|night|صبح|بامداد|ظهر|بعد\\s*از\\s*ظهر|عصر|شب)";
  const rangePattern = new RegExp(
    `(?<![\\p{L}\\p{N}-])([0-9۰-۹٠-٩]{1,2})(?:[:.]([0-9۰-۹٠-٩]{2}))?\\s*(am|pm)?\\s*(${dayPartPattern})?\\s*(?:to|until|تا|الی|[-–—])\\s*([0-9۰-۹٠-٩]{1,2})(?:[:.]([0-9۰-۹٠-٩]{2}))?\\s*(am|pm)?\\s*(${dayPartPattern})?(?![\\p{L}\\p{N}])`,
    "giu",
  );
  const matches = [...normalizedInput.matchAll(rangePattern)];
  const match = matches.at(-1);
  if (!match || match.index === undefined) return input;

  // If the range already has an explicit marker, the user's latest answer
  // should not silently overwrite it.
  if ((match[2] && match[6]) || match[3] || match[4] || match[7] || match[8]) return input;

  const start = `${match[1]}${match[2] ? `:${match[2]}` : ""} ${dayPart}`;
  const end = `${match[5]}${match[6] ? `:${match[6]}` : ""} ${dayPart}`;
  const replacement = `${start} تا ${end}`;
  return `${normalizedInput.slice(0, match.index)}${replacement}${normalizedInput.slice(match.index + match[0].length)}`;
}

export function containsTimeRange(input: string): boolean {
  const text = normalizeDialogueText(input);
  const dayPart = "(?:morning|afternoon|evening|night|صبح|بامداد|ظهر|بعد\\s*از\\s*ظهر|عصر|شب)";
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}-])\\d{1,2}(?:[:.]\\d{2})?\\s*(?:am|pm)?\\s*${dayPart}?\\s*(?:to|until|تا|الی|[-–—])\\s*\\d{1,2}(?:[:.]\\d{2})?\\s*(?:am|pm)?\\s*${dayPart}?(?![\\p{L}\\p{N}])`, "iu");
  const hasTimeContext = /(?:ساعت|از\s*ساعت|\b(?:at|from|between|today|tomorrow|tonight|am|pm)\b|امروز|فردا|پس\s*فردا|امشب|صبح|بامداد|ظهر|عصر|شب)/iu.test(text);
  const hasExplicitClock = /\d{1,2}[:.]\d{2}/u.test(text);
  return pattern.test(text) && (hasTimeContext || hasExplicitClock);
}

export function parseCalendarWindow(
  input: string,
  now: Date,
  timezone: string,
  fallbackDate?: Date,
): { startsAt: Date; endsAt: Date } | { clarification: string } | null {
  const value = normalizeDialogueText(input);
  const dayPart = "(?:morning|afternoon|evening|night|صبح|بامداد|ظهر|بعد\\s*از\\s*ظهر|عصر|شب)";
  const rangePattern = new RegExp(
    `(?<![\\p{L}\\p{N}-])(\\d{1,2})(?:[:.](\\d{2}))?\\s*(am|pm)?\\s*(${dayPart})?\\s*(?:to|until|تا|الی|[-–—])\\s*(\\d{1,2})(?:[:.](\\d{2}))?\\s*(am|pm)?\\s*(${dayPart})?(?![\\p{L}\\p{N}])`,
    "giu",
  );
  const match = [...value.matchAll(rangePattern)].at(-1);
  if (!match) return null;

  const startHourRaw = Number(match[1]);
  const startMinute = Number(match[2] ?? 0);
  const startMeridiemRaw = match[3]?.toLowerCase();
  const startDayPartRaw = match[4]?.toLowerCase();
  const endHourRaw = Number(match[5]);
  const endMinute = Number(match[6] ?? 0);
  const endMeridiemRaw = match[7]?.toLowerCase();
  const endDayPartRaw = match[8]?.toLowerCase();
  const startMeridiem = startMeridiemRaw ?? endMeridiemRaw;
  const endMeridiem = endMeridiemRaw ?? startMeridiemRaw;
  const startDayPart = startDayPartRaw ?? endDayPartRaw;
  const endDayPart = endDayPartRaw ?? startDayPartRaw;
  const fullClockRange = Boolean(match[2] && match[6]);
  const explicit24HourRange = fullClockRange || startHourRaw > 12 || endHourRaw > 12;
  const isMorning = (part?: string) => Boolean(part && /^(?:morning|صبح|بامداد)$/iu.test(part.trim()));
  const isNoon = (part?: string) => Boolean(part && /^(?:noon|ظهر)$/iu.test(part.trim()));
  const isAfternoonOrEvening = (part?: string) => Boolean(part && /^(?:afternoon|evening|night|بعد\s*از\s*ظهر|عصر|شب)$/iu.test(part.trim()));
  const to24Hour = (hour: number, meridiem: string | undefined, part: string | undefined): number | null => {
    if (meridiem === "am") return hour === 12 ? 0 : hour;
    if (meridiem === "pm") return hour === 12 ? 12 : hour + 12;
    if (isMorning(part)) return hour === 12 ? 0 : hour;
    if (isAfternoonOrEvening(part)) return hour >= 1 && hour <= 11 ? hour + 12 : hour;
    // In colloquial Persian, a 1–5 clock range followed by «ظهر» commonly
    // means the afternoon hour (e.g. ۳ تا ۴ ظهر => 15:00–16:00). Later ranges
    // such as ۶ تا ۷ ظهر remain ambiguous and are explicitly clarified.
    if (isNoon(part)) return hour === 12 ? 12 : hour >= 1 && hour <= 5 ? hour + 12 : null;
    if (hour > 12) return hour;
    if (explicit24HourRange) return hour;
    return null;
  };

  const startHour = to24Hour(startHourRaw, startMeridiem, startDayPart);
  let endHour = to24Hour(endHourRaw, endMeridiem, endDayPart);
  if (startHour === null || endHour === null) {
    const noonConflict = isNoon(startDayPart) || isNoon(endDayPart);
    return {
      clarification: noonConflict
        ? "ساعت «ظهر» با این بازه مبهم است. منظورت ۶ تا ۷ عصر (۱۸:۰۰ تا ۱۹:۰۰) است یا ۱۲:۰۰ تا ۱۳:۰۰؟"
        : "این بازه هنوز صبح/بعدازظهر مشخصی ندارد. لطفاً ساعت را به قالب ۲۴ساعته بنویس؛ مثلاً ۱۸:۰۰ تا ۱۹:۰۰.",
    };
  }

  const endHasExplicitPart = Boolean(endDayPartRaw || endMeridiemRaw);
  const startIsNight = isAfternoonOrEvening(startDayPart) && /(?:night|شب)/iu.test(startDayPart ?? "");
  if (!endHasExplicitPart && startIsNight && endHourRaw <= startHourRaw && endHourRaw <= 11) {
    return { clarification: "این بازه از نیمه‌شب عبور می‌کند. لطفاً زمان را در دو روز جداگانه ثبت کن یا بازه‌ای در یک روز مشخص بده." };
  }
  if (!endHasExplicitPart && startMeridiemRaw === "pm" && endHourRaw <= startHourRaw && endHourRaw <= 11) {
    return { clarification: "این بازه از نیمه‌شب عبور می‌کند. لطفاً زمان را در دو روز جداگانه ثبت کن یا بازه‌ای در یک روز مشخص بده." };
  }
  if (isNoon(startDayPart) && startHourRaw === 12 && endHourRaw >= 1 && endHourRaw <= 11 && !endDayPartRaw && !endMeridiemRaw) {
    endHour = endHourRaw + 12;
  }
  if (endHour <= startHour && !startMeridiemRaw && !endMeridiemRaw && !startDayPartRaw && !endDayPartRaw && startHourRaw <= 12) {
    return { clarification: "برای جلوگیری از اشتباه، لطفاً ساعت شروع و پایان را با قالب ۲۴ساعته مشخص کن؛ مثلاً ۱۲:۰۰ تا ۱۳:۰۰." };
  }
  if (startHour > 23 || endHour > 23 || startMinute > 59 || endMinute > 59) return null;
  if (endHour <= startHour) {
    return { clarification: "پایان بازه باید بعد از شروع و در همان روز تقویمی باشد. لطفاً ساعت پایان را دوباره مشخص کن." };
  }

  let dateParts = fallbackDate ? localDate(fallbackDate, timezone) : localDate(now, timezone);
  const dateReferencePattern = /(20\d{2}-\d{2}-\d{2}|\bday after tomorrow\b|\btomorrow\b|\btoday\b|پس\s*فردا|فردا|امروز|\b(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b|سه\s*شنبه|یکشنبه|دوشنبه|چهارشنبه|پنجشنبه|جمعه|شنبه)/giu;
  const dateReferences = [...value.matchAll(dateReferencePattern)];
  const lastDateReference = dateReferences.at(-1)?.[1];
  const weekdayIndexes: Record<string, number> = {
    sunday: 0, یکشنبه: 0,
    monday: 1, دوشنبه: 1,
    tuesday: 2, "سه شنبه": 2,
    wednesday: 3, چهارشنبه: 3,
    thursday: 4, پنجشنبه: 4,
    friday: 5, جمعه: 5,
    saturday: 6, شنبه: 6,
  };
  const weekdayReference = lastDateReference?.toLocaleLowerCase();
  const explicitWeekday = weekdayReference !== undefined && weekdayIndexes[weekdayReference] !== undefined;
  if (lastDateReference && /^20\d{2}-/u.test(lastDateReference)) {
    const [year, month, day] = lastDateReference.split("-").map(Number) as [number, number, number];
    dateParts = { year, month, day, weekday: new Date(Date.UTC(year, month - 1, day)).getUTCDay() };
  } else if (lastDateReference && /(?:day after tomorrow|پس\s*فردا)/iu.test(lastDateReference)) {
    dateParts = addDays(localDate(now, timezone), 2);
  } else if (lastDateReference && /(?:tomorrow|فردا)/iu.test(lastDateReference)) {
    dateParts = addDays(localDate(now, timezone), 1);
  } else if (lastDateReference && /(?:today|امروز)/iu.test(lastDateReference)) {
    dateParts = localDate(now, timezone);
  } else if (explicitWeekday && weekdayReference) {
    const current = localDate(now, timezone);
    const nextWeekRequested = /(?:\bnext\s+week\b|هفته\s*(?:بعد|دیگه|آینده)|هفتهٔ\s*(?:بعد|دیگه|آینده))/iu.test(value);
    const daysAhead = (weekdayIndexes[weekdayReference]! - current.weekday + 7) % 7
      + (nextWeekRequested ? 7 : 0);
    dateParts = addDays(current, daysAhead);
  } else if (!fallbackDate) {
    return { clarification: "برای ثبت در تقویم، روز موردنظر را هم مشخص کن؛ مثلاً امروز یا فردا." };
  }

  let startsAt = zonedTimeToUtc({ year: dateParts.year, month: dateParts.month, day: dateParts.day, hour: startHour, minute: startMinute }, timezone);
  let endsAt = zonedTimeToUtc({ year: dateParts.year, month: dateParts.month, day: dateParts.day, hour: endHour, minute: endMinute }, timezone);
  // A weekday that is today means today if the requested time is still ahead;
  // otherwise it refers to the next occurrence, not a past calendar slot.
  if (explicitWeekday && dateParts.weekday === localDate(now, timezone).weekday && startsAt <= now) {
    dateParts = addDays(dateParts, 7);
    startsAt = zonedTimeToUtc({ year: dateParts.year, month: dateParts.month, day: dateParts.day, hour: startHour, minute: startMinute }, timezone);
    endsAt = zonedTimeToUtc({ year: dateParts.year, month: dateParts.month, day: dateParts.day, hour: endHour, minute: endMinute }, timezone);
  }
  if (endsAt <= startsAt || toLocalIsoDate(startsAt, timezone) !== toLocalIsoDate(new Date(endsAt.getTime() - 1), timezone)) {
    return { clarification: "این بازه باید در یک روز تقویمی و با پایان بعد از شروع باشد. لطفاً زمان را دوباره مشخص کن." };
  }
  return { startsAt, endsAt };
}

export function parseDateOnlyDueAt(input: string, now: Date, timezone: string): Date | undefined {
  const text = normalizeDialogueText(input);
  const current = localDate(now, timezone);
  const references = [...text.matchAll(/(20\d{2}-\d{2}-\d{2}|\bday after tomorrow\b|\btomorrow\b|\btoday\b|پس\s*فردا|فردا|امروز)/giu)];
  const latest = references.at(-1)?.[1];
  let date = latest && /^20\d{2}-/u.test(latest)
    ? { year: Number(latest.slice(0, 4)), month: Number(latest.slice(5, 7)), day: Number(latest.slice(8, 10)) }
    : latest && /(?:\bday after tomorrow\b|پس\s*فردا)/iu.test(latest)
      ? addDays(current, 2)
      : latest && /(?:\btomorrow\b|فردا)/iu.test(latest)
        ? addDays(current, 1)
        : latest && /(?:\btoday\b|امروز)/iu.test(latest)
          ? current
          : undefined;
  if (!date) return undefined;
  // Date-only tasks are due at the end of the user's local day. No calendar
  // block is inferred unless the user supplied an exact time range.
  return zonedTimeToUtc({ ...date, hour: 23, minute: 59 }, timezone);
}

export type CalendarMutationKind = "move" | "delete";

export function detectCalendarMutationKind(input: string): CalendarMutationKind | undefined {
  const text = normalizeDialogueText(input);
  const move = /(?:\b(?:move|reschedule|shift|change|update)\b.{0,70}\b(?:calendar|event|block|it|this|that)\b|\b(?:move|reschedule|shift)\s+(?:it|this|that)\b|از\s*(?:توی\s*)?تقویم.{0,55}(?:حذف|پاک|بردار|لغو).{0,55}(?:بذار|بزار|بگذار|منتقل|جابه)|(?:منتقل\s+کن|جابه.?جا\s+کن|ببرش?|تغییر\s+بده|ویرایش\s+کن).{0,55}(?:تقویم|فردا|پس\s*فردا|رویداد|قرار|20\d{2}-\d{2}-\d{2})|(?:بذار|بزار|بگذار)(?:ش|ش\s*رو|شون).{0,20}(?:برای|به)\s*(?:پس\s*فردا|فردا|امروز|20\d{2}-\d{2}-\d{2}))/iu.test(text);
  if (move) return "move";
  const deletion = /(?:\b(?:delete|remove|cancel)\b.{0,55}\b(?:from|off)\s+(?:the|my)\s+calendar\b|از\s*(?:توی\s*)?تقویم.{0,55}(?:حذف|پاک|بردار|لغو)|(?:رویداد|برنامه|بلوک).{0,45}(?:از\s*)?تقویم.{0,30}(?:حذف|پاک|بردار))/iu.test(text);
  return deletion ? "delete" : undefined;
}
