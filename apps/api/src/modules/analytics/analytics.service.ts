import { canManageWorkspace, getWorkspaceAccess } from "../workspaces/workspace-access.js";
import { recommendUnassignedTaskCandidates, summarizeTeamCapacity } from "./team-intelligence.util.js";
import { addLocalDaysToInstant } from "../../common/utils/time.js";
import { prisma } from "../../infrastructure/prisma.js";
import { availabilitySchema, DEFAULT_AVAILABILITY, type AvailabilityWindow } from "../users/availability.js";
import { calculateAvailableMinutes, clipIntervalsToAvailability, mergeIntervalMinutes, summarizeTaskEffort, type MinuteInterval } from "./capacity.util.js";

const OPEN_STATUSES = ["todo", "in_progress"] as const;

export async function getWorkspaceOverview(userId: string, workspaceId: string, now = new Date()) {
  await getWorkspaceAccess(userId, workspaceId);
  const weekEnd = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
  const monthStart = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

  const [workspace, projectGroups, taskGroups, overdueTasks, dueSoonTasks, completedTasks, recentActivity, focus] = await Promise.all([
    prisma.workspace.findUniqueOrThrow({
      where: { id: workspaceId },
      select: { id: true, name: true, type: true, ownerId: true, timezone: true, _count: { select: { members: true, projects: true, tasks: true, documents: true } } },
    }),
    prisma.project.groupBy({ by: ["status"], where: { workspaceId }, _count: { _all: true } }),
    prisma.task.groupBy({ by: ["status"], where: { workspaceId }, _count: { _all: true } }),
    prisma.task.count({ where: { workspaceId, status: { in: [...OPEN_STATUSES] }, dueAt: { lt: now } } }),
    prisma.task.count({ where: { workspaceId, status: { in: [...OPEN_STATUSES] }, dueAt: { gte: now, lte: weekEnd } } }),
    prisma.task.findMany({
      where: { workspaceId, status: "done", completedAt: { gte: monthStart, lte: now } },
      select: { id: true, completedAt: true },
      orderBy: { completedAt: "asc" },
    }),
    prisma.workspaceActivity.findMany({
      where: { workspaceId },
      orderBy: { createdAt: "desc" },
      take: 12,
      include: { actor: { select: { id: true, name: true } } },
    }),
    prisma.focusSession.aggregate({
      where: { workspaceId, mode: "focus", status: "completed", endedAt: { gte: monthStart, lte: now } },
      _sum: { elapsedSeconds: true },
      _count: { _all: true },
    }),
  ]);

  const completionByDay = new Map<string, number>();
  for (const task of completedTasks) {
    if (!task.completedAt) continue;
    let day: string;
    try {
      day = new Intl.DateTimeFormat("en-CA", { timeZone: workspace.timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(task.completedAt);
    } catch {
      day = task.completedAt.toISOString().slice(0, 10);
    }
    completionByDay.set(day, (completionByDay.get(day) ?? 0) + 1);
  }

  return {
    workspace,
    projects: Object.fromEntries(projectGroups.map((row) => [row.status, row._count._all])),
    tasks: Object.fromEntries(taskGroups.map((row) => [row.status, row._count._all])),
    risks: { overdueTasks, dueSoonTasks },
    completedLast30Days: completedTasks.length,
    completionTrend: [...completionByDay.entries()].map(([date, count]) => ({ date, count })),
    focus: { completedSessions: focus._count._all, elapsedSeconds: focus._sum.elapsedSeconds ?? 0 },
    recentActivity,
  };
}

export async function getTeamCapacity(userId: string, workspaceId: string) {
  await getWorkspaceAccess(userId, workspaceId);
  const now = new Date();
  const members = await prisma.workspaceMember.findMany({
    where: { workspaceId },
    orderBy: [{ role: "asc" }, { joinedAt: "asc" }],
    select: {
      role: true,
      user: {
        select: {
          id: true, name: true, email: true, timezone: true,
          preferences: { select: { availability: true, maxDailyWorkMinutes: true, shareAvailabilityWithWorkspace: true } },
        },
      },
    },
  });
  const memberIds = members.map((member) => member.user.id);
  const weekEndByUser = new Map(members.map((member) => [member.user.id, addLocalDaysToInstant(now, member.user.timezone, 7)] as const));
  const queryWeekEnd = new Date(Math.max(now.getTime(), ...[...weekEndByUser.values()].map((date) => date.getTime())));
  const sharingMemberIds = members
    .filter((member) => member.user.preferences?.shareAvailabilityWithWorkspace)
    .map((member) => member.user.id);

  const [teamTasks, upcomingBlocks, focusByMember, externalCalendarEvents] = await Promise.all([
    prisma.task.findMany({
      where: { workspaceId, status: { in: [...OPEN_STATUSES] } },
      select: { id: true, assigneeId: true, estimatedMinutes: true, dueAt: true },
      orderBy: [{ assigneeId: "asc" }, { id: "asc" }],
    }),
    prisma.scheduleBlock.findMany({
      // Only blocks belonging to this team workspace are visible in its capacity
      // report. A member's personal-workspace schedule is never read here.
      where: { workspaceId, userId: { in: memberIds }, status: "planned", startsAt: { lt: queryWeekEnd }, endsAt: { gt: now } },
      select: { userId: true, taskId: true, startsAt: true, endsAt: true },
    }),
    prisma.focusSession.groupBy({
      by: ["userId"],
      where: { workspaceId, userId: { in: memberIds }, mode: "focus", status: "completed" },
      _sum: { elapsedSeconds: true },
    }),
    sharingMemberIds.length > 0
      ? prisma.calendarExternalEvent.findMany({
          // Calendar connections are user-owned. Only use the connection the
          // member explicitly associated with this workspace and only after
          // that member opted in to sharing aggregate availability.
          where: {
            connection: { userId: { in: sharingMemberIds }, workspaceId, status: "active" },
            status: { not: "cancelled" },
            startAt: { lt: queryWeekEnd },
            endAt: { gt: now },
          },
          select: { providerEventId: true, startAt: true, endAt: true, connection: { select: { userId: true, provider: true } } },
        })
      : Promise.resolve([]),
  ]);

  const focusMap = new Map(focusByMember.map((row) => [row.userId, row._sum.elapsedSeconds ?? 0] as const));
  const scheduledMinutesByUser = new Map<string, number>();
  const calendarBusyMinutesByUser = new Map<string, number>();
  const busyIntervalsByUser = new Map<string, MinuteInterval[]>();
  const scheduleIntervalsByUser = new Map<string, MinuteInterval[]>();
  const calendarEventKeysByUser = new Map<string, Set<string>>();
  const calendarIntervalsByUser = new Map<string, MinuteInterval[]>();
  const plannedMinutesByTask = new Map<string, number>();

  for (const block of upcomingBlocks) {
    const start = Math.max(now.getTime(), block.startsAt.getTime());
    const end = Math.min((weekEndByUser.get(block.userId) ?? queryWeekEnd).getTime(), block.endsAt.getTime());
    if (end <= start) continue;
    const minutes = Math.ceil((end - start) / 60_000);
    scheduledMinutesByUser.set(block.userId, (scheduledMinutesByUser.get(block.userId) ?? 0) + minutes);
    if (block.taskId) plannedMinutesByTask.set(block.taskId, (plannedMinutesByTask.get(block.taskId) ?? 0) + minutes);
    const intervals = scheduleIntervalsByUser.get(block.userId) ?? [];
    intervals.push({ start, end });
    scheduleIntervalsByUser.set(block.userId, intervals);
  }

  for (const event of externalCalendarEvents) {
    const memberId = event.connection.userId;
    const start = Math.max(now.getTime(), event.startAt.getTime());
    const end = Math.min((weekEndByUser.get(event.connection.userId) ?? queryWeekEnd).getTime(), event.endAt.getTime());
    if (end <= start) continue;
    const intervals = calendarIntervalsByUser.get(memberId) ?? [];
    intervals.push({ start, end });
    calendarIntervalsByUser.set(memberId, intervals);
    const eventKeys = calendarEventKeysByUser.get(memberId) ?? new Set<string>();
    eventKeys.add(`${event.connection.provider}:${event.providerEventId}`);
    calendarEventKeysByUser.set(memberId, eventKeys);
  }

  const availabilityByUser = new Map<string, AvailabilityWindow[]>();
  for (const { user } of members) {
    const parsedAvailability = availabilitySchema.safeParse(user.preferences?.availability);
    const availability = parsedAvailability.success ? parsedAvailability.data : DEFAULT_AVAILABILITY;
    availabilityByUser.set(user.id, availability);
    const clippedCalendar = user.preferences?.shareAvailabilityWithWorkspace
      ? clipIntervalsToAvailability(
          calendarIntervalsByUser.get(user.id) ?? [],
          now,
          weekEndByUser.get(user.id) ?? queryWeekEnd,
          user.timezone,
          availability,
        )
      : [];
    calendarBusyMinutesByUser.set(user.id, mergeIntervalMinutes(clippedCalendar));
    busyIntervalsByUser.set(user.id, [
      ...(scheduleIntervalsByUser.get(user.id) ?? []),
      ...clippedCalendar,
    ]);
  }
  const calendarEventsByUser = new Map<string, number>();
  for (const [memberId, eventKeys] of calendarEventKeysByUser) calendarEventsByUser.set(memberId, eventKeys.size);

  const taskEffortByAssignee = summarizeTaskEffort(teamTasks, plannedMinutesByTask, weekEndByUser, queryWeekEnd);
  const unassigned = taskEffortByAssignee.get(null) ?? { openTasks: 0, estimatedMinutes: 0, unplannedTaskMinutes: 0 };

  const result = members.map(({ user, role }) => {
    const effort = taskEffortByAssignee.get(user.id) ?? { openTasks: 0, estimatedMinutes: 0, unplannedTaskMinutes: 0 };
    const isSharingAvailability = user.preferences?.shareAvailabilityWithWorkspace === true;
    const availability = availabilityByUser.get(user.id) ?? DEFAULT_AVAILABILITY;
    const maxDailyWorkMinutes = user.preferences?.maxDailyWorkMinutes ?? 360;
    const availableMinutesNext7Days = isSharingAvailability
      ? calculateAvailableMinutes(now, weekEndByUser.get(user.id) ?? queryWeekEnd, user.timezone, availability, maxDailyWorkMinutes)
      : 0;
    const busyMinutesNext7Days = mergeIntervalMinutes(busyIntervalsByUser.get(user.id) ?? []);
    const workloadDemandMinutes = busyMinutesNext7Days + effort.unplannedTaskMinutes;
    const workloadPercent = !isSharingAvailability || availableMinutesNext7Days <= 0
      ? null
      : Math.round((workloadDemandMinutes / availableMinutesNext7Days) * 100);
    const availabilityStatus = !isSharingAvailability
      ? "not_shared" as const
      : workloadPercent === null
        ? "not_configured" as const
        : workloadPercent >= 100
          ? "over_capacity" as const
          : workloadPercent >= 85
            ? "near_capacity" as const
            : "available" as const;
    return {
      user: { id: user.id, name: user.name, email: user.email, timezone: user.timezone },
      role,
      openTasks: effort.openTasks,
      estimatedMinutes: effort.estimatedMinutes,
      unplannedTaskMinutes: effort.unplannedTaskMinutes,
      focusSeconds: focusMap.get(user.id) ?? 0,
      scheduledMinutesNext7Days: scheduledMinutesByUser.get(user.id) ?? 0,
      calendarBusyMinutesNext7Days: calendarBusyMinutesByUser.get(user.id) ?? 0,
      externalCalendarEventsNext7Days: calendarEventsByUser.get(user.id) ?? 0,
      availableMinutesNext7Days,
      busyMinutesNext7Days,
      workloadPercent,
      availabilityStatus,
    };
  });
  return {
    members: result,
    unassigned: { openTasks: unassigned.openTasks, estimatedMinutes: unassigned.estimatedMinutes },
  };
}


/**
 * Team intelligence is a deterministic, explainable read model. It only uses
 * workspace task data and capacity explicitly shared with the workspace.
 * Allocation suggestions are manager-only and never change task ownership.
 */
export async function getTeamIntelligence(userId: string, workspaceId: string, now = new Date()) {
  const access = await getWorkspaceAccess(userId, workspaceId);
  const canViewAllocationRecommendations = canManageWorkspace(access.role);
  const capacity = await getTeamCapacity(userId, workspaceId);
  const memberIds = capacity.members.map((member) => member.user.id);
  const monthStart = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  const weekEnd = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

  const [unassignedAggregate, completedByMember, unassignedTasks] = await Promise.all([
    prisma.task.aggregate({
      where: { workspaceId, assigneeId: null, status: { in: [...OPEN_STATUSES] } },
      _count: { _all: true },
      _sum: { estimatedMinutes: true },
    }),
    memberIds.length
      ? prisma.task.groupBy({
          by: ["assigneeId"],
          where: { workspaceId, assigneeId: { in: memberIds }, status: "done", completedAt: { gte: monthStart, lte: now } },
          _count: { _all: true },
        })
      : Promise.resolve([]),
    canViewAllocationRecommendations
      ? prisma.task.findMany({
          where: {
            workspaceId,
            assigneeId: null,
            status: { in: [...OPEN_STATUSES] },
            OR: [{ dueAt: null }, { dueAt: { lte: weekEnd } }],
          },
          select: { id: true, title: true, priority: true, estimatedMinutes: true, dueAt: true, projectId: true },
          orderBy: [{ dueAt: "asc" }, { createdAt: "asc" }],
          take: 100,
        })
      : Promise.resolve([]),
  ]);

  const completedCounts = new Map(completedByMember.map((row) => [row.assigneeId, row._count._all] as const));
  const deliverySignals = capacity.members.map((member) => ({
    userId: member.user.id,
    name: member.user.name ?? member.user.email,
    completedTasksLast30Days: completedCounts.get(member.user.id) ?? 0,
    openTasks: member.openTasks,
    // Throughput is shown as context, not a performance score or ranking.
  }));

  const forecast = summarizeTeamCapacity(
    capacity.members,
    unassignedAggregate._count._all,
    unassignedAggregate._sum.estimatedMinutes ?? 0,
  );
  const recommendations = canViewAllocationRecommendations
    ? recommendUnassignedTaskCandidates(unassignedTasks, capacity.members)
    : [];

  return {
    members: capacity.members,
    unassigned: capacity.unassigned,
    forecast,
    deliverySignals,
    recommendations,
    canViewAllocationRecommendations,
    generatedAt: now.toISOString(),
    limitations: [
      "Forecast horizon is the next 7 days and depends on members who explicitly share availability.",
      "Assignment candidates are ranked by remaining declared capacity only; skill matching is not available in the current data model.",
      "Completed task counts are context signals, not individual performance ratings.",
      "Suggestions are advisory only. Task assignment is never changed automatically.",
      "Allocation suggestions include unassigned tasks due within 7 days or without a due date, capped at 100 tasks per response.",
    ],
  };
}
