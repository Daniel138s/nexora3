import { addDays, localDate, zonedTimeToUtc } from "../../common/utils/time.js";
import { prisma } from "../../infrastructure/prisma.js";
import { loadProgress } from "../goals/goal.service.js";
import { getWorkspaceAccess } from "../workspaces/workspace-access.js";

export async function getDashboard(userId: string, now = new Date(), requestedWorkspaceId?: string) {
  const workspace = await getWorkspaceAccess(userId, requestedWorkspaceId);
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { timezone: true } });
  const timezone = user.timezone;
  const workspaceTimezone = workspace.timezone;

  const today = localDate(now, timezone);
  const dayStart = zonedTimeToUtc(today, timezone);
  const dayEnd = zonedTimeToUtc(addDays(today, 1), timezone);
  const weekAgo = new Date(now.getTime() - 7 * 86_400_000);
  const open = { in: ["todo", "in_progress"] as ("todo" | "in_progress")[] };

  const [byStatus, overdue, dueToday, doneThisWeek, todayBlocks, todayExternalEvents, upcomingBlocks, upcomingExternalEvents, goals] =
    await Promise.all([
      prisma.task.groupBy({ by: ["status"], where: { workspaceId: workspace.id }, _count: { _all: true } }),
      prisma.task.count({ where: { workspaceId: workspace.id, status: open, dueAt: { lt: now } } }),
      prisma.task.count({ where: { workspaceId: workspace.id, status: open, dueAt: { gte: dayStart, lt: dayEnd } } }),
      prisma.task.count({ where: { workspaceId: workspace.id, status: "done", completedAt: { gte: weekAgo } } }),
      prisma.scheduleBlock.findMany({
        where: { userId, workspaceId: workspace.id, status: { in: ["planned", "completed"] }, startsAt: { lt: dayEnd }, endsAt: { gt: dayStart } },
        orderBy: { startsAt: "asc" },
      }),
      prisma.calendarExternalEvent.findMany({
        where: { connection: { userId, workspaceId: workspace.id, status: "active" }, status: { not: "cancelled" }, startAt: { lt: dayEnd }, endAt: { gt: dayStart } },
        orderBy: { startAt: "asc" },
        take: 20,
        select: { id: true, title: true, startAt: true, endAt: true, status: true, isAllDay: true, location: true, htmlLink: true, connection: { select: { provider: true } } },
      }),
      prisma.scheduleBlock.findMany({
        where: { userId, workspaceId: workspace.id, status: "planned", startsAt: { gte: now } },
        orderBy: { startsAt: "asc" },
        take: 5,
      }),
      prisma.calendarExternalEvent.findMany({
        where: { connection: { userId, workspaceId: workspace.id, status: "active" }, status: { not: "cancelled" }, startAt: { gte: now } },
        orderBy: { startAt: "asc" },
        take: 5,
        select: { id: true, title: true, startAt: true, endAt: true, status: true, isAllDay: true, location: true, htmlLink: true, connection: { select: { provider: true } } },
      }),
      prisma.goal.findMany({
        where: { workspaceId: workspace.id, status: "active" },
        orderBy: [{ deadline: "asc" }, { createdAt: "desc" }],
        take: 5,
      }),
    ]);

  const todayCalendar = [
    ...todayBlocks.map((block) => ({ ...block, kind: "schedule_block" as const, source: "nexora" as const })),
    ...todayExternalEvents.map((event) => ({ id: event.id, title: event.title, startsAt: event.startAt, endsAt: event.endAt, status: event.status, isAllDay: event.isAllDay, location: event.location, htmlLink: event.htmlLink, kind: "external_event" as const, source: event.connection.provider })),
  ].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  const upcomingCalendar = [
    ...upcomingBlocks.map((block) => ({ ...block, kind: "schedule_block" as const, source: "nexora" as const })),
    ...upcomingExternalEvents.map((event) => ({ id: event.id, title: event.title, startsAt: event.startAt, endsAt: event.endAt, status: event.status, isAllDay: event.isAllDay, location: event.location, htmlLink: event.htmlLink, kind: "external_event" as const, source: event.connection.provider })),
  ].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime()).slice(0, 5);
  const visibleGoals = goals;
  const progress = await loadProgress(visibleGoals, now);

  const counts = { todo: 0, in_progress: 0, done: 0, cancelled: 0 };
  for (const row of byStatus) counts[row.status] = row._count._all;

  return {
    timezone,
    workspaceTimezone,
    tasks: { ...counts, overdue, dueToday, doneThisWeek },
    today: { date: dayStart, blocks: todayCalendar },
    upcomingBlocks: upcomingCalendar,
    goals: visibleGoals.map((g) => ({
      id: g.id,
      title: g.title,
      deadline: g.deadline,
      progress: progress.get(g.id),
    })),
  };
}
