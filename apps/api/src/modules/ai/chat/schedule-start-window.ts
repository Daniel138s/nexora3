import { addDays, localDate } from "../../../common/utils/time.js";
import { normalizeDialogueText } from "../dialogue-intelligence.js";
import { classifyUtteranceClauses } from "../user-utterance.js";

const isoLocalDate = (date: { year: number; month: number; day: number }) =>
  `${date.year}-${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}`;

/** Public proposals accept `startAfterDays` in 0..30, so the start window is bounded by the same value. */
export const MAX_SCHEDULE_START_OFFSET_DAYS = 30;

export type ScheduleStartScope =
  | { kind: "resolved"; startAfterDays: number; source: "relative" | "weekday" | "iso_date"; text: string }
  | { kind: "none" }
  | {
    kind: "clarification";
    reason: "invalid_date" | "date_in_past" | "beyond_horizon" | "unsupported_date" | "negated_date_scope" | "ambiguous_date_scope";
    message: string;
    messageEn: string;
  };

type TemporalCandidate =
  | { index: number; kind: "offset"; days: number; source: "relative" | "weekday"; text: string }
  | { index: number; kind: "date"; year: number; month: number; day: number; text: string }
  | { index: number; kind: "unsupported"; text: string };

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

// Longest alternative first: «پس فردا» must win over «فردا», and
// «یک شنبه» over «شنبه».
const RELATIVE_DAY_PATTERN = new RegExp(
  [
    "پس\\s*فردا",
    "day\\s+after\\s+tomorrow",
    "امروز",
    "فردا",
    "دیروز",
    "tomorrow",
    "today",
    "tonight",
    "yesterday",
  ].map((pattern) => `(?:${pattern})`).join("|"),
  "iu",
);

const WEEKDAY_PATTERN = new RegExp(WEEKDAY_SOURCE.map((entry) => `(?:${entry.pattern})`).join("|"), "iu");
const ISO_DATE_PATTERN = /(20\d{2})-(\d{1,2})-(\d{1,2})/u;
const UNSUPPORTED_CALENDAR_PATTERN = /(?:1[34]\d{2}[/-]\d{1,2}[/-]\d{1,2}|\d{1,2}[/-]\d{1,2}[/-]1[34]\d{2})/u;

function relativeDayOffset(term: string): number {
  const value = normalizeDialogueText(term).replace(/\s+/gu, " ").trim();
  if (/^(?:today|tonight|امروز)$/u.test(value)) return 0;
  if (/^(?:tomorrow|فردا)$/u.test(value)) return 1;
  if (/^(?:day after tomorrow|پس\s*فردا)$/u.test(value)) return 2;
  // yesterday / دیروز: an explicit but unusable (past) start date.
  return -1;
}

function weekdayOffset(term: string, timezone: string, now: Date): number {
  const value = normalizeDialogueText(term).replace(/\s+/gu, " ").trim();
  const match = WEEKDAY_SOURCE.find((entry) => new RegExp(`^(?:${entry.pattern})$`, "u").test(value));
  const today = localDate(now, timezone);
  if (!match) return -1;
  const delta = (match.weekday - today.weekday + 7) % 7;
  return delta;
}

function calendarDayOffset(
  parts: { year: number; month: number; day: number },
  timezone: string,
  now: Date,
): number | null {
  const { year, month, day } = parts;
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  // Strict round trip: 2027-02-30 must be rejected, never rolled over to March 2.
  const resolved = new Date(Date.UTC(year, month - 1, day));
  if (
    !Number.isFinite(resolved.getTime())
    || resolved.getUTCFullYear() !== year
    || resolved.getUTCMonth() + 1 !== month
    || resolved.getUTCDate() !== day
  ) return null;
  const today = localDate(now, timezone);
  const todayUtc = Date.UTC(today.year, today.month - 1, today.day);
  return Math.round((Date.UTC(year, month - 1, day) - todayUtc) / 86_400_000);
}

function allTemporalCandidates(clause: string, timezone: string, now: Date): TemporalCandidate[] {
  const candidates: TemporalCandidate[] = [];

  for (const unsupported of clause.matchAll(new RegExp(UNSUPPORTED_CALENDAR_PATTERN.source, "gu"))) {
    candidates.push({ index: unsupported.index, kind: "unsupported", text: unsupported[0] });
  }

  for (const iso of clause.matchAll(new RegExp(ISO_DATE_PATTERN.source, "gu"))) {
    candidates.push({
      index: iso.index,
      kind: "date",
      year: Number(iso[1]),
      month: Number(iso[2]),
      day: Number(iso[3]),
      text: iso[0],
    });
  }

  for (const relative of clause.matchAll(new RegExp(RELATIVE_DAY_PATTERN.source, "giu"))) {
    candidates.push({
      index: relative.index,
      kind: "offset",
      days: relativeDayOffset(relative[0]),
      source: "relative",
      text: relative[0],
    });
  }

  for (const weekday of clause.matchAll(new RegExp(WEEKDAY_PATTERN.source, "giu"))) {
    candidates.push({
      index: weekday.index,
      kind: "offset",
      days: weekdayOffset(weekday[0], timezone, now),
      source: "weekday",
      text: weekday[0],
    });
  }

  candidates.sort((left, right) => left.index - right.index);
  return candidates;
}

function firstTemporalCandidate(clause: string, timezone: string, now: Date): TemporalCandidate | null {
  return allTemporalCandidates(clause, timezone, now)[0] ?? null;
}

/** A clause that offers two alternatives ("tomorrow or today") has no single start date. */
const ALTERNATIVE_MARKER = /(?:\bor\b|\beither\b|(?:^|\s)یا(?:\s|$))/iu;

function toScope(candidate: TemporalCandidate, timezone: string, now: Date): ScheduleStartScope {
  if (candidate.kind === "unsupported") {
    return {
      kind: "clarification",
      reason: "unsupported_date",
      message: `«${candidate.text}» یک تاریخ تقویم پشتیبانی‌شده نیست؛ تاریخ شروع را میلادی (مثلاً 2026-12-31) یا نسبی (مثل «فردا») بگویید.`,
      messageEn: `"${candidate.text}" is not a supported calendar date. Give the start date as a Gregorian date (for example 2026-12-31) or a relative day such as "tomorrow".`,
    };
  }
  if (candidate.kind === "date") {
    const offset = calendarDayOffset(candidate, timezone, now);
    if (offset === null) {
      return {
        kind: "clarification",
        reason: "invalid_date",
        message: `تاریخ «${candidate.text}» در تقویم وجود ندارد؛ یک تاریخ معتبر بگویید.`,
        messageEn: `"${candidate.text}" does not exist in the calendar. Which valid start date should I use?`,
      };
    }
    if (offset < 0) {
      return {
        kind: "clarification",
        reason: "date_in_past",
        message: `تاریخ «${candidate.text}» گذشته است؛ تاریخ شروع را در آینده بگویید.`,
        messageEn: `"${candidate.text}" is in the past. Which future start date should I use?`,
      };
    }
    if (offset > MAX_SCHEDULE_START_OFFSET_DAYS) {
      return {
        kind: "clarification",
        reason: "beyond_horizon",
        message: `تاریخ «${candidate.text}» بیرون از بازهٔ ${MAX_SCHEDULE_START_OFFSET_DAYS} روزهٔ برنامه‌ریزی است؛ تاریخ نزدیک‌تری بگویید.`,
        messageEn: `"${candidate.text}" is beyond the ${MAX_SCHEDULE_START_OFFSET_DAYS}-day planning horizon. Which nearer start date should I use?`,
      };
    }
    return { kind: "resolved", startAfterDays: offset, source: "iso_date", text: candidate.text };
  }
  if (candidate.days < 0) {
    return {
      kind: "clarification",
      reason: "date_in_past",
      message: `«${candidate.text}» گذشته است؛ تاریخ شروع را در آینده بگویید.`,
      messageEn: `"${candidate.text}" is in the past. Which future start date should I use?`,
    };
  }
  if (candidate.days > MAX_SCHEDULE_START_OFFSET_DAYS) {
    return {
      kind: "clarification",
      reason: "beyond_horizon",
      message: `«${candidate.text}» بیرون از بازهٔ ${MAX_SCHEDULE_START_OFFSET_DAYS} روزهٔ برنامه‌ریزی است.`,
      messageEn: `"${candidate.text}" is beyond the ${MAX_SCHEDULE_START_OFFSET_DAYS}-day planning horizon.`,
    };
  }
  return { kind: "resolved", startAfterDays: candidate.days, source: candidate.source, text: candidate.text };
}

/**
 * Classify the explicit start scope of a scheduling request.
 *
 * The scope is read only from clauses that carry a positive directive: a
 * negated clause («از امروز نچین») can never supply the start date of the
 * positive operation in the same turn, and an unresolvable scope asks for a
 * clarification instead of silently falling back to today.
 */
export function extractScheduleStartScope(text: string, now: Date, timezone: string): ScheduleStartScope {
  if (!Number.isFinite(now.getTime())) throw new RangeError("now must be a valid Date");
  const clauses = classifyUtteranceClauses(text);
  // A directive clause owns the scope first; a clause that only mentions a
  // date (no directive verb of its own) is consulted only when no directive
  // carried one, so a read fragment such as «برنامه امروز رو» cannot win over
  // the positive «فردا رو بچین» that follows it.
  const authorized = [
    ...clauses.filter((clause) => clause.role === "directive"),
    ...clauses.filter((clause) => clause.role === "other"),
  ];
  for (const clause of authorized) {
    const candidates = allTemporalCandidates(clause.text, timezone, now);
    const distinct = new Set(candidates.map((candidate) => candidate.text));
    // Two alternatives in one clause («فردا یا امروز») are not a conflict to
    // resolve silently: ask instead of picking one of them.
    if (distinct.size > 1 && ALTERNATIVE_MARKER.test(clause.text)) {
      return {
        kind: "clarification",
        reason: "ambiguous_date_scope",
        message: `برای شروع، بین «${[...distinct].join("» و «")}» کدام روز را می‌خواهی؟`,
        messageEn: `Which start day do you want: ${[...distinct].map((text) => `"${text}"`).join(" or ")}?`,
      };
    }
    if (candidates[0]) return toScope(candidates[0], timezone, now);
  }
  const negatedDate = clauses
    .filter((clause) => clause.role === "negated")
    .map((clause) => firstTemporalCandidate(clause.text, timezone, now))
    .find((candidate): candidate is TemporalCandidate => candidate !== null);
  // A date that only exists inside a denial never authorizes anything; the
  // caller must ask which day is meant instead of defaulting to today.
  if (negatedDate) {
    return {
      kind: "clarification",
      reason: "negated_date_scope",
      message: `تاریخ «${negatedDate.text}» در جملهٔ منفی آمده است؛ برای کدام روز برنامه‌ریزی شود؟`,
      messageEn: `The date "${negatedDate.text}" appears only in a clause I must not schedule. Which day should I plan for?`,
    };
  }
  return { kind: "none" };
}

/**
 * Resolve the explicit start of a scheduling request.
 *
 * - a number is an explicit, authorized local-day offset (0 is valid: today);
 * - `null` means the request stated no start at all (never "invalid input");
 * - `'clarify'` means a start *was* stated but cannot be used safely (impossible
 *   calendar date, past date, outside 0..30, unsupported calendar, a date that
 *   only appears in a negated clause, or two alternative dates).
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
