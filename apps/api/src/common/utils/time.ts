/**
 * Timezone helpers built on Intl (no external date library).
 * All instants are stored in UTC; these helpers translate to/from a user's
 * IANA timezone (e.g. "Asia/Tehran").
 */

export function isValidTimezone(timezone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

type LocalParts = {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number;
  minute: number;
  second: number;
};

function getLocalParts(instant: Date, timezone: string): LocalParts {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const values: Record<string, number> = {};
  for (const part of formatter.formatToParts(instant)) {
    if (part.type !== "literal") {
      values[part.type] = Number(part.value);
    }
  }
  return {
    year: values.year ?? 1970,
    month: values.month ?? 1,
    day: values.day ?? 1,
    hour: values.hour ?? 0,
    minute: values.minute ?? 0,
    second: values.second ?? 0,
  };
}

/** Offset (ms) such that localWallClock = utc + offset. */
function offsetAt(instant: Date, timezone: string): number {
  const p = getLocalParts(instant, timezone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

/** Converts a wall-clock time in `timezone` to the matching UTC instant. */
export function zonedTimeToUtc(
  parts: { year: number; month: number; day: number; hour?: number; minute?: number },
  timezone: string,
): Date {
  const guess = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour ?? 0,
    parts.minute ?? 0,
  );
  // Two passes handle DST transitions near the guessed instant.
  let result = guess - offsetAt(new Date(guess), timezone);
  result = guess - offsetAt(new Date(result), timezone);
  return new Date(result);
}

/** Local calendar date (year/month/day/weekday) of an instant in a timezone. */
export function localDate(instant: Date, timezone: string) {
  const p = getLocalParts(instant, timezone);
  const weekday = new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay();
  return { year: p.year, month: p.month, day: p.day, weekday };
}

/** Adds whole calendar days to a y/m/d triple. */
export function addDays(
  date: { year: number; month: number; day: number },
  days: number,
) {
  const d = new Date(Date.UTC(date.year, date.month - 1, date.day + days));
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    weekday: d.getUTCDay(),
  };
}

export function parseHm(value: string): { hour: number; minute: number } {
  const [h, m] = value.split(":");
  return { hour: Number(h), minute: Number(m) };
}

/** Start of a YYYY-MM-DD calendar day in the user's timezone, as UTC. */
export function startOfLocalDay(isoDate: string, timezone: string): Date {
  const [y, m, d] = isoDate.split("-").map(Number) as [number, number, number];
  return zonedTimeToUtc({ year: y, month: m, day: d, hour: 0, minute: 0 }, timezone);
}

/** End of a YYYY-MM-DD calendar day (23:59) in the user's timezone, as UTC. */
export function endOfLocalDay(isoDate: string, timezone: string): Date {
  const [y, m, d] = isoDate.split("-").map(Number) as [number, number, number];
  return zonedTimeToUtc({ year: y, month: m, day: d, hour: 23, minute: 59 }, timezone);
}

/** The YYYY-MM-DD string of an instant in a timezone. */
export function toLocalIsoDate(instant: Date, timezone: string): string {
  const p = getLocalParts(instant, timezone);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

/** Local wall-clock date and time for model context and human-readable diagnostics. */
export function toLocalIsoDateTime(instant: Date, timezone: string): string {
  const p = getLocalParts(instant, timezone);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}T${String(p.hour).padStart(2, "0")}:${String(p.minute).padStart(2, "0")}`;
}

/**
 * Move an existing local calendar time range to a different local date while
 * preserving both wall-clock times and any end-date offset (including ranges
 * that cross midnight). The caller must validate targetDate as YYYY-MM-DD.
 */
export function moveLocalTimeRangeToDate(
  startsAt: Date,
  endsAt: Date,
  targetDate: string,
  timezone: string,
): { startsAt: Date; endsAt: Date } {
  if (!Number.isFinite(startsAt.getTime()) || !Number.isFinite(endsAt.getTime()) || endsAt <= startsAt) {
    throw new RangeError("A valid existing time range is required");
  }
  const targetMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(targetDate);
  if (!targetMatch) throw new RangeError("targetDate must use YYYY-MM-DD");
  const target = { year: Number(targetMatch[1]), month: Number(targetMatch[2]), day: Number(targetMatch[3]) };
  const targetCheck = new Date(Date.UTC(target.year, target.month - 1, target.day));
  if (targetCheck.toISOString().slice(0, 10) !== targetDate) throw new RangeError("targetDate is not a real calendar date");

  const startParts = getLocalParts(startsAt, timezone);
  const endParts = getLocalParts(endsAt, timezone);
  const oldStartDay = localDate(startsAt, timezone);
  const oldEndDay = localDate(endsAt, timezone);
  const dayOffset = Math.round((Date.UTC(oldEndDay.year, oldEndDay.month - 1, oldEndDay.day) - Date.UTC(oldStartDay.year, oldStartDay.month - 1, oldStartDay.day)) / 86_400_000);
  const targetEnd = addDays(target, dayOffset);
  const nextStart = zonedTimeToUtc({
    year: target.year,
    month: target.month,
    day: target.day,
    hour: startParts.hour,
    minute: startParts.minute,
  }, timezone);
  const nextEnd = zonedTimeToUtc({
    year: targetEnd.year,
    month: targetEnd.month,
    day: targetEnd.day,
    hour: endParts.hour,
    minute: endParts.minute,
  }, timezone);
  nextStart.setTime(nextStart.getTime() + startParts.second * 1000 + startsAt.getUTCMilliseconds());
  nextEnd.setTime(nextEnd.getTime() + endParts.second * 1000 + endsAt.getUTCMilliseconds());
  if (nextEnd <= nextStart) throw new RangeError("The moved time range is invalid in the target timezone");
  return { startsAt: nextStart, endsAt: nextEnd };
}

/**
 * End-exclusive instant for a planner horizon that starts on the user's local
 * current day and includes `horizonDays` following local calendar days.
 * Calendar-day arithmetic avoids the one-hour drift caused by adding fixed
 * 24-hour durations across daylight-saving transitions.
 */
export function plannerHorizonOffsetForCalendarDayCount(calendarDays: number): number {
  if (!Number.isInteger(calendarDays) || calendarDays < 1 || calendarDays > 366) {
    throw new RangeError("calendarDays must be an integer between 1 and 366");
  }
  // Planner horizonDays is a maximum inclusive day offset: 0 means today;
  // 1 means today plus tomorrow. Public day counts instead count included dates.
  return calendarDays - 1;
}

export function planningHorizonEnd(
  now: Date,
  timezone: string,
  horizonDays: number,
  bufferMinutes = 0,
): Date {
  if (!Number.isFinite(now.getTime())) throw new RangeError("now must be a valid Date");
  if (!Number.isInteger(horizonDays) || horizonDays < 0 || horizonDays > 365) {
    throw new RangeError("horizonDays must be an integer between 0 and 365");
  }
  if (!Number.isFinite(bufferMinutes) || bufferMinutes < 0 || bufferMinutes > 24 * 60) {
    throw new RangeError("bufferMinutes must be between 0 and 1440");
  }
  const endDate = addDays(localDate(now, timezone), horizonDays + 1);
  return new Date(
    zonedTimeToUtc({ year: endDate.year, month: endDate.month, day: endDate.day, hour: 0, minute: 0 }, timezone).getTime()
      + bufferMinutes * 60_000,
  );
}

/** Add whole local calendar days while preserving the local wall-clock time. */
export function addLocalDaysToInstant(instant: Date, timezone: string, days: number): Date {
  if (!Number.isFinite(instant.getTime())) throw new RangeError("instant must be a valid Date");
  if (!Number.isInteger(days) || Math.abs(days) > 365) throw new RangeError("days must be an integer between -365 and 365");
  const parts = getLocalParts(instant, timezone);
  const date = addDays(localDate(instant, timezone), days);
  const atMinute = zonedTimeToUtc({
    year: date.year,
    month: date.month,
    day: date.day,
    hour: parts.hour,
    minute: parts.minute,
  }, timezone);
  return new Date(atMinute.getTime() + parts.second * 1000 + instant.getUTCMilliseconds());
}
