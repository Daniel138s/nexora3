import { AppError } from "../../common/errors/app-error.js";
import { addDays, localDate, toLocalIsoDate, zonedTimeToUtc } from "../../common/utils/time.js";
import type { Prisma } from "../../infrastructure/prisma.js";
import { assertCalendarConnectionsFresh } from "../calendar/calendar-freshness.js";
import { availabilitySchema, DEFAULT_AVAILABILITY, type AvailabilityWindow } from "../users/availability.js";

const MINUTE_MS = 60_000;
const MAX_BLOCK_MS = 12 * 60 * MINUTE_MS;

export type SchedulePolicyBlock = { startsAt: Date; endsAt: Date };
export type ScheduleBusyInterval = { start: Date; end: Date };

export type SchedulePolicyContext = {
  timezone: string;
  availability: AvailabilityWindow[];
  maxDailyWorkMinutes: number;
  busy: ScheduleBusyInterval[];
};

type LocalDayRange = { key: string; weekday: number; start: Date; end: Date };

function localClockMinutes(instant: Date, timezone: string): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(instant);
  const hour = Number(parts.find((part) => part.type === "hour")?.value ?? 0);
  const minute = Number(parts.find((part) => part.type === "minute")?.value ?? 0);
  const second = Number(parts.find((part) => part.type === "second")?.value ?? 0);
  return hour * 60 + minute + second / 60 + instant.getUTCMilliseconds() / 60_000;
}

function localDayRange(instant: Date, timezone: string): LocalDayRange {
  const date = localDate(instant, timezone);
  const nextDate = addDays(date, 1);
  return {
    key: toLocalIsoDate(instant, timezone),
    weekday: date.weekday,
    start: zonedTimeToUtc({ year: date.year, month: date.month, day: date.day, hour: 0, minute: 0 }, timezone),
    end: zonedTimeToUtc({ year: nextDate.year, month: nextDate.month, day: nextDate.day, hour: 0, minute: 0 }, timezone),
  };
}

function unionDurationMs(intervals: Array<{ start: number; end: number }>): number {
  const sorted = intervals
    .filter((interval) => Number.isFinite(interval.start) && Number.isFinite(interval.end) && interval.end > interval.start)
    .sort((a, b) => a.start - b.start || a.end - b.end);
  let total = 0;
  let current: { start: number; end: number } | null = null;
  for (const interval of sorted) {
    if (!current) current = { ...interval };
    else if (interval.start <= current.end) current.end = Math.max(current.end, interval.end);
    else {
      total += current.end - current.start;
      current = { ...interval };
    }
  }
  if (current) total += current.end - current.start;
  return total;
}

function dayWindows(context: SchedulePolicyContext, day: LocalDayRange) {
  const windows = context.availability
    .filter((window) => window.weekday === day.weekday)
    .map((window) => {
      const [startHour, startMinute] = window.start.split(":").map(Number);
      const [endHour, endMinute] = window.end.split(":").map(Number);
      return { start: startHour! * 60 + startMinute!, end: endHour! * 60 + endMinute! };
    })
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: Array<{ start: number; end: number }> = [];
  for (const window of windows) {
    const last = merged.at(-1);
    if (last && window.start <= last.end) last.end = Math.max(last.end, window.end);
    else merged.push({ ...window });
  }
  return merged;
}

/**
 * Validate exact-time writes against the same availability and daily-capacity
 * rules used by the deterministic planner. Busy intervals are unioned so an
 * overlapping meeting and schedule block can never be counted twice.
 */
export function assertScheduleBlocksWithinPolicy(
  blocks: SchedulePolicyBlock[],
  context: SchedulePolicyContext,
  now = new Date(),
  options: { maxDailyMultiplier?: number; allowOutsideAvailability?: boolean } = {},
) {
  if (blocks.length === 0) return;

  const multiplier = options.maxDailyMultiplier ?? 1;
  const maxDailyMinutes = multiplier < 1
    ? Math.max(60, Math.min(context.maxDailyWorkMinutes, Math.floor(context.maxDailyWorkMinutes * multiplier)))
    : context.maxDailyWorkMinutes;
  const sorted = [...blocks].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  const days = new Map<string, LocalDayRange>();

  for (let index = 0; index < sorted.length; index += 1) {
    const block = sorted[index]!;
    if (!Number.isFinite(block.startsAt.getTime()) || !Number.isFinite(block.endsAt.getTime()) || block.endsAt <= block.startsAt) {
      throw AppError.badRequest("A schedule block has an invalid time range");
    }
    if (block.endsAt.getTime() - block.startsAt.getTime() > MAX_BLOCK_MS) {
      throw AppError.badRequest("A schedule block cannot be longer than 12 hours");
    }
    if (block.startsAt <= now) {
      throw AppError.conflict("A planned block must start in the future", "SCHEDULE_BLOCK_IN_PAST");
    }
    if (index > 0 && block.startsAt < sorted[index - 1]!.endsAt) {
      throw AppError.conflict("Submitted schedule blocks overlap each other", "SCHEDULE_CONFLICT");
    }

    const day = localDayRange(block.startsAt, context.timezone);
    if (toLocalIsoDate(new Date(block.endsAt.getTime() - 1), context.timezone) !== day.key) {
      throw AppError.badRequest("Schedule blocks must stay within one local calendar day");
    }

    const startMinute = localClockMinutes(block.startsAt, context.timezone);
    const endMinute = toLocalIsoDate(block.endsAt, context.timezone) === day.key
      ? localClockMinutes(block.endsAt, context.timezone)
      : 24 * 60;
    const insideAvailability = dayWindows(context, day).some((window) =>
      startMinute >= window.start && endMinute <= window.end,
    );
    if (!insideAvailability && !options.allowOutsideAvailability) {
      throw AppError.conflict("The selected time falls outside your configured availability", "SCHEDULE_OUTSIDE_AVAILABILITY");
    }
    days.set(day.key, day);
  }

  for (const [dayKey, day] of days) {
    const busy = context.busy
      .map((item) => ({ start: Math.max(item.start.getTime(), day.start.getTime()), end: Math.min(item.end.getTime(), day.end.getTime()) }))
      .filter((item) => item.end > item.start);
    const proposed = blocks
      .map((block) => ({ start: Math.max(block.startsAt.getTime(), day.start.getTime()), end: Math.min(block.endsAt.getTime(), day.end.getTime()) }))
      .filter((item) => item.end > item.start);
    const totalMinutes = unionDurationMs([...busy, ...proposed]) / MINUTE_MS;
    if (totalMinutes > maxDailyMinutes) {
      throw AppError.conflict(
        `The schedule exceeds your daily work limit on ${dayKey} (${Math.ceil(totalMinutes)} of ${maxDailyMinutes} minutes)`,
        "DAILY_CAPACITY_EXCEEDED",
      );
    }
  }
}

/**
 * Fail closed when a provider calendar may have changed since its last sync.
 * Revoked connections are intentionally excluded; reauthorization-required
 * connections remain relevant because their last known busy events still count.
 */
export async function assertUserCalendarConnectionsFresh(
  tx: Prisma.TransactionClient,
  userId: string,
  now = new Date(),
): Promise<void> {
  const connections = await tx.calendarConnection.findMany({
    where: { userId, status: { not: "revoked" } },
    select: { status: true, lastSyncedAt: true, lastError: true, syncLockedAt: true },
  });
  assertCalendarConnectionsFresh(connections, now);
}

/** Load the user's current policy and all calendar commitments for the days being changed. */
export async function loadSchedulePolicyContext(
  tx: Prisma.TransactionClient,
  userId: string,
  blocks: SchedulePolicyBlock[],
  options: { excludeBlockId?: string; now?: Date } = {},
): Promise<SchedulePolicyContext> {
  await assertUserCalendarConnectionsFresh(tx, userId, options.now ?? new Date());
  const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { timezone: true } });
  const preferences = await tx.userPreference.findUnique({ where: { userId }, select: { maxDailyWorkMinutes: true, availability: true } });
  const parsedAvailability = availabilitySchema.safeParse(preferences?.availability);
  const availability = parsedAvailability.success ? parsedAvailability.data : DEFAULT_AVAILABILITY;
  if (blocks.length === 0) {
    return {
      timezone: user.timezone,
      availability,
      maxDailyWorkMinutes: preferences?.maxDailyWorkMinutes ?? 360,
      busy: [],
    };
  }

  const days = new Map<string, LocalDayRange>();
  for (const block of blocks) days.set(toLocalIsoDate(block.startsAt, user.timezone), localDayRange(block.startsAt, user.timezone));
  const dayRanges = [...days.values()];
  const dayClauses = dayRanges.map((day) => ({ startsAt: { lt: day.end }, endsAt: { gt: day.start } }));
  const existingBlocks = await tx.scheduleBlock.findMany({
    where: {
      userId,
      status: { in: ["planned", "completed"] },
      ...(options.excludeBlockId ? { id: { not: options.excludeBlockId } } : {}),
      OR: dayClauses,
    },
    select: { startsAt: true, endsAt: true },
  });
  const externalEvents = await tx.calendarExternalEvent.findMany({
    where: {
      connection: { userId, status: "active" },
      status: { not: "cancelled" },
      OR: dayRanges.map((day) => ({ startAt: { lt: day.end }, endAt: { gt: day.start } })),
    },
    select: { startAt: true, endAt: true },
  });

  return {
    timezone: user.timezone,
    availability,
    maxDailyWorkMinutes: preferences?.maxDailyWorkMinutes ?? 360,
    busy: [
      ...existingBlocks.map((block) => ({ start: block.startsAt, end: block.endsAt })),
      ...externalEvents.map((event) => ({ start: event.startAt, end: event.endAt })),
    ],
  };
}

export type ScheduleTaskDependency = { id: string; title: string; status: string };
export type ScheduleTaskDependencies = { id: string; title: string; dependencies: ScheduleTaskDependency[] };

/**
 * Enforce prerequisite ordering for exact-time writes and selected plan blocks.
 * Existing planned prerequisite blocks and blocks submitted in the same commit
 * are considered; a completed prerequisite is accepted from task status only.
 */
export function assertTaskDependenciesScheduledBefore(
  blocks: Array<{ taskId: string; startsAt: Date; endsAt: Date }>,
  tasks: ScheduleTaskDependencies[],
  existingDependencyBlocks: Array<{ taskId: string | null; endsAt: Date }>,
) {
  const taskById = new Map(tasks.map((task) => [task.id, task] as const));
  const existingEndByTask = new Map<string, number>();
  for (const block of existingDependencyBlocks) {
    if (!block.taskId) continue;
    existingEndByTask.set(block.taskId, Math.max(existingEndByTask.get(block.taskId) ?? Number.NEGATIVE_INFINITY, block.endsAt.getTime()));
  }
  const submittedEndByTask = new Map<string, number>();
  for (const block of blocks) {
    submittedEndByTask.set(block.taskId, Math.max(submittedEndByTask.get(block.taskId) ?? Number.NEGATIVE_INFINITY, block.endsAt.getTime()));
  }
  for (const block of blocks) {
    const task = taskById.get(block.taskId);
    if (!task) throw AppError.conflict("One or more tasks are no longer available for scheduling", "TASK_NOT_SCHEDULABLE");
    for (const dependency of task.dependencies) {
      if (dependency.status === "done") continue;
      const latestEnd = Math.max(
        existingEndByTask.get(dependency.id) ?? Number.NEGATIVE_INFINITY,
        submittedEndByTask.get(dependency.id) ?? Number.NEGATIVE_INFINITY,
      );
      if (!Number.isFinite(latestEnd) || block.startsAt.getTime() < latestEnd) {
        throw AppError.conflict(`Schedule the prerequisite "${dependency.title}" before its dependent task "${task.title}"`, "TASK_DEPENDENCY_BLOCKED");
      }
    }
  }
}
