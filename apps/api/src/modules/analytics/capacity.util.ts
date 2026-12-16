import { DEFAULT_AVAILABILITY, type AvailabilityWindow } from "../users/availability.js";

type LocalDateParts = { year: number; month: number; day: number };
export type MinuteInterval = { start: number; end: number };

function zonedParts(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return {
    year: Number(values.year), month: Number(values.month), day: Number(values.day),
    hour: Number(values.hour), minute: Number(values.minute),
  };
}

function localDateTimeToTimestamp(date: LocalDateParts, clock: string, timeZone: string) {
  const [hour = 0, minute = 0] = clock.split(":").map(Number);
  const target = Date.UTC(date.year, date.month - 1, date.day, hour, minute);
  let guess = target;
  // Resolve the IANA timezone offset iteratively, including daylight-saving changes.
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const local = zonedParts(new Date(guess), timeZone);
    const representedAsUtc = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute);
    guess += target - representedAsUtc;
  }
  return guess;
}

function addLocalDays(date: LocalDateParts, days: number): LocalDateParts {
  const value = new Date(Date.UTC(date.year, date.month - 1, date.day + days));
  return { year: value.getUTCFullYear(), month: value.getUTCMonth() + 1, day: value.getUTCDate() };
}

export function mergeIntervalMinutes(intervals: MinuteInterval[]) {
  if (!intervals.length) return 0;
  const sorted = [...intervals].sort((a, b) => a.start - b.start);
  let start = sorted[0]!.start;
  let end = sorted[0]!.end;
  let total = 0;
  for (const interval of sorted.slice(1)) {
    if (interval.start <= end) end = Math.max(end, interval.end);
    else { total += Math.max(0, end - start); start = interval.start; end = interval.end; }
  }
  return Math.round((total + Math.max(0, end - start)) / 60_000);
}

export function clipIntervalsToAvailability(
  intervals: MinuteInterval[],
  now: Date,
  weekEnd: Date,
  timeZone: string,
  availability: AvailabilityWindow[],
): MinuteInterval[] {
  if (!intervals.length || !availability.length || weekEnd <= now) return [];
  const first = zonedParts(now, timeZone);
  const last = zonedParts(weekEnd, timeZone);
  const lastKey = `${last.year}-${String(last.month).padStart(2, "0")}-${String(last.day).padStart(2, "0")}`;
  const result: MinuteInterval[] = [];
  for (let offset = 0; offset < 9; offset += 1) {
    const date = addLocalDays(first, offset);
    const key = `${date.year}-${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}`;
    if (key > lastKey) break;
    const weekday = new Date(Date.UTC(date.year, date.month - 1, date.day)).getUTCDay();
    const rawWindows = availability
      .filter((window) => window.weekday === weekday)
      .map((window) => ({
        start: localDateTimeToTimestamp(date, window.start, timeZone),
        end: localDateTimeToTimestamp(date, window.end, timeZone),
      }))
      .sort((a, b) => a.start - b.start || a.end - b.end);
    const windows: MinuteInterval[] = [];
    for (const window of rawWindows) {
      const previous = windows.at(-1);
      if (previous && window.start <= previous.end) previous.end = Math.max(previous.end, window.end);
      else windows.push({ ...window });
    }
    for (const interval of intervals) {
      for (const window of windows) {
        const start = Math.max(interval.start, window.start, now.getTime());
        const end = Math.min(interval.end, window.end, weekEnd.getTime());
        if (end > start) result.push({ start, end });
      }
    }
  }
  return result;
}

export function calculateAvailableMinutes(
  now: Date,
  weekEnd: Date,
  timeZone: string,
  availability: AvailabilityWindow[] = DEFAULT_AVAILABILITY,
  maxDailyWorkMinutes = 360,
) {
  if (!availability.length) return 0;
  const first = zonedParts(now, timeZone);
  const last = zonedParts(weekEnd, timeZone);
  const lastKey = `${last.year}-${String(last.month).padStart(2, "0")}-${String(last.day).padStart(2, "0")}`;
  let total = 0;
  for (let offset = 0; offset < 9; offset += 1) {
    const date = addLocalDays(first, offset);
    const key = `${date.year}-${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}`;
    if (key > lastKey) break;
    const weekday = new Date(Date.UTC(date.year, date.month - 1, date.day)).getUTCDay();
    const intervals = availability
      .filter((window) => window.weekday === weekday)
      .map((window) => ({
        start: Math.max(now.getTime(), localDateTimeToTimestamp(date, window.start, timeZone)),
        end: Math.min(weekEnd.getTime(), localDateTimeToTimestamp(date, window.end, timeZone)),
      }))
      .filter((interval) => interval.end > interval.start);
    total += Math.min(maxDailyWorkMinutes, mergeIntervalMinutes(intervals));
  }
  return total;
}

export type CapacityTask = {
  id: string;
  assigneeId: string | null;
  estimatedMinutes: number | null;
  dueAt?: Date | null;
};

export type TaskEffortSummary = {
  openTasks: number;
  estimatedMinutes: number;
  unplannedTaskMinutes: number;
};

/**
 * Summarize open task effort without counting the part already represented by
 * future planned blocks a second time. Estimates without a value contribute no
 * fabricated effort; their task count remains visible to the team.
 */
export function summarizeTaskEffort(
  tasks: CapacityTask[],
  plannedMinutesByTask: Map<string, number>,
  horizonEndByAssignee?: Map<string, Date>,
  fallbackHorizonEnd?: Date,
) {
  const byAssignee = new Map<string | null, TaskEffortSummary>();
  for (const task of tasks) {
    const summary = byAssignee.get(task.assigneeId) ?? {
      openTasks: 0,
      estimatedMinutes: 0,
      unplannedTaskMinutes: 0,
    };
    const estimate = task.estimatedMinutes !== null && Number.isFinite(task.estimatedMinutes)
      ? Math.max(0, task.estimatedMinutes)
      : 0;
    const planned = Math.max(0, plannedMinutesByTask.get(task.id) ?? 0);
    summary.openTasks += 1;
    summary.estimatedMinutes += estimate;
    const horizonEnd = task.assigneeId
      ? horizonEndByAssignee?.get(task.assigneeId) ?? fallbackHorizonEnd
      : fallbackHorizonEnd;
    const dueWithinHorizon = task.dueAt == null || horizonEnd === undefined || task.dueAt <= horizonEnd;
    if (dueWithinHorizon) summary.unplannedTaskMinutes += Math.max(0, estimate - planned);
    byAssignee.set(task.assigneeId, summary);
  }
  return byAssignee;
}
