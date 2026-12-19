import { normalizeDialogueText } from "./dialogue-intelligence.js";
import { parseCalendarWindow } from "./chat-action-planner.js";

export type ParsedCalendarScheduleEvent = {
  title: string;
  startsAt: Date;
  endsAt: Date;
};

const DATE_REFERENCE = /(20\d{2}-\d{2}-\d{2}|\bday after tomorrow\b|\btomorrow\b|\btoday\b|پس\s*فردا|فردا|امروز|\b(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b|سه\s*شنبه|یکشنبه|دوشنبه|چهارشنبه|پنجشنبه|جمعه|شنبه)/giu;
const TIME_RANGE = /(?<![\p{L}\p{N}-])[0-9۰-۹٠-٩]{1,2}(?::[0-9۰-۹٠-٩]{2})?\s*(?:am|pm)?\s*(?:morning|afternoon|evening|night|صبح|بامداد|ظهر|بعد\s*از\s*ظهر|عصر|شب)?\s*(?:to|until|تا|الی|[-–—])\s*[0-9۰-۹٠-٩]{1,2}(?::[0-9۰-۹٠-٩]{2})?\s*(?:am|pm)?\s*(?:morning|afternoon|evening|night|صبح|بامداد|ظهر|بعد\s*از\s*ظهر|عصر|شب)?/giu;

function eventTitle(afterRange: string, beforeRange: string): string | undefined {
  let candidate = afterRange
    .split(/(?:بعد\s*(?:ش|شم|از\s*آن)|سپس|and\s+then|then|(?:^|\s)بیا\s+(?=(?:توی|داخل|به|در)(?:\s|$))|(?:^|\s)please\b)/iu, 1)[0] ?? "";
  candidate = candidate
    .replace(/^[\s،,؛:؛ و]+/u, "")
    .replace(/^(?:(?:من\s+)?دارم|دارن|دارم)\s+/iu, "")
    .replace(/\s+(?:دارم|دارن|هستم)\s*$/iu, "")
    .replace(/\s+(?:توی|داخل|به|در)\s+(?:تقویم|برنامه|برنامم|برنامه‌م|برنامه‌ام).*$/iu, "")
    .replace(/\s+(?:بذار|بزار|بگذار|قرار\s+بده|ثبت\s+کن|اضافه\s+کن)(?:ش|شون|م)?\s*$/iu, "")
    .replace(/[\s،,؛:؛.!؟?]+$/u, "")
    .trim();
  if (!candidate) {
    candidate = beforeRange
      .replace(DATE_REFERENCE, " ")
      .replace(/[0-9۰-۹٠-٩]+(?::[0-9۰-۹٠-٩]{2})?/gu, " ")
      .replace(/(?:از|ساعت|برای|روز|من|شنبه|یکشنبه|دوشنبه|سه\s*شنبه|چهارشنبه|پنجشنبه|جمعه|today|tomorrow|on|at|from|to)/giu, " ")
      .replace(/[،,؛:؛.!؟?]+/gu, " ")
      .replace(/\s+/gu, " ")
      .trim();
  }
  if (!candidate || candidate.length > 120 || !/[\p{L}]{2,}/u.test(candidate)) return undefined;
  if (/^(?:دارم|دارن|می.?روم|می.?رم|می.?خواهم|می.?خوام|بذار|بزار|بگذار|it|this|that)$/iu.test(candidate)) return undefined;
  return candidate;
}

/**
 * Parse an explicit multi-item calendar request into one approval-ready set of
 * events. It returns null for a single time range so existing single-event
 * handling remains unchanged, and asks for clarification rather than guessing
 * if any event name, date, or time cannot be grounded.
 */
export function parseCalendarScheduleEvents(
  input: string,
  now: Date,
  timezone: string,
): { events: ParsedCalendarScheduleEvent[] } | { clarification: string } | null {
  const text = normalizeDialogueText(input);
  const ranges = [...text.matchAll(TIME_RANGE)];
  if (ranges.length < 2) return null;

  const allDateReferences = [...text.matchAll(DATE_REFERENCE)];
  const events: ParsedCalendarScheduleEvent[] = [];
  let previousRangeEnd = 0;

  for (let index = 0; index < ranges.length; index += 1) {
    const range = ranges[index]!;
    const rangeStart = range.index ?? 0;
    const rangeEnd = rangeStart + range[0].length;
    const nextRangeStart = ranges[index + 1]?.index ?? text.length;
    const refsBeforeRange = [...text.slice(0, rangeStart).matchAll(DATE_REFERENCE)];
    const dateReference = refsBeforeRange.at(-1)?.[0] ?? allDateReferences[0]?.[0];
    if (!dateReference) {
      return { clarification: "برای ثبت همهٔ برنامه‌ها، روز هرکدام را مشخص کن؛ مثلاً شنبه." };
    }

    const parsedWindow = parseCalendarWindow(`${dateReference} ${range[0]}`, now, timezone);
    if (!parsedWindow) {
      return { clarification: "بازهٔ زمانی یکی از برنامه‌ها را نتوانستم تشخیص بدهم؛ ساعت شروع و پایان هر مورد را جداگانه بنویس." };
    }
    if ("clarification" in parsedWindow) return { clarification: parsedWindow.clarification };

    const title = eventTitle(
      text.slice(rangeEnd, nextRangeStart),
      text.slice(previousRangeEnd, rangeStart),
    );
    if (!title) {
      return { clarification: "عنوان یکی از برنامه‌ها روشن نیست؛ هر برنامه را همراه نام و بازهٔ زمانی‌اش مشخص کن." };
    }
    events.push({ title, startsAt: parsedWindow.startsAt, endsAt: parsedWindow.endsAt });
    previousRangeEnd = rangeEnd;
  }

  return { events };
}
