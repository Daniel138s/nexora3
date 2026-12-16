import { addDays } from "../../common/utils/time.js";

export type RoutineRule = {
  frequency: "daily" | "weekly" | "monthly";
  interval: number;
  weekdays: number[];
  dayOfMonth: number | null;
  startDate: Date | string;
  endDate: Date | string | null;
};

export function isoDate(value: Date | string): string {
  if (typeof value === "string") return value.slice(0, 10);
  return value.toISOString().slice(0, 10);
}

function parts(value: string) {
  const [year, month, day] = value.split("-").map(Number) as [number, number, number];
  return { year, month, day };
}

function weekday(value: string) {
  const { year, month, day } = parts(value);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

function dayNumber(value: string) {
  const { year, month, day } = parts(value);
  return Math.floor(Date.UTC(year, month - 1, day) / 86_400_000);
}

function monthLength(year: number, month: number) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function occursOnDate(rule: RoutineRule, date: string): boolean {
  const start = isoDate(rule.startDate);
  const end = rule.endDate ? isoDate(rule.endDate) : null;
  if (date < start || (end && date > end)) return false;

  const current = parts(date);
  const origin = parts(start);

  if (rule.frequency === "daily") {
    return (dayNumber(date) - dayNumber(start)) % rule.interval === 0;
  }

  if (rule.frequency === "weekly") {
    if (!rule.weekdays.includes(weekday(date))) return false;
    const startWeek = dayNumber(start) - weekday(start);
    const currentWeek = dayNumber(date) - weekday(date);
    const weekDifference = Math.floor((currentWeek - startWeek) / 7);
    return weekDifference % rule.interval === 0;
  }

  const monthDifference = (current.year - origin.year) * 12 + current.month - origin.month;
  if (monthDifference % rule.interval !== 0) return false;
  const wantedDay = rule.dayOfMonth ?? origin.day;
  return current.day === Math.min(wantedDay, monthLength(current.year, current.month));
}

export function generateOccurrenceDates(rule: RoutineRule, from: string, to: string): string[] {
  const first = from < isoDate(rule.startDate) ? isoDate(rule.startDate) : from;
  const last = rule.endDate && to > isoDate(rule.endDate) ? isoDate(rule.endDate) : to;
  if (first > last) return [];

  const startParts = parts(first);
  const totalDays = dayNumber(last) - dayNumber(first);
  const dates: string[] = [];
  for (let offset = 0; offset <= totalDays; offset += 1) {
    const date = addDays(startParts, offset);
    const key = `${date.year}-${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}`;
    if (occursOnDate(rule, key)) dates.push(key);
  }
  return dates;
}
