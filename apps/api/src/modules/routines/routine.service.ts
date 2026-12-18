import { AppError } from "../../common/errors/app-error.js";
import { lockUserMutation } from "../../common/utils/lock-user.js";
import { parseHm, toLocalIsoDate, zonedTimeToUtc } from "../../common/utils/time.js";
import { assertPlanCapacity } from "../billing/entitlements.js";
import { prisma, type Prisma } from "../../infrastructure/prisma.js";
import { getUserTimezone } from "../users/user.service.js";
import { getPersonalWorkspaceId } from "../workspaces/workspace-access.js";
import { assertUserCalendarConnectionsFresh } from "../schedule/schedule-policy.js";
import { calculateRoutineProgress } from "./routine-progress.js";
import { generateOccurrenceDates, isoDate, type RoutineRule } from "./routine-recurrence.js";
import type {
  CreateRoutineInput,
  ListRoutineOccurrencesQuery,
  OccurrenceStatusInput,
  UpdateRoutineInput,
} from "./routine.schema.js";

const DAY_MS = 86_400_000;
const MAX_OCCURRENCE_RANGE_DAYS = 62;
const HISTORY_DAYS = 365;
const FUTURE_DAYS = 62;

type RoutineRow = Awaited<ReturnType<typeof prisma.routine.findFirstOrThrow>>;

function utcDate(date: string) {
  return new Date(`${date}T00:00:00.000Z`);
}

function addIsoDays(date: string, days: number) {
  const value = utcDate(date);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function routineRule(routine: RoutineRow): RoutineRule {
  return {
    frequency: routine.frequency,
    interval: routine.interval,
    weekdays: routine.weekdays,
    dayOfMonth: routine.dayOfMonth,
    startDate: routine.startDate,
    endDate: routine.endDate,
  };
}

function occurrenceTimes(date: string, timeOfDay: string | null, durationMinutes: number, timezone: string) {
  if (!timeOfDay) return { startsAt: null, endsAt: null };
  const { hour, minute } = parseHm(timeOfDay);
  const { year, month, day } = {
    year: Number(date.slice(0, 4)),
    month: Number(date.slice(5, 7)),
    day: Number(date.slice(8, 10)),
  };
  const startsAt = zonedTimeToUtc({ year, month, day, hour, minute }, timezone);
  return { startsAt, endsAt: new Date(startsAt.getTime() + durationMinutes * 60_000) };
}

async function ensureCalendarBlock(userId: string, occurrenceId: string, now = new Date()) {
  const occurrence = await prisma.routineOccurrence.findFirst({
    where: { id: occurrenceId, userId, status: "planned", startsAt: { not: null }, endsAt: { gt: now } },
    include: { routine: { select: { title: true } }, scheduleBlock: { select: { id: true } } },
  });
  if (!occurrence || occurrence.scheduleBlock) return;
  await ensureCalendarBlocks(userId, [occurrence], now);
}

async function ensureCalendarBlocks(
  userId: string,
  occurrences: Array<{
    id: string;
    startsAt: Date | null;
    endsAt: Date | null;
    routine: { title: string };
    scheduleBlock: { id: string } | null;
  }>,
  now = new Date(),
) {
  const candidates = occurrences
    .filter((item) => !item.scheduleBlock && item.startsAt && item.endsAt && item.endsAt > now)
    .sort((a, b) => a.startsAt!.getTime() - b.startsAt!.getTime());
  if (candidates.length === 0) return;

  const workspaceId = await getPersonalWorkspaceId(userId);
  try {
    await prisma.$transaction(async (tx) => {
      await lockUserMutation(tx, userId);
      await assertUserCalendarConnectionsFresh(tx, userId, now);
      const earliest = candidates[0]!.startsAt!;
      const latest = candidates.reduce((max, item) => item.endsAt! > max ? item.endsAt! : max, candidates[0]!.endsAt!);
      // Prisma interactive transactions use one PostgreSQL connection. Keep its
      // queries sequential instead of concurrently calling client.query() on it.
      const busy = await tx.scheduleBlock.findMany({
        where: {
          userId,
          status: { in: ["planned", "completed"] },
          startsAt: { lt: latest },
          endsAt: { gt: earliest },
        },
        select: { startsAt: true, endsAt: true },
      });
      const externalEvents = await tx.calendarExternalEvent.findMany({
        where: { connection: { userId, status: "active" }, status: { not: "cancelled" }, startAt: { lt: latest }, endAt: { gt: earliest } },
        select: { startAt: true, endAt: true },
      });
      const occupied = [
        ...busy.map((item) => ({ start: item.startsAt, end: item.endsAt })),
        ...externalEvents.map((event) => ({ start: event.startAt, end: event.endAt })),
      ];

      for (const item of candidates) {
        const start = item.startsAt!;
        const end = item.endsAt!;
        // The candidate list was read before the transaction. Recheck it after
        // acquiring the user lock so a concurrent skip/archive/reschedule cannot
        // create a calendar block for an occurrence that is no longer eligible.
        const current = await tx.routineOccurrence.findFirst({
          where: { id: item.id, userId, status: "planned", startsAt: start, endsAt: end },
          select: { id: true, routine: { select: { title: true, isActive: true } } },
        });
        if (!current || !current.routine.isActive) continue;
        if (occupied.some((block) => start < block.end && end > block.start)) continue;
        const alreadyLinked = await tx.scheduleBlock.findUnique({ where: { routineOccurrenceId: item.id }, select: { id: true } });
        if (alreadyLinked) continue;
        await tx.scheduleBlock.create({
          data: {
            workspaceId,
            userId,
            title: current.routine.title,
            startsAt: start,
            endsAt: end,
            routineOccurrenceId: item.id,
          },
        });
        occupied.push({ start, end });
      }
    });
  } catch (error) {
    // Routine occurrences remain visible as unscheduled/conflicted until the
    // user restores calendar sync; never create blocks from stale busy-time data.
    if (error instanceof AppError && error.code === "CALENDAR_SYNC_REQUIRED") return;
    throw error;
  }
}

async function markOverdueOccurrencesInTransaction(
  tx: Prisma.TransactionClient,
  userId: string,
  routineId: string,
  today: string,
  now: Date,
) {
  const todayDate = utcDate(today);
  const overdue = await tx.routineOccurrence.findMany({
    where: {
      userId,
      routineId,
      status: "planned",
      OR: [
        { occurrenceDate: { lt: todayDate } },
        { occurrenceDate: todayDate, endsAt: { not: null, lt: now } },
      ],
    },
    select: { id: true },
  });
  if (overdue.length === 0) return;

  const ids = overdue.map((item) => item.id);
  const claimed = await tx.routineOccurrence.updateMany({
    where: { id: { in: ids }, userId, status: "planned" },
    data: { status: "missed", completedAt: null, skippedAt: null },
  });
  if (claimed.count === 0) return;
  await tx.scheduleBlock.updateMany({
    where: { userId, routineOccurrenceId: { in: ids }, status: "planned" },
    data: { status: "missed", version: { increment: 1 } },
  });
}

async function markOverdueOccurrences(userId: string, routineId: string, today: string, now = new Date()) {
  await prisma.$transaction(async (tx) => {
    await lockUserMutation(tx, userId);
    await markOverdueOccurrencesInTransaction(tx, userId, routineId, today, now);
  });
}

async function syncRoutineOccurrences(userId: string, routine: RoutineRow, timezone: string, now = new Date()) {
  const today = toLocalIsoDate(now, timezone);
  const historyStart = addIsoDays(today, -HISTORY_DAYS);
  const createdOn = toLocalIsoDate(routine.createdAt, timezone);
  const from = [isoDate(routine.startDate), historyStart, createdOn].sort().at(-1)!;
  const futureEnd = addIsoDays(today, FUTURE_DAYS);
  const to = routine.endDate && isoDate(routine.endDate) < futureEnd ? isoDate(routine.endDate) : futureEnd;

  const dates = routine.isActive ? generateOccurrenceDates(routineRule(routine), from, to) : [];
  if (dates.length > 0) {
    await prisma.routineOccurrence.createMany({
      data: dates.map((date) => {
        const times = occurrenceTimes(date, routine.timeOfDay, routine.durationMinutes, timezone);
        return {
          userId,
          routineId: routine.id,
          occurrenceDate: utcDate(date),
          ...times,
          status: "planned" as const,
        };
      }),
      skipDuplicates: true,
    });
  }

  const todayDate = utcDate(today);
  await markOverdueOccurrences(userId, routine.id, today, now);

  if (routine.isActive) {
    const upcoming = await prisma.routineOccurrence.findMany({
      where: { userId, routineId: routine.id, occurrenceDate: { gte: todayDate }, status: "planned" },
      select: { id: true, startsAt: true, endsAt: true, routine: { select: { title: true } }, scheduleBlock: { select: { id: true } } },
      orderBy: { occurrenceDate: "asc" },
    });
    await ensureCalendarBlocks(userId, upcoming, now);
  }
}

async function syncUserRoutines(userId: string, now = new Date()) {
  const [timezone, routines] = await Promise.all([
    getUserTimezone(userId),
    prisma.routine.findMany({
      where: { userId, isActive: true },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    }),
  ]);
  // Process in a stable order so two routines at the same clock time do not race for a slot.
  for (const routine of routines) await syncRoutineOccurrences(userId, routine, timezone, now);
  return { timezone, routines };
}

async function getOwnedRoutine(userId: string, id: string) {
  const routine = await prisma.routine.findFirst({ where: { id, userId } });
  if (!routine) throw AppError.notFound("Routine");
  return routine;
}

function validateMergedRoutine(routine: {
  frequency: "daily" | "weekly" | "monthly";
  weekdays: number[];
  startDate: Date;
  endDate: Date | null;
}) {
  if (routine.frequency === "weekly" && routine.weekdays.length === 0) {
    throw AppError.badRequest("Choose at least one weekday for a weekly routine", [
      { field: "weekdays", message: "Choose at least one weekday" },
    ]);
  }
  if (routine.endDate && isoDate(routine.endDate) < isoDate(routine.startDate)) {
    throw AppError.badRequest("End date must be on or after the start date", [
      { field: "endDate", message: "End date must be on or after the start date" },
    ]);
  }
}

function statsFor(occurrences: { occurrenceDate: Date; status: "planned" | "completed" | "skipped" | "missed" }[], today: string) {
  return calculateRoutineProgress(occurrences, today);
}

export async function createRoutine(userId: string, input: CreateRoutineInput) {
  if (input.timeOfDay) await assertUserCalendarConnectionsFresh(prisma, userId);
  const routine = await prisma.$transaction(async (tx) => {
    await lockUserMutation(tx, userId);
    const activeCount = await tx.routine.count({ where: { userId, isActive: true } });
    await assertPlanCapacity(tx, userId, "activeRoutines", activeCount);
    return tx.routine.create({
      data: {
        userId,
        title: input.title,
        description: input.description ?? null,
        frequency: input.frequency,
        interval: input.interval,
        weekdays: input.frequency === "weekly" ? [...new Set(input.weekdays)] : [],
        dayOfMonth: input.frequency === "monthly" ? (input.dayOfMonth ?? Number(input.startDate.slice(8, 10))) : null,
        startDate: utcDate(input.startDate),
        endDate: input.endDate ? utcDate(input.endDate) : null,
        timeOfDay: input.timeOfDay ?? null,
        durationMinutes: input.durationMinutes,
      },
    });
  });
  return getRoutineSummary(userId, routine.id, new Date());
}

export async function listRoutines(userId: string, now = new Date()) {
  const { timezone, routines: active } = await syncUserRoutines(userId, now);
  const inactive = await prisma.routine.findMany({
    where: { userId, isActive: false },
    orderBy: { updatedAt: "desc" },
  });
  const routines = [...active, ...inactive];
  if (routines.length === 0) return [];

  const today = toLocalIsoDate(now, timezone);
  const todayDate = utcDate(today);
  const historyStart = utcDate(addIsoDays(today, -HISTORY_DAYS));
  // Load all routine history in one query. The old implementation executed
  // one history query per routine (plus one per inactive routine), which made
  // the list endpoint increasingly expensive as a user's routines grew.
  const occurrences = await prisma.routineOccurrence.findMany({
    where: {
      userId,
      routineId: { in: routines.map((routine) => routine.id) },
      occurrenceDate: { gte: historyStart },
    },
    orderBy: [{ occurrenceDate: "asc" }, { id: "asc" }],
    include: { scheduleBlock: { select: { id: true } } },
  });

  const byRoutine = new Map<string, typeof occurrences>();
  for (const occurrence of occurrences) {
    const list = byRoutine.get(occurrence.routineId) ?? [];
    list.push(occurrence);
    byRoutine.set(occurrence.routineId, list);
  }

  return routines.map((routine) => {
    const ownOccurrences = byRoutine.get(routine.id) ?? [];
    const upcomingOccurrences = routine.isActive
      ? ownOccurrences
          .filter((item) => item.occurrenceDate >= todayDate)
          .slice(0, 7)
          .map((item) => ({
            ...item,
            calendarConflict: item.status === "planned" && Boolean(item.startsAt) && !item.scheduleBlock,
          }))
      : [];
    return {
      ...routine,
      stats: statsFor(ownOccurrences, today),
      upcomingOccurrences,
    };
  });
}

async function getRoutineSummary(userId: string, id: string, now: Date) {
  const [timezone, routine] = await Promise.all([
    getUserTimezone(userId),
    prisma.routine.findFirst({ where: { id, userId } }),
  ]);
  if (!routine) throw AppError.notFound("Routine");

  // A create/update response should only synchronize and summarize the
  // requested routine, not every other routine owned by the user.
  await syncRoutineOccurrences(userId, routine, timezone, now);
  const today = toLocalIsoDate(now, timezone);
  const todayDate = utcDate(today);
  const historyStart = utcDate(addIsoDays(today, -HISTORY_DAYS));
  const occurrences = await prisma.routineOccurrence.findMany({
    where: { userId, routineId: id, occurrenceDate: { gte: historyStart } },
    orderBy: [{ occurrenceDate: "asc" }, { id: "asc" }],
    include: { scheduleBlock: { select: { id: true } } },
  });
  return {
    ...routine,
    stats: statsFor(occurrences, today),
    upcomingOccurrences: routine.isActive
      ? occurrences
          .filter((item) => item.occurrenceDate >= todayDate)
          .slice(0, 7)
          .map((item) => ({
            ...item,
            calendarConflict: item.status === "planned" && Boolean(item.startsAt) && !item.scheduleBlock,
          }))
      : [],
  };
}

export async function updateRoutine(userId: string, id: string, input: UpdateRoutineInput) {
  const existing = await getOwnedRoutine(userId, id);
  const timezone = await getUserTimezone(userId);
  const data: Prisma.RoutineUpdateInput = {};
  if (input.title !== undefined) data.title = input.title;
  if (input.description !== undefined) data.description = input.description;
  if (input.frequency !== undefined) data.frequency = input.frequency;
  if (input.interval !== undefined) data.interval = input.interval;
  if (input.weekdays !== undefined) data.weekdays = [...new Set(input.weekdays)];
  if (input.dayOfMonth !== undefined) data.dayOfMonth = input.dayOfMonth;
  if (input.startDate !== undefined) data.startDate = utcDate(input.startDate);
  if (input.endDate !== undefined) data.endDate = input.endDate === null ? null : utcDate(input.endDate);
  if (input.timeOfDay !== undefined) data.timeOfDay = input.timeOfDay;
  if (input.durationMinutes !== undefined) data.durationMinutes = input.durationMinutes;
  if (input.isActive !== undefined) data.isActive = input.isActive;

  const mergedRule = {
    frequency: input.frequency ?? existing.frequency,
    weekdays: input.weekdays ?? existing.weekdays,
    startDate: input.startDate !== undefined ? utcDate(input.startDate) : existing.startDate,
    endDate: input.endDate !== undefined ? (input.endDate === null ? null : utcDate(input.endDate)) : existing.endDate,
  };
  validateMergedRoutine(mergedRule);

  const now = new Date();
  const today = toLocalIsoDate(now, timezone);
  const scheduleChanged = [
    input.frequency, input.interval, input.weekdays, input.dayOfMonth, input.startDate,
    input.endDate, input.timeOfDay, input.durationMinutes, input.isActive,
  ].some((value) => value !== undefined);
  const nextTimeOfDay = input.timeOfDay !== undefined ? input.timeOfDay : existing.timeOfDay;
  const nextIsActive = input.isActive ?? existing.isActive;
  if (scheduleChanged && nextIsActive && nextTimeOfDay) await assertUserCalendarConnectionsFresh(prisma, userId, now);
  await prisma.$transaction(async (tx) => {
    await lockUserMutation(tx, userId);
    const current = await tx.routine.findFirst({ where: { id, userId }, select: { id: true, isActive: true } });
    if (!current) throw AppError.notFound("Routine");
    if (input.isActive === true && !current.isActive) {
      const activeCount = await tx.routine.count({ where: { userId, isActive: true } });
      await assertPlanCapacity(tx, userId, "activeRoutines", activeCount);
    }
    const result = await tx.routine.update({ where: { id }, data });

    if (scheduleChanged) {
      await markOverdueOccurrencesInTransaction(tx, userId, id, today, now);
      await tx.routineOccurrence.deleteMany({
        where: {
          userId,
          routineId: id,
          status: "planned",
          occurrenceDate: { gte: utcDate(today) },
        },
      });
    }
    if (input.title !== undefined) {
      await tx.scheduleBlock.updateMany({
        where: { userId, routineOccurrence: { routineId: id, status: "planned" }, status: "planned" },
        data: { title: result.title, version: { increment: 1 } },
      });
    }
    return result;
  });
  return getRoutineSummary(userId, id, new Date());
}

export async function archiveRoutine(userId: string, id: string) {
  const timezone = await getUserTimezone(userId);
  const now = new Date();
  const today = toLocalIsoDate(now, timezone);
  await prisma.$transaction(async (tx) => {
    await lockUserMutation(tx, userId);
    const current = await tx.routine.findFirst({ where: { id, userId }, select: { id: true } });
    if (!current) throw AppError.notFound("Routine");
    await markOverdueOccurrencesInTransaction(tx, userId, id, today, now);
    await tx.routine.update({ where: { id }, data: { isActive: false } });
    await tx.routineOccurrence.deleteMany({
      where: { userId, routineId: id, status: "planned", occurrenceDate: { gte: utcDate(today) } },
    });
  });
}

export async function listRoutineOccurrences(userId: string, query: ListRoutineOccurrencesQuery, now = new Date()) {
  const timezone = await getUserTimezone(userId);
  const today = toLocalIsoDate(now, timezone);
  const from = query.from ?? today;
  const to = query.to ?? addIsoDays(from, 30);
  if (to <= from) throw AppError.badRequest("`to` must be after `from`");
  if ((utcDate(to).getTime() - utcDate(from).getTime()) / DAY_MS > MAX_OCCURRENCE_RANGE_DAYS) {
    throw AppError.badRequest(`The requested occurrence range cannot exceed ${MAX_OCCURRENCE_RANGE_DAYS} days`);
  }

  const routines = await prisma.routine.findMany({
    where: { userId, isActive: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  // Stable sequential synchronization avoids races for routines with the same
  // clock time; calendar blocks remain unique under the shared user lock.
  for (const routine of routines) await syncRoutineOccurrences(userId, routine, timezone, now);
  return prisma.routineOccurrence.findMany({
    where: {
      userId,
      occurrenceDate: { gte: utcDate(from), lt: utcDate(to) },
    },
    include: {
      routine: { select: { id: true, title: true, frequency: true, timeOfDay: true, durationMinutes: true, isActive: true } },
      scheduleBlock: { select: { id: true, status: true } },
    },
    orderBy: [{ occurrenceDate: "asc" }, { startsAt: "asc" }, { id: "asc" }],
  }).then((items) => items.map((item) => ({
    ...item,
    calendarConflict: item.status === "planned" && Boolean(item.startsAt) && !item.scheduleBlock,
  })));
}

export async function setRoutineOccurrenceStatus(
  userId: string,
  routineId: string,
  occurrenceId: string,
  input: OccurrenceStatusInput,
) {
  await getOwnedRoutine(userId, routineId);
  const now = new Date();
  let shouldEnsureBlock = false;

  await prisma.$transaction(async (tx) => {
    await lockUserMutation(tx, userId);
    const occurrence = await tx.routineOccurrence.findFirst({
      where: { id: occurrenceId, routineId, userId },
      include: { scheduleBlock: true },
    });
    if (!occurrence) throw AppError.notFound("Routine occurrence");

    if (input.status === "planned" && occurrence.scheduleBlock) {
      await assertUserCalendarConnectionsFresh(tx, userId, now);
      const block = occurrence.scheduleBlock;
      const conflicts = await tx.scheduleBlock.findMany({
        where: {
          userId,
          id: { not: block.id },
          status: { in: ["planned", "completed"] },
          startsAt: { lt: block.endsAt },
          endsAt: { gt: block.startsAt },
        },
        select: { id: true },
      });
      const externalConflicts = await tx.calendarExternalEvent.findMany({
        where: { connection: { userId, status: "active" }, status: { not: "cancelled" }, startAt: { lt: block.endsAt }, endAt: { gt: block.startsAt } },
        select: { id: true },
      });
      if (conflicts.length || externalConflicts.length) {
        throw new AppError("Reopening this routine would overlap another calendar block", 409, {
          code: "SCHEDULE_CONFLICT",
        });
      }
      await tx.scheduleBlock.update({ where: { id: block.id }, data: { status: "planned", version: { increment: 1 }, lockedByUser: true, createdByAI: false } });
    } else if (input.status === "planned" && occurrence.startsAt && occurrence.endsAt) {
      shouldEnsureBlock = true;
    }

    await tx.routineOccurrence.update({
      where: { id: occurrence.id },
      data: {
        status: input.status,
        completedAt: input.status === "completed" ? now : null,
        skippedAt: input.status === "skipped" ? now : null,
        ...(input.note !== undefined ? { note: input.note } : {}),
      },
    });

    if (occurrence.scheduleBlock && input.status !== "planned") {
      await tx.scheduleBlock.update({
        where: { id: occurrence.scheduleBlock.id },
        data: {
          status: input.status === "completed"
            ? "completed"
            : input.status === "skipped"
              ? "cancelled"
              : "missed",
          version: { increment: 1 },
          lockedByUser: true,
          createdByAI: false,
        },
      });
    }
  });

  if (shouldEnsureBlock) await ensureCalendarBlock(userId, occurrenceId, now);
  return prisma.routineOccurrence.findFirstOrThrow({
    where: { id: occurrenceId, routineId, userId },
    include: { scheduleBlock: true },
  });
}
