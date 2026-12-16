import { addDays, localDate, toLocalIsoDate, zonedTimeToUtc } from "../../common/utils/time.js";
import { generateOccurrenceDates, type RoutineRule } from "../routines/routine-recurrence.js";

type RecurrenceRuleInput = {
  frequency: "daily" | "weekly" | "monthly";
  interval: number;
  weekdays: number[];
  dayOfMonth: number | null;
  startDate: string;
  endDate: string | null;
};

function dateKey(value: { year: number; month: number; day: number }) {
  return `${value.year}-${String(value.month).padStart(2, "0")}-${String(value.day).padStart(2, "0")}`;
}

export function nextTaskOccurrence(rule: RecurrenceRuleInput, localTime: string, timezone: string, after: Date): Date | null {
  const local = localDate(after, timezone);
  const from = toLocalIsoDate(after, timezone);
  const to = dateKey(addDays(local, 366 * 5));
  const routineRule: RoutineRule = {
    frequency: rule.frequency,
    interval: rule.interval,
    weekdays: rule.weekdays,
    dayOfMonth: rule.dayOfMonth,
    startDate: rule.startDate,
    endDate: rule.endDate,
  };
  const dates = generateOccurrenceDates(routineRule, from, to);
  const [hour, minute] = localTime.split(":").map(Number) as [number, number];
  for (const date of dates) {
    const [year, month, day] = date.split("-").map(Number) as [number, number, number];
    const candidate = zonedTimeToUtc({ year, month, day, hour, minute }, timezone);
    if (candidate > after) return candidate;
  }
  return null;
}
