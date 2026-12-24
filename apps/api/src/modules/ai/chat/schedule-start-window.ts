import { addDays, localDate } from "../../../common/utils/time.js";
import { normalizeDialogueText } from "../dialogue-intelligence.js";
import { classifyUtteranceClauses, type UtteranceClauseRole } from "../user-utterance.js";

const isoLocalDate = (date: { year: number; month: number; day: number }) =>
  `${date.year}-${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}`;

/** Public proposals accept `startAfterDays` in 0..30, so the start window is bounded by the same value. */
export const MAX_SCHEDULE_START_OFFSET_DAYS = 30;

export type ScheduleClarificationReason =
  | "invalid_date"
  | "date_in_past"
  | "beyond_horizon"
  | "unsupported_date"
  | "negated_date_scope"
  | "ambiguous_date_scope"
  | "invalid_duration"
  | "inverted_range"
  | "ambiguous_duration";

export type ScheduleStartScope =
  | {
    kind: "resolved";
    startAfterDays: number;
    source: "relative" | "weekday" | "iso_date" | "offset_days";
    text: string;
    /** Explicit planning duration in whole local days, when the user stated one. */
    durationDays?: number;
    /** Explicit end of the requested window in local-day offset, when stated. */
    endAfterDays?: number;
  }
  | { kind: "none"; durationDays?: number }
  | {
    kind: "clarification";
    reason: ScheduleClarificationReason;
    message: string;
    messageEn: string;
  };

/**
 * Role of a temporal expression inside one clause.
 *
 * - `start`   — the day the user wants planning to begin («از فردا بچین», «starting tomorrow»);
 * - `deadline` — a bound the work must fit inside («تا جمعه», «due Friday»);
 * - `source`  — a filter on which records to schedule («کارهای دیروزمو»);
 * - `ignored` — a read-only, negated, hypothetical or quoted mention.
 */
type TemporalRole = "start" | "deadline" | "source" | "ignored" | "bare";

type TemporalKind =
  | { kind: "offsetDays"; days: number }
  | { kind: "weekday"; weekday: number }
  | { kind: "isoDate"; year: number; month: number; day: number }
  | { kind: "unsupportedCalendar" };

type TemporalToken = {
  index: number;
  end: number;
  text: string;
  kind: TemporalKind;
  role: TemporalRole;
  clauseRole: UtteranceClauseRole;
  clauseText: string;
};

const PERSIAN_WEEKDAYS: Array<{ pattern: string; weekday: number }> = [
  { pattern: "یک\\s*شنبه", weekday: 0 },
  { pattern: "دو\\s*شنبه", weekday: 1 },
  { pattern: "سه\\s*شنبه", weekday: 2 },
  { pattern: "چهار\\s*شنبه", weekday: 3 },
  { pattern: "پنج\\s*شنبه", weekday: 4 },
  { pattern: "جمعه", weekday: 5 },
  { pattern: "شنبه", weekday: 6 },
];

const ENGLISH_WEEKDAYS: Array<{ pattern: string; weekday: number }> = [
  { pattern: "sunday", weekday: 0 },
  { pattern: "monday", weekday: 1 },
  { pattern: "tuesday", weekday: 2 },
  { pattern: "wednesday", weekday: 3 },
  { pattern: "thursday", weekday: 4 },
  { pattern: "friday", weekday: 5 },
  { pattern: "saturday", weekday: 6 },
];

const WEEKDAY_SOURCE: Array<{ pattern: string; weekday: number }> = [...PERSIAN_WEEKDAYS, ...ENGLISH_WEEKDAYS];

const WEEKDAY_PATTERN = new RegExp(WEEKDAY_SOURCE.map((entry) => `(?:${entry.pattern})`).join("|"), "giu");
const WEEKDAY_AT_START = new Map(
  WEEKDAY_SOURCE.map((entry) => [entry.pattern, new RegExp(`^(?:${entry.pattern})$`, "u")] as const),
);

// Longest alternative first: «پس فردا» must win over «فردا».
const RELATIVE_DAY_PATTERN = new RegExp(
  ["پس\\s*فردا", "day\\s+after\\s+tomorrow", "امروز", "فردا", "دیروز", "tomorrow", "today", "tonight", "yesterday"]
    .map((pattern) => `(?:${pattern})`)
    .join("|"),
  "giu",
);

const DATE_PATTERN = /(\d{4})[/\-.](\d{1,2})[/\-.](\d{1,2})/gu;
const UNSUPPORTED_CALENDAR_PATTERN = /(?:1[34]\d{2}[/\-.]\d{1,2}[/\-.]\d{1,2}|\d{1,2}[/\-.]\d{1,2}[/\-.]1[34]\d{2})/gu;

/**
 * Numeric tokens are read as a whole: 1001 is not 001, and -2 or 1.5 are unusable
 * values rather than 2 or 5. Sources are taken from regex literals so the
 * backslashes survive composition.
 */
const NUMBER_SOURCE = /(-?\d+(?:[.,]\d+)?)/.source;
const numberStartsMidToken = /[\p{L}\p{N}.,\-]/u;

/** Persian word numbers that commonly appear in a planning window («برای سه روز»). */
/** Numeric value of a day count written with Latin/Persian/Arabic digits or a Persian word. */
function toDayCount(raw: string): number {
  const text = raw.trim();
  if (/^[0-9.,-]+$/u.test(text)) return Number(text.replace(",", "."));
  return FA_WORD_DAYS[text] ?? Number.NaN;
}

const FA_WORD_DAYS: Record<string, number> = {
  "یک": 1, "دو": 2, "سه": 3, "چهار": 4, "پنج": 5, "شش": 6, "شیش": 6, "هفت": 7, "هشت": 8, "نه": 9,
  "ده": 10, "یازده": 11, "دوازده": 12, "سیزده": 13, "چهارده": 14, "پانزده": 15, "شانزده": 16,
  "هفده": 17, "هجده": 18, "نوزده": 19, "بیست": 20, "سی": 30,
};
const FA_WORD_SOURCE = Object.keys(FA_WORD_DAYS).sort((left, right) => right.length - left.length).join("|");

/** «20 روز دیگه», «in 20 days», «20 days from now» — an explicit day offset. */
const OFFSET_DAYS_PATTERNS: RegExp[] = [
  // «پنج روز دیگه» — the same offset expressed with a Persian word number.
  new RegExp("(" + FA_WORD_SOURCE + ")\\s*روز(?:ی)?\\s*(?:دیگه|دیگر|بعد|بعدتر)", "gu"),
  new RegExp(NUMBER_SOURCE + /\s*روز(?:ی)?\s*(?:دیگه|دیگر|بعد|بعدتر)/.source, "gu"),
  new RegExp(/(?:in|after|within)\s+/.source + NUMBER_SOURCE + /\s+days?/.source, "giu"),
  new RegExp(NUMBER_SOURCE + /\s+days?\s+(?:from\s+now|later|from\s+today|ahead)/.source, "giu"),
];

/** Number of whole local days a stated duration covers («به مدت 14 روز», «for 14 days»). */
const DURATION_PATTERNS: RegExp[] = [
  new RegExp(/(?:به\s*مدت|مدت|بمدت)\s*/.source + NUMBER_SOURCE + /\s*(?:روز|روزه|هفته|ساعت)?/.source, "gu"),
  // «برای سه روز», «برای ۳ روز» — a planning window, not an offset («برای ۳ روز دیگه» is).
  new RegExp(/(?:برای|براى)\s*/.source + NUMBER_SOURCE + /\s*(?:روز|روزه|هفته)(?!\s*(?:دیگه|دیگر|بعد|بعدتر|later|from\s+now))/.source, "gu"),
  new RegExp("(?:برای|براى|به\\s*مدت|مدت)\\s*(" + FA_WORD_SOURCE + ")\\s*(?:روز|روزه|هفته)(?!\\s*(?:دیگه|دیگر|بعد|بعدتر|later|from\\s+now))", "gu"),
  new RegExp(/(?:for|lasting|duration\s+of)\s+/.source + NUMBER_SOURCE + /\s*(?:days?|weeks?)/.source, "giu"),
  new RegExp(NUMBER_SOURCE + /[- ]days?\s+(?:plan|window|schedule)/.source, "giu"),
];

const DURATION_HOURS_PATTERN = /(?:به\s*مدت|مدت)\s*(\d{1,3})\s*ساعت/gu;
const DURATION_WEEKS_PATTERN = /(?:به\s*مدت|مدت|for|lasting)\s*(\d{1,3})\s*(?:هفته|weeks?)/giu;

/** Read-only / planning verbs and the role markers. */
/** Verbs that only read state: their dates never set the planning start. */
const READ_ONLY_VERB = /(?:\b(?:show|list|report|tell|display|review|check|see|what(?:'s| is| are))\b|گزارش\s*(?:بده|بدید|بدهید)|نشون\s*(?:بده|بدید)|نشان\s*(?:بده|بدید)|نمایش\s*(?:بده|بدید)|ببینم|بگو(?:ید)?|لیست\s*کن|چک\s*کن)/iu;

/** Verbs that actually plan or move work. */
const WRITE_SCHEDULE_VERB = /(?:\b(?:schedule|plan|replan|reschedule|organize|arrange|block|move|book|put|start)\b|بچین(?:ی|ید|م)?|بذار(?:ی|ید|م)?|بزار(?:ی|ید|م)?|بگذار(?:ی|ید|م)?|شروع\s*کن(?:ی|ید|م)?|وقت\s*(?:بذار|بزار|بگذار)|زمان.?بندی\s*کن|برنامه.?ریزی\s*کن|جابه.?جا\s*کن|منتقل\s*کن)/iu;

/** A start marker immediately before a temporal expression. */
const START_MARKER = /(?:^|[\s،,(])(?:از|starting(?:\s+from|\s+at)?|start(?:ing)?\s+(?:from|on)|from)\s*$/iu;
/** A deadline/end marker immediately before a temporal expression. */
const DEADLINE_MARKER = /(?:^|[\s،,(])(?:تا|تا\s+آخر|قبل\s+از|پایان|deadline|due|by|until|before|till|through)\s*$/iu;
/** A task-noun immediately before a date turns it into a source filter («کارهای دیروزمو»). */
const SOURCE_NOUN = /(?:^|[\s،,(])(?:کارهای|کارها|تسک‌?های|تسکها|وظایف)\s*$/iu;
/** A possessive clitic glued to a date («امروزمو»، «دیروزم») marks a source filter too. */
const POSSESSIVE_SUFFIX = /^(?:مو|م|مون|هایم|هام)(?![\p{L}\p{N}])/iu;

function relativeDayOffset(term: string): number {
  const value = normalizeDialogueText(term).replace(/\s+/gu, " ").trim();
  // «پسفردا», «پس‌فردا» and «پس فردا» are the same word: compare the Persian
  // forms without their optional space instead of demanding one spelling.
  const compact = value.replace(/\s+/gu, "");
  if (/^(?:today|tonight)$/u.test(value) || compact === "امروز") return 0;
  if (/^tomorrow$/u.test(value) || compact === "فردا") return 1;
  if (/^day\s+after\s+tomorrow$/u.test(value) || compact === "پسفردا") return 2;
  // yesterday / دیروز: an explicit but unusable (past) start date.
  return -1;
}

function weekdayValue(term: string): number | null {
  const value = normalizeDialogueText(term).replace(/\s+/gu, " ").trim();
  for (const [pattern, test] of WEEKDAY_AT_START) {
    if (test.test(value)) return WEEKDAY_SOURCE.find((entry) => entry.pattern === pattern)?.weekday ?? null;
  }
  return null;
}

function weekdayOffset(weekday: number, timezone: string, now: Date): number {
  const today = localDate(now, timezone);
  return (weekday - today.weekday + 7) % 7;
}

/** Strict Gregorian validation: 2027-02-30 is impossible, never rolled into March. */
function isValidGregorianDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const resolved = new Date(Date.UTC(year, month - 1, day));
  return resolved.getUTCFullYear() === year
    && resolved.getUTCMonth() + 1 === month
    && resolved.getUTCDate() === day;
}

function calendarDayOffset(
  parts: { year: number; month: number; day: number },
  timezone: string,
  now: Date,
): number | null {
  const { year, month, day } = parts;
  if (!isValidGregorianDate(year, month, day)) return null;
  const today = localDate(now, timezone);
  const todayUtc = Date.UTC(today.year, today.month - 1, today.day);
  return Math.round((Date.UTC(year, month - 1, day) - todayUtc) / 86_400_000);
}

function maskSpans(text: string, spans: Array<{ index: number; end: number }>): string {
  if (!spans.length) return text;
  const chars = [...text];
  for (const span of spans) {
    for (let cursor = span.index; cursor < span.end && cursor < chars.length; cursor++) chars[cursor] = " ";
  }
  return chars.join("");
}

/**
 * Read the planning duration and mask its number so a duration can never be
 * mistaken for a start offset («از ۲۰ روز دیگه به مدت ۱۴ روز»).
 */
function readDurationDays(clause: string): { durationDays: number | null; invalid: boolean; masked: string } {
  const read = collectDurationMentions(clause);
  let durationDays: number | null = null;
  for (const mention of read.mentions) {
    durationDays = durationDays === null ? mention.value : Math.max(durationDays, mention.value);
  }
  return { durationDays, invalid: read.invalid, masked: read.masked };
}

/**
 * Every explicit «به مدت N روز/هفته» / «for N days» in one clause. Two different
 * values are a conflict (or an alternative), never a reason to pick the bigger one.
 */
function collectDurationMentions(clause: string): {
  mentions: Array<{ value: number; index: number; end: number }>;
  invalid: boolean;
  masked: string;
} {
  const mentions: Array<{ value: number; index: number; end: number }> = [];
  let invalid = false;
  const spans: Array<{ index: number; end: number }> = [];

  // Only an explicit «به مدت / for» phrase states a planning duration; a bare
  // «3 روز» elsewhere may be an offset or a block length.
  const explicit = DURATION_PATTERNS;
  for (const pattern of explicit) {
    for (const match of clause.matchAll(pattern)) {
      if (match.index > 0 && numberStartsMidToken.test(clause[match.index - 1]!)) continue;
      const raw = match[1] ?? match[0];
      const value = toDayCount(raw);
      const text = match[0];
      spans.push({ index: match.index, end: match.index + text.length });
      const isHours = /ساعت/u.test(text);
      const isWeeks = /هفته|weeks?/iu.test(text);
      if (isHours) continue;
      const unitDays = isWeeks ? 7 : 1;
      if (!Number.isInteger(value) || value <= 0) {
        invalid = true;
        continue;
      }
      mentions.push({ index: match.index, end: match.index + text.length, value: value * unitDays });
    }
  }
  for (const pattern of [DURATION_HOURS_PATTERN, DURATION_WEEKS_PATTERN]) {
    for (const match of clause.matchAll(new RegExp(pattern.source, "giu"))) {
      spans.push({ index: match.index, end: match.index + match[0].length });
    }
  }
  return { mentions, invalid, masked: maskSpans(clause, spans) };
}

/** «tomorrow's schedule» / «the schedule» name an object, they do not plan anything. */
const SCHEDULE_NOUN_PHRASE = /(?:\b[\p{L}\p{N}]+'s\s+schedule\b|\b(?:the|a|an|my|our|their|his|her|this|that|next|daily|weekly)\s+schedule\b)/giu;

function withoutScheduleNoun(clause: string): string {
  return clause.replace(new RegExp(SCHEDULE_NOUN_PHRASE.source, "giu"), " ");
}

function isReadOnlyClause(clause: string, role: UtteranceClauseRole): boolean {
  if (role === "read" || role === "negated" || role === "advice" || role === "hypothetical" || role === "metalinguistic") {
    return true;
  }
  return READ_ONLY_VERB.test(clause) && !WRITE_SCHEDULE_VERB.test(withoutScheduleNoun(clause));
}

/** «فردا یا پس فردا» offers two days: asking is safer than picking one. */
const ALTERNATIVE_MARKER = /(?:\bor\b|(?:^|\s)یا(?:\s|$))/u;

/** «نه،» / «no,» / «actually» / «ببخشید» restate the duration instead of adding one. */
const EXPLICIT_CORRECTION = /(?:^|[\s،,])(?:نه(?!\s*(?:روز|روزه|هفته))|ببخشید|منظورم(?:\s+اینه)?|no(?!\s+(?:days?|weeks?))|rather|actually|i\s+mean)(?:[\s،,]+)/iu;

/** Marks "two durations were stated" without inventing a value for them. */
const CONFLICTING_DURATION = -1;

function applyExplicitCorrection(text: string): string {
  // An explicit correction keeps the start and replaces only the value it corrects:
  // «از فردا به مدت ۳ روز، نه، ۵ روز» plans from tomorrow for five days.
  const marker = EXPLICIT_CORRECTION.exec(text);
  if (!marker) return text;
  const before = text.slice(0, marker.index);
  const after = text.slice(marker.index + marker[0].length);
  if (!/[\p{L}\p{N}]/u.test(after)) return text;
  const corrected = String(after).match(new RegExp(NUMBER_SOURCE + /\s*(?:روز|روزه|هفته|days?|weeks?)/.source, "iu"));
  let kept = before;
  if (corrected) {
    // Drop the duration the user just replaced, keep everything else in that part.
    kept = before.replace(DURATION_PATTERNS[0]!, " ");
    kept = kept.replace(/(?:به\s*مدت|مدت|for)\s*/giu, " ");
    const value = corrected[0].trim();
    return `${kept} به مدت ${value} ${after}`;
  }
  return `${kept} ${after}`;
}

/**
 * The single duration of the request, `null` when none is stated, or the conflict
 * marker when the user stated several different ones without choosing («۳ روز یا
 * ۵ روز»). The larger value is never selected silently.
 */
function pickDurationDays(
  mentions: Array<{ value: number; clauseIndex: number; index: number; end: number }>,
  clauses: Array<{ text: string }>,
): number | null {
  if (mentions.length === 0) return null;
  const distinct = new Set(mentions.map((mention) => mention.value));
  if (distinct.size === 1) return mentions[0]!.value;
  // An alternative inside one clause («۳ روز یا ۵ روز») is a question, not data.
  const ordered = [...mentions].sort((left, right) => left.clauseIndex - right.clauseIndex || left.index - right.index);
  for (let index = 1; index < ordered.length; index += 1) {
    const previous = ordered[index - 1]!;
    const current = ordered[index]!;
    const between = previous.clauseIndex === current.clauseIndex
      ? clauses[current.clauseIndex]!.text.slice(previous.end, current.index)
      : clauses.slice(previous.clauseIndex, current.clauseIndex + 1).map((clause) => clause.text).join(" ");
    if (current.value !== previous.value && !ALTERNATIVE_MARKER.test(between) && !/[,،]/.test(between)) {
      // Two unrelated durations: still a conflict, never a silent maximum.
      return CONFLICTING_DURATION;
    }
  }
  return CONFLICTING_DURATION;
}

function roleForToken(clause: string, token: { index: number; end: number }, clauseRole: UtteranceClauseRole): TemporalRole {
  if (isReadOnlyClause(clause, clauseRole)) return "ignored";
  const prefix = clause.slice(0, token.index);
  // «قبل از جمعه» ends with «از» too, so the deadline marker must win first.
  if (DEADLINE_MARKER.test(prefix)) return "deadline";
  if (START_MARKER.test(prefix)) return "start";
  if (SOURCE_NOUN.test(prefix)) return "source";
  const suffix = clause.slice(token.end);
  if (POSSESSIVE_SUFFIX.test(suffix) && SOURCE_NOUN.test(prefix)) return "source";
  return "bare";
}

function collectTokens(clause: string, clauseRole: UtteranceClauseRole): TemporalToken[] {
  const { masked } = readDurationDays(clause);
  const tokens: TemporalToken[] = [];
  const claimed: Array<{ index: number; end: number }> = [];

  const push = (
    index: number,
    end: number,
    text: string,
    kind: TemporalKind,
  ) => {
    if (claimed.some((span) => index < span.end && end > span.index)) return;
    claimed.push({ index, end });
    tokens.push({
      index,
      end,
      text,
      kind,
      role: roleForToken(clause, { index, end }, clauseRole),
      clauseRole,
      clauseText: clause,
    });
  };

  for (const match of masked.matchAll(new RegExp(UNSUPPORTED_CALENDAR_PATTERN.source, "gu"))) {
    push(match.index, match.index + match[0].length, match[0], { kind: "unsupportedCalendar" });
  }
  for (const match of masked.matchAll(new RegExp(DATE_PATTERN.source, "gu"))) {
    push(match.index, match.index + match[0].length, match[0], {
      kind: "isoDate",
      year: Number(match[1]),
      month: Number(match[2]),
      day: Number(match[3]),
    });
  }
  for (const pattern of OFFSET_DAYS_PATTERNS) {
    for (const match of masked.matchAll(new RegExp(pattern.source, "giu"))) {
      if (match.index > 0 && numberStartsMidToken.test(masked[match.index - 1]!)) continue;
      const raw = match[1]!.replace(",", ".");
      push(match.index, match.index + match[0].length, match[0], { kind: "offsetDays", days: toDayCount(raw) });
    }
  }
  for (const match of masked.matchAll(new RegExp(RELATIVE_DAY_PATTERN.source, "giu"))) {
    const days = relativeDayOffset(match[0]);
    if (days >= 0) {
      push(match.index, match.index + match[0].length, match[0], { kind: "offsetDays", days });
    } else {
      // yesterday / دیروز is an explicit but unusable start reference.
      push(match.index, match.index + match[0].length, match[0], { kind: "offsetDays", days: -1 });
    }
  }
  for (const match of masked.matchAll(new RegExp(WEEKDAY_PATTERN.source, "giu"))) {
    const weekday = weekdayValue(match[0]);
    if (weekday === null) continue;
    push(match.index, match.index + match[0].length, match[0], { kind: "weekday", weekday });
  }
  tokens.sort((left, right) => left.index - right.index);
  return tokens;
}

function clarification(
  reason: ScheduleClarificationReason,
  message: string,
  messageEn: string,
): ScheduleStartScope {
  return { kind: "clarification", reason, message, messageEn };
}

function validateToken(
  token: TemporalToken,
  timezone: string,
  now: Date,
  durationDays: number | null,
): ScheduleStartScope {
  if (token.kind.kind === "unsupportedCalendar") {
    return clarification(
      "unsupported_date",
      `«${token.text}» یک تاریخ تقویم پشتیبانی‌شده نیست؛ تاریخ شروع را میلادی (مثل 2026-12-31) یا نسبی (مثل «فردا») بگویید.`,
      `"${token.text}" is not a supported calendar date. Give the start as a Gregorian date (for example 2026-12-31) or a relative day such as "tomorrow".`,
    );
  }
  let offset: number | null = null;
  let source: "relative" | "weekday" | "iso_date" | "offset_days" = "relative";
  if (token.kind.kind === "isoDate") {
    offset = calendarDayOffset(token.kind, timezone, now);
    source = "iso_date";
    if (offset === null) {
      return clarification(
        "invalid_date",
        `تاریخ «${token.text}» در تقویم وجود ندارد؛ یک تاریخ معتبر بگویید.`,
        `"${token.text}" does not exist in the calendar. Which valid start date should I use?`,
      );
    }
  } else if (token.kind.kind === "weekday") {
    offset = weekdayOffset(token.kind.weekday, timezone, now);
    source = "weekday";
  } else {
    offset = token.kind.days;
    source = "offset_days";
    if (!Number.isInteger(offset)) {
      return clarification(
        "invalid_date",
        `«${token.text}» یک تعداد روز صحیح نیست؛ عدد درست بگویید.`,
        `"${token.text}" is not a whole number of days. Which whole number should I use?`,
      );
    }
  }
  if (offset < 0) {
    return clarification(
      "date_in_past",
      `«${token.text}» گذشته است؛ تاریخ شروع را در آینده بگویید.`,
      `"${token.text}" is in the past. Which future start date should I use?`,
    );
  }
  if (offset > MAX_SCHEDULE_START_OFFSET_DAYS) {
    return clarification(
      "beyond_horizon",
      `«${token.text}» بیرون از بازهٔ ${MAX_SCHEDULE_START_OFFSET_DAYS} روزهٔ برنامه‌ریزی است؛ تاریخ نزدیک‌تری بگویید.`,
      `"${token.text}" is beyond the ${MAX_SCHEDULE_START_OFFSET_DAYS}-day planning horizon. Which nearer start date should I use?`,
    );
  }
  // A stated duration must fit inside the horizon: the last planned local day is
  // start + duration - 1, so 20 + 14 - 1 = 33 exceeds the 30-day window.
  if (durationDays !== null && offset + durationDays - 1 > MAX_SCHEDULE_START_OFFSET_DAYS) {
    return clarification(
      "beyond_horizon",
      `شروع «${token.text}» با مدت ${durationDays} روز از بازهٔ ${MAX_SCHEDULE_START_OFFSET_DAYS} روزه بیرون می‌زند؛ مدت یا شروع کوتاه‌تری بگویید.`,
      `Starting "${token.text}" for ${durationDays} days runs past the ${MAX_SCHEDULE_START_OFFSET_DAYS}-day horizon. Should I shorten the duration or move the start?`,
    );
  }
  const scope: ScheduleStartScope = { kind: "resolved", startAfterDays: offset, source, text: token.text };
  if (durationDays !== null) scope.durationDays = durationDays;
  return scope;
}

/** Validate an end bound: it must be an existing, non-past local day. */
function validateEndBound(
  token: TemporalToken,
  timezone: string,
  now: Date,
): { kind: "ok"; endAfterDays: number } | { kind: "clarification"; reason: ScheduleClarificationReason; message: string; messageEn: string } {
  if (token.kind.kind === "unsupportedCalendar") {
    return clarification("unsupported_date",
      `پایان «${token.text}» یک تاریخ تقویم پشتیبانی‌شده نیست.`,
      `The end "${token.text}" is not a supported calendar date.`);
  }
  if (token.kind.kind === "isoDate") {
    const offset = calendarDayOffset(token.kind, timezone, now);
    if (offset === null) {
      return clarification("invalid_date",
        `تاریخ پایان «${token.text}» در تقویم وجود ندارد.`,
        `The end date "${token.text}" does not exist in the calendar.`);
    }
    if (offset < 0) {
      return clarification("date_in_past",
        `پایان «${token.text}» گذشته است؛ پایان را در آینده بگویید.`,
        `The end "${token.text}" is in the past. Which future end should I use?`);
    }
    if (offset > MAX_SCHEDULE_START_OFFSET_DAYS) {
      return clarification(
        "beyond_horizon",
        `پایان «${token.text}» بیرون از بازهٔ ${MAX_SCHEDULE_START_OFFSET_DAYS} روزهٔ برنامه‌ریزی است؛ پایان نزدیک‌تری بگویید.`,
        `The end "${token.text}" is beyond the ${MAX_SCHEDULE_START_OFFSET_DAYS}-day planning horizon. Which nearer end date should I use?`,
      );
    }
    return { kind: "ok", endAfterDays: offset };
  }
  if (token.kind.kind === "weekday") {
    return { kind: "ok", endAfterDays: weekdayOffset(token.kind.weekday, timezone, now) };
  }
  const days = token.kind.days;
  if (!Number.isInteger(days) || days < 0) {
    return clarification("invalid_date",
      `پایان «${token.text}» یک روز معتبر نیست.`,
      `The end "${token.text}" is not a valid day.`);
  }
  return { kind: "ok", endAfterDays: days };
}

function validateEndToken(token: TemporalToken, timezone: string, now: Date): number | null {
  if (token.kind.kind === "isoDate") return calendarDayOffset(token.kind, timezone, now);
  if (token.kind.kind === "weekday") return weekdayOffset(token.kind.weekday, timezone, now);
  if (token.kind.kind === "offsetDays") return token.kind.days >= 0 ? token.kind.days : null;
  return null;
}

/**
 * Classify the explicit start scope of a scheduling request.
 *
 * Only clauses that carry a positive planning directive can supply a start:
 * a read-only report («برنامه امروز رو نشون بده»), a denial («از امروز نچین»),
 * a source filter («کارهای دیروزمو») or a deadline («تا جمعه») never becomes
 * the start day. An unusable start asks one short question instead of falling
 * back to today.
 */
export function extractScheduleStartScope(text: string, now: Date, timezone: string): ScheduleStartScope {
  if (!Number.isFinite(now.getTime())) throw new RangeError("now must be a valid Date");
  // An explicit correction replaces what came before it: «۳ روز، نه، ۵ روز» means 5.
  const effectiveText = applyExplicitCorrection(normalizeDialogueText(text));
  const clauses = classifyUtteranceClauses(effectiveText);

  let invalidDuration = false;
  const mentions: Array<{ value: number; clauseIndex: number; index: number; end: number }> = [];
  const tokens: TemporalToken[] = [];
  clauses.forEach((clause, clauseIndex) => {
    const duration = collectDurationMentions(clause.text);
    if (duration.invalid) invalidDuration = true;
    for (const mention of duration.mentions) mentions.push({ ...mention, clauseIndex });
    tokens.push(...collectTokens(clause.text, clause.role));
  });
  const durationDays = pickDurationDays(mentions, clauses);

  if (durationDays === CONFLICTING_DURATION) {
    const values = [...new Set(mentions.map((mention) => mention.value))].sort((left, right) => left - right);
    return clarification(
      "ambiguous_duration",
      `بیش از یک مدت آمده است: ${values.map((value) => `${value} روز`).join(" یا ")}. کدام مدت را می‌خواهی؟`,
      `More than one duration appears: ${values.map((value) => `${value} days`).join(" or ")}. Which duration should I use?`,
    );
  }

  // «برای امروز فقط گزارش بده» is split into «برای امروز» + «گزارش بده»: the read
  // verb lives in a neighbouring fragment, so read-only intent is decided for the
  // whole utterance. Without any planning verb, a date can never authorize a plan.
  const saysRead = clauses.some((clause) => READ_ONLY_VERB.test(clause.text));
  const saysWrite = clauses.some((clause) => WRITE_SCHEDULE_VERB.test(withoutScheduleNoun(clause.text)));
  if (saysRead && !saysWrite) {
    return { kind: "none" };
  }

  if (invalidDuration) {
    return clarification(
      "invalid_duration",
      `مدت زمان برنامه باید یک عدد صحیح مثبت از روز باشد؛ مدت را درست بگویید.`,
      `The planning duration must be a positive whole number of days. What duration should I use?`,
    );
  }

  const usable = tokens.filter((token) => token.role !== "ignored");
  const starts = usable.filter((token) => token.role === "start");
  const deadline = usable.find((token) => token.role === "deadline");
  const bare = usable.filter((token) => token.role === "bare");

  const distinctStartTexts = new Set(starts.map((token) => token.text));
  if (distinctStartTexts.size > 1) {
    return clarification(
      "ambiguous_date_scope",
      `بیش از یک تاریخ شروع آمده است: ${[...distinctStartTexts].map((value) => `«${value}»`).join(" و ")}. کدام را می‌خواهی؟`,
      `More than one start date appears: ${[...distinctStartTexts].map((value) => `"${value}"`).join(" and ")}. Which one should I use?`,
    );
  }
  // A date that merely sits in a fragment without a scheduling verb («برنامه
  // امروز رو» + «نشون بده» + «ولی فردا رو بچین») must not compete with the day
  // named by the clause that actually plans.
  const bareWithVerb = bare.filter((token) => WRITE_SCHEDULE_VERB.test(withoutScheduleNoun(token.clauseText)));
  const barePool = bareWithVerb.length ? bareWithVerb : bare;
  const chosen = starts[0] ?? (barePool.length === 1 ? barePool[0] : undefined);
  if (chosen) {
    const rivals = usable.filter((token) =>
      token !== chosen && token.text !== chosen.text && token.clauseText === chosen.clauseText);
    const alternative = rivals.some((rival) => {
      const [left, right] = chosen.index < rival.index ? [chosen, rival] : [rival, chosen];
      return ALTERNATIVE_MARKER.test(chosen.clauseText.slice(left.end, right.index));
    });
    if (alternative) {
      return clarification(
        "ambiguous_date_scope",
        `بین «${chosen.text}» و ${rivals.map((rival) => `«${rival.text}»`).join(" و ")} کدام روز را می‌خواهی؟`,
        `Should I start on "${chosen.text}" or ${rivals.map((rival) => `"${rival.text}"`).join(" or ")}?`,
      );
    }
    const scope = validateToken(chosen, timezone, now, durationDays);
    if (scope.kind !== "resolved") return scope;
    if (!deadline) return scope;
    const endCheck = validateEndBound(deadline, timezone, now);
    if (endCheck.kind === "clarification") return endCheck;
    const endAfterDays = endCheck.endAfterDays;
    if (endAfterDays < scope.startAfterDays) {
      return clarification(
        "inverted_range",
        `پایان «${deadline.text}» پیش از شروع «${chosen.text}» می‌افتد؛ کدام بازه را می‌خواهی؟`,
        `The end "${deadline.text}" falls before the start "${chosen.text}". Which range should I use?`,
      );
    }
    if (durationDays !== null && scope.startAfterDays + durationDays - 1 > endAfterDays) {
      return clarification(
        "inverted_range",
        `مدت ${durationDays} روز از «${chosen.text}» تا «${deadline.text}» جا نمی‌شود؛ مدت یا پایان را اصلاح کنید.`,
        `A ${durationDays}-day duration does not fit between "${chosen.text}" and "${deadline.text}". Should I shorten the duration or move the end?`,
      );
    }
    scope.endAfterDays = endAfterDays;
    return scope;
  }

  // Two bare days in one clause («فردا یا امروز») offer alternatives, not a start.
  const distinctBareTexts = new Set(barePool.map((token) => token.text));
  if (distinctBareTexts.size > 1) {
    return clarification(
      "ambiguous_date_scope",
      `برای شروع، بین ${[...distinctBareTexts].map((value) => `«${value}»`).join(" و ")} کدام روز را می‌خواهی؟`,
      `Which start day do you want: ${[...distinctBareTexts].map((value) => `"${value}"`).join(" or ")}?`,
    );
  }

  // A malformed or unsupported date that belongs to the actionable request must
  // never be hidden behind a valid date in another clause.
  const brokenStart = usable.find((token) =>
    token.role === "start" || token.role === "bare"
      ? token.kind.kind === "unsupportedCalendar"
        || (token.kind.kind === "isoDate" && !isValidGregorianDate(token.kind.year, token.kind.month, token.kind.day))
      : false);
  if (brokenStart) return validateToken(brokenStart, timezone, now, durationDays);

  const negatedDate = tokens
    .filter((token) => token.role === "ignored" && token.clauseRole === "negated")
    .find((token) => token.kind.kind !== "unsupportedCalendar");
  if (negatedDate) {
    return clarification(
      "negated_date_scope",
      `تاریخ «${negatedDate.text}» فقط در جملهٔ منفی آمده است؛ برای کدام روز برنامه‌ریزی شود؟`,
      `The date "${negatedDate.text}" appears only in a clause I must not schedule. Which day should I plan for?`,
    );
  }
  if (deadline) {
    const endCheck = validateEndBound(deadline, timezone, now);
    if (endCheck.kind === "clarification") return endCheck;
    const none: ScheduleStartScope = { kind: "none", endAfterDays: endCheck.endAfterDays };
    if (durationDays !== null) none.durationDays = durationDays;
    return none;
  }
  return durationDays === null ? { kind: "none" } : { kind: "none", durationDays };
}

/**
 * Resolve the explicit start of a scheduling request.
 *
 * - a number is an explicit, authorized local-day offset (0 is valid: today);
 * - `null` means the request stated no start at all (never "invalid input");
 * - `'clarify'` means a start *was* stated but cannot be used safely (impossible
 *   calendar date, past date, outside 0..30, unsupported calendar, a date that
 *   only appears in a negated clause, a stated duration that runs past the
 *   horizon, or two competing start dates).
 *
 * Callers must branch on the three cases: a clarification is not authorization.
 */
export function resolveScheduleStart(text: string, now: Date, timezone: string): number | null | "clarify" {
  const scope = extractScheduleStartScope(text, now, timezone);
  switch (scope.kind) {
    case "resolved": return scope.startAfterDays;
    case "none": return null;
    default: return "clarify";
  }
}

/** Extract only an explicit lower bound for a scheduling request; never infer one. */
export function extractScheduleStartAfterDays(text: string, now: Date, timezone: string): number | null {
  const scope = extractScheduleStartScope(text, now, timezone);
  return scope.kind === "resolved" ? scope.startAfterDays : null;
}

/** Convert a local date offset into a stable ISO date without DST drift. */
export function localScheduleDateAfter(now: Date, timezone: string, days: number): string {
  return isoLocalDate(addDays(localDate(now, timezone), days));
}
