/**
 * Timezone helpers. The API stores instants (UTC) but the user thinks in calendar
 * dates and clock times of THEIR timezone, so every conversion goes through here.
 * Dates are plain "YYYY-MM-DD" strings; arithmetic on them uses UTC so DST never interferes.
 */

const partsFormatter = (timeZone: string) =>
  new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

function offsetMinutes(utcMs: number, timeZone: string): number {
  const parts = Object.fromEntries(partsFormatter(timeZone).formatToParts(new Date(utcMs)).map((p) => [p.type, p.value]));
  const asUtc = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
  return Math.round((asUtc - Math.floor(utcMs / 1000) * 1000) / 60_000);
}

/** The instant at which the wall clock of `timeZone` shows `date` + `time` ("HH:mm" or "HH:mm:ss"). */
export function zonedToUtc(date: string, time: string, timeZone: string): Date {
  const [y, mo, d] = date.split("-").map(Number) as [number, number, number];
  const [h = 0, mi = 0, s = 0] = time.split(":").map(Number);
  const guess = Date.UTC(y, mo - 1, d, h, mi, s);
  const first = guess - offsetMinutes(guess, timeZone) * 60_000;
  const second = guess - offsetMinutes(first, timeZone) * 60_000;
  return new Date(second);
}

export const endOfLocalDayIso = (date: string, timeZone: string) => zonedToUtc(date, "23:59:59", timeZone).toISOString();
export const startOfLocalDay = (date: string, timeZone: string) => zonedToUtc(date, "00:00:00", timeZone);

/** "YYYY-MM-DD" of an instant as seen in `timeZone`. */
export function localDate(value: string | Date, timeZone: string): string {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" })
      .formatToParts(typeof value === "string" ? new Date(value) : value)
      .map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day}`;
}

/** "HH:mm" of an instant as seen in `timeZone`. */
export function localTime(value: string | Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(
    typeof value === "string" ? new Date(value) : value,
  );
}

export const todayIn = (timeZone: string) => localDate(new Date(), timeZone);

export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** 0 = Sunday ... 6 = Saturday */
export function weekdayOf(date: string): number {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function startOfWeek(date: string, weekStartsOn: number): string {
  const diff = (weekdayOf(date) - weekStartsOn + 7) % 7;
  return addDays(date, -diff);
}

export function formatDateLabel(date: string, options: Intl.DateTimeFormatOptions, locale: "fa" | "en" = "en"): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  // Keep date arithmetic Gregorian internally; only the visible calendar is Jalali in Persian UI.
  const displayLocale = locale === "fa" ? "fa-IR-u-ca-persian" : "en-US";
  return new Intl.DateTimeFormat(displayLocale, { timeZone: "UTC", ...options }).format(new Date(Date.UTC(y, m - 1, d)));
}

export function listTimezones(): string[] {
  try {
    return (Intl as unknown as { supportedValuesOf: (k: string) => string[] }).supportedValuesOf("timeZone");
  } catch {
    return ["UTC", "Asia/Tehran", "Europe/Berlin", "Europe/London", "America/New_York", "Asia/Dubai", "Asia/Tokyo"];
  }
}

/** Add calendar months without allowing end-of-month dates to overflow. */
export function addMonths(date: string, months: number): string {
  const [year, month, day] = date.split("-").map(Number) as [number, number, number];
  const firstOfTarget = new Date(Date.UTC(year, month - 1 + months, 1));
  const lastDay = new Date(Date.UTC(firstOfTarget.getUTCFullYear(), firstOfTarget.getUTCMonth() + 1, 0)).getUTCDate();
  return new Date(Date.UTC(firstOfTarget.getUTCFullYear(), firstOfTarget.getUTCMonth(), Math.min(day, lastDay)))
    .toISOString()
    .slice(0, 10);
}

export function startOfMonth(date: string): string {
  return `${date.slice(0, 7)}-01`;
}

export function daysBetween(start: string, end: string): number {
  const toMs = (value: string) => {
    const [year, month, day] = value.split("-").map(Number) as [number, number, number];
    return Date.UTC(year, month - 1, day);
  };
  return Math.round((toMs(end) - toMs(start)) / 86_400_000);
}
