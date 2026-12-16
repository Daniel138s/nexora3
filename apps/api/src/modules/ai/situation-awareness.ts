import { addDays, localDate, zonedTimeToUtc } from "../../common/utils/time.js";
import { prisma, type Prisma } from "../../infrastructure/prisma.js";
import { deriveSituationSignals } from "./situation-rules.js";

export { deriveSituationSignals } from "./situation-rules.js";
export type { SituationInput, SituationSignal } from "./situation-rules.js";

function dateOnly(date: { year: number; month: number; day: number }): Date {
  return new Date(Date.UTC(date.year, date.month - 1, date.day));
}

/** Builds a bounded, user-scoped snapshot for Chat and Agent contexts. */
export async function buildPersonalSituation(
  userId: string,
  timezone: string,
  dailyCapacityMinutes: number,
  now = new Date(),
  options: { includeRecentEpisodes?: boolean } = {},
) {
  const includeRecentEpisodes = options.includeRecentEpisodes ?? true;
  const today = localDate(now, timezone);
  const tomorrow = addDays(today, 1);
  const dayStart = zonedTimeToUtc(today, timezone);
  const dayEnd = zonedTimeToUtc(tomorrow, timezone);
  const since7Days = new Date(now.getTime() - 7 * 86_400_000);
  const since14Days = new Date(now.getTime() - 14 * 86_400_000);
  const since30Days = new Date(now.getTime() - 30 * 86_400_000);
  const routineStartDate = dateOnly(addDays(today, -13));
  const routineEndDate = dateOnly(tomorrow);
  // Situational awareness follows the same user-wide scope as My Work:
  // personal tasks plus team tasks assigned to this user. Guest workspaces are
  // read-only and therefore excluded from workload/capacity signals.
  const memberships = await prisma.workspaceMember.findMany({
    where: { userId },
    select: {
      workspaceId: true,
      role: true,
      workspace: { select: { type: true, ownerId: true } },
    },
  });
  const personalWorkspaceIds = memberships
    .filter((item) => item.workspace.type === "personal" && item.workspace.ownerId === userId)
    .map((item) => item.workspaceId);
  const teamWorkspaceIds = memberships
    .filter((item) => item.workspace.type === "team" && item.role !== "guest")
    .map((item) => item.workspaceId);
  const workspaceIds = [...new Set([...personalWorkspaceIds, ...teamWorkspaceIds])];
  const taskScopeClauses: Prisma.TaskWhereInput[] = [];
  if (personalWorkspaceIds.length > 0) taskScopeClauses.push({ workspaceId: { in: personalWorkspaceIds }, userId });
  if (teamWorkspaceIds.length > 0) taskScopeClauses.push({ workspaceId: { in: teamWorkspaceIds }, assigneeId: userId });
  const taskScope: Prisma.TaskWhereInput | null = taskScopeClauses.length > 0 ? { OR: taskScopeClauses } : null;
  const countTasks = (extra: Prisma.TaskWhereInput) => taskScope
    ? prisma.task.count({ where: { AND: [taskScope, extra] } })
    : Promise.resolve(0);

  const [overdueTasks, completedTasksLast7Days, completedTasksPrevious7Days, dueTodayTasks, routines, focusSessions, blocks, externalEvents, recentCompletedTasks] = await Promise.all([
    countTasks({ status: { in: ["todo", "in_progress"] }, dueAt: { lt: now } }),
    countTasks({ status: "done", completedAt: { gte: since7Days, lte: now } }),
    countTasks({ status: "done", completedAt: { gte: since14Days, lt: since7Days } }),
    countTasks({ status: { in: ["todo", "in_progress"] }, dueAt: { gte: dayStart, lt: dayEnd } }),
    prisma.routineOccurrence.findMany({
      where: { userId, occurrenceDate: { gte: routineStartDate, lt: routineEndDate } },
      orderBy: { occurrenceDate: "desc" },
      take: 40,
      select: { status: true, occurrenceDate: true, routine: { select: { title: true } } },
    }),
    workspaceIds.length > 0 ? prisma.focusSession.findMany({
      where: { userId, workspaceId: { in: workspaceIds }, mode: "focus", status: "completed", startedAt: { gte: since30Days, lte: now } },
      orderBy: { startedAt: "desc" },
      take: 30,
      select: { title: true, startedAt: true, elapsedSeconds: true, qualityRating: true },
    }) : Promise.resolve([]),
    workspaceIds.length > 0 ? prisma.scheduleBlock.findMany({
      where: { userId, status: "planned", startsAt: { lt: dayEnd }, endsAt: { gt: dayStart } },
      take: 80,
      select: { startsAt: true, endsAt: true },
    }) : Promise.resolve([]),
    prisma.calendarExternalEvent.findMany({
      where: {
        connection: { userId, status: "active" },
        status: { not: "cancelled" },
        startAt: { lt: dayEnd },
        endAt: { gt: dayStart },
      },
      take: 80,
      select: { startAt: true, endAt: true },
    }),
    taskScope && includeRecentEpisodes ? prisma.task.findMany({
      where: { AND: [taskScope, { status: "done", completedAt: { gte: since7Days, lte: now } }] },
      orderBy: [{ completedAt: "desc" }, { id: "desc" }],
      take: 12,
      select: { id: true, title: true, completedAt: true },
    }) : Promise.resolve([]),
  ]);

  // Count the union of internal blocks and external calendar events so a
  // duplicated/overlapping event cannot inflate the user's planned workload.
  const intervals = [...blocks.map((block) => ({ start: block.startsAt, end: block.endsAt })), ...externalEvents.map((event) => ({ start: event.startAt, end: event.endAt }))]
    .map((interval) => ({
      start: Math.max(interval.start.getTime(), dayStart.getTime()),
      end: Math.min(interval.end.getTime(), dayEnd.getTime()),
    }))
    .filter((interval) => interval.end > interval.start)
    .sort((a, b) => a.start - b.start || a.end - b.end);
  let plannedMilliseconds = 0;
  let currentInterval: { start: number; end: number } | null = null;
  for (const interval of intervals) {
    if (!currentInterval) currentInterval = { ...interval };
    else if (interval.start <= currentInterval.end) currentInterval.end = Math.max(currentInterval.end, interval.end);
    else {
      plannedMilliseconds += currentInterval.end - currentInterval.start;
      currentInterval = { ...interval };
    }
  }
  if (currentInterval) plannedMilliseconds += currentInterval.end - currentInterval.start;
  const plannedMinutesToday = Math.round(plannedMilliseconds / 60_000);

  const signals = deriveSituationSignals({
    now,
    overdueTasks,
    completedTasksLast7Days,
    completedTasksPrevious7Days,
    dueTodayTasks,
    plannedMinutesToday,
    dailyCapacityMinutes,
    routineStatuses: routines.map((item) => item.status),
    focusSessions,
    timezone,
  });
  return {
    ...signals,
    ...(includeRecentEpisodes ? { recentEpisodes: {
      taskCompletions: recentCompletedTasks.map((task) => ({ id: task.id, title: task.title, completedAt: task.completedAt?.toISOString() ?? null })),
      routineOccurrences: routines
        .filter((item) => item.status !== "planned")
        .slice(0, 12)
        .map((item) => ({ title: item.routine.title, date: item.occurrenceDate.toISOString(), status: item.status })),
      focusSessions: focusSessions.slice(0, 10).map((session) => ({
        title: session.title,
        startedAt: session.startedAt.toISOString(),
        elapsedSeconds: session.elapsedSeconds,
        qualityRating: session.qualityRating,
      })),
    } } : {}),
  };
}
