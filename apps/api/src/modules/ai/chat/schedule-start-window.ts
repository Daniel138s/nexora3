import { addDays, localDate } from "../../../common/utils/time.js";

const isoLocalDate = (date: { year: number; month: number; day: number }) =>
  `${date.year}-${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}`;

/** Extract only an explicit lower bound for a scheduling request; never infer one. */
export function extractScheduleStartAfterDays(text: string, now: Date, timezone: string): number | null {
  const value = text.replace(/[۰-۹]/gu, (digit) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)))
    .replace(/[٠-٩]/gu, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .replace(/\s+/gu, " ")
    .toLocaleLowerCase();
  const relative = /(?:\b(?:start(?:ing)?|begin(?:ning)?|from)\s+(?:(?:on|the)\s+)?(today|tomorrow|day\s+after\s+tomorrow)\b|(?:شروع\s+از|از(?:\s+روز)?)\s*(امروز|فردا|پس\s*فردا))/iu.exec(value);
  if (relative) {
    const term = (relative[1] ?? relative[2] ?? "").replace(/\s+/gu, " ");
    if (/^(?:today|امروز)$/iu.test(term)) return 0;
    if (/^(?:day after tomorrow|پس فردا)$/iu.test(term)) return 2;
    return 1;
  }

  const explicit = /(?:\b(?:start(?:ing)?|begin(?:ning)?|from)\s+(?:on\s+)?(20\d{2})-(\d{2})-(\d{2})\b|(?:شروع\s+از|از(?:\s+روز)?)\s*(20\d{2})-(\d{2})-(\d{2})|(?:از\s*)?(20\d{2})-(\d{2})-(\d{2})\s*(?:رو\s*)?(?:شروع|آغاز))/iu.exec(value);
  if (!explicit) return null;
  const year = explicit[1] ?? explicit[4] ?? explicit[7];
  const month = explicit[2] ?? explicit[5] ?? explicit[8];
  const day = explicit[3] ?? explicit[6] ?? explicit[9];
  const requested = `${year}-${month}-${day}`;
  const today = isoLocalDate(localDate(now, timezone));
  const start = Date.parse(`${requested}T00:00:00Z`);
  const current = Date.parse(`${today}T00:00:00Z`);
  if (!Number.isFinite(start) || start < current) return null;
  const offset = Math.round((start - current) / 86_400_000);
  return offset <= 30 ? offset : null;
}

/** Convert a local date offset into a stable ISO date without DST drift. */
export function localScheduleDateAfter(now: Date, timezone: string, days: number): string {
  return isoLocalDate(addDays(localDate(now, timezone), days));
}
