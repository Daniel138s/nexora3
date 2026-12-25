import { toLocalIsoDate } from "../../common/utils/time.js";
import { prisma, type Prisma } from "../../infrastructure/prisma.js";
import { getPersonalWorkspaceId } from "../workspaces/workspace-access.js";

export type WorkspaceContextPreferences = {
  locale: string;
  maxDailyWorkMinutes: number;
  bufferMinutes: number;
  availability: Array<{ weekday: number; start: string; end: string }>;
};

/**
 * Bounded planning snapshot. Planning needs enough evidence to avoid creating
 * an unrealistic plan, but it does not need raw focus-session or routine
 * occurrence history. Those histories are fetched only by their dedicated
 * tools when a user explicitly asks about focus or habits.
 */
export async function buildWorkspaceContext(
  userId: string,
  timezone: string,
  preferences: WorkspaceContextPreferences,
  now = new Date(),
  requestedWorkspaceId?: string,
  options: { includeCalendar?: boolean } = {},
) {
  const horizonEnd = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
  const workspaceId = requestedWorkspaceId ?? await getPersonalWorkspaceId(userId);

  const [tasks, goals, projects, calendarBlocks, externalCalendarEvents, routines, openTaskCount, activeGoalCount, activeProjectCount] = await Promise.all([
    prisma.task.findMany({
      where: { workspaceId, status: { in: ["todo", "in_progress"] } },
      orderBy: [{ dueAt: "asc" }, { priority: "desc" }, { createdAt: "asc" }],
      take: 12,
      select: {
        id: true,
        title: true,
        status: true,
        priority: true,
        dueAt: true,
        estimatedMinutes: true,
        energyRequirement: true,
        focusRequirement: true,
        project: { select: { name: true } },
        goal: { select: { title: true } },
        dependencies: {
          where: { workspaceId },
          take: 3,
          select: { dependsOn: { select: { id: true, title: true, status: true } } },
        },
      },
    }),
    prisma.goal.findMany({
      where: { workspaceId, status: { in: ["active", "paused"] } },
      orderBy: [{ deadline: "asc" }, { updatedAt: "desc" }],
      take: 6,
      select: {
        id: true,
        title: true,
        status: true,
        deadline: true,
        successCriteria: true,
        _count: { select: { tasks: true, milestones: true } },
      },
    }),
    prisma.project.findMany({
      where: { workspaceId, status: "active" },
      orderBy: { updatedAt: "desc" },
      take: 6,
      select: { id: true, name: true, description: true, _count: { select: { tasks: true } } },
    }),
    options.includeCalendar === false
      ? Promise.resolve([] as Prisma.ScheduleBlockGetPayload<{
        select: { title: true; startsAt: true; endsAt: true; status: true; task: { select: { title: true; status: true } } };
      }>[])
      : prisma.scheduleBlock.findMany({
      where: {
        userId,
        workspaceId,
        startsAt: { lt: horizonEnd },
        endsAt: { gt: now },
        status: { in: ["planned", "completed"] },
      },
      orderBy: { startsAt: "asc" },
      take: 12,
      select: {
        title: true,
        startsAt: true,
        endsAt: true,
        status: true,
        task: { select: { title: true, status: true } },
      },
    }),
    options.includeCalendar === false
      ? Promise.resolve([] as Prisma.CalendarExternalEventGetPayload<{
        select: { title: true; startAt: true; endAt: true; status: true; isAllDay: true; connection: { select: { provider: true } } };
      }>[])
      : prisma.calendarExternalEvent.findMany({
      where: {
        connection: { userId, workspaceId, status: "active" },
        status: { not: "cancelled" },
        startAt: { lt: horizonEnd },
        endAt: { gt: now },
      },
      orderBy: { startAt: "asc" },
      take: 12,
      select: { title: true, startAt: true, endAt: true, status: true, isAllDay: true, connection: { select: { provider: true } } },
    }),
    prisma.routine.findMany({
      where: { userId, isActive: true },
      orderBy: { updatedAt: "desc" },
      take: 8,
      select: {
        title: true,
        frequency: true,
        interval: true,
        timeOfDay: true,
        durationMinutes: true,
        weekdays: true,
      },
    }),
    prisma.task.count({ where: { workspaceId, status: { in: ["todo", "in_progress"] } } }),
    prisma.goal.count({ where: { workspaceId, status: { in: ["active", "paused"] } } }),
    prisma.project.count({ where: { workspaceId, status: "active" } }),
  ]);

  const calendar = [
    ...calendarBlocks.map((block) => ({ kind: "schedule_block" as const, title: block.title, startsAt: block.startsAt, endsAt: block.endsAt, status: block.status, task: block.task, provider: null as string | null, isAllDay: false })),
    ...externalCalendarEvents.map((event) => ({ kind: "external_event" as const, title: event.title, startsAt: event.startAt, endsAt: event.endAt, status: event.status, task: null, provider: event.connection.provider, isAllDay: event.isAllDay })),
  ].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime()).slice(0, 12);
  const estimatedOpenMinutesSample = tasks.reduce((sum, task) => sum + (task.estimatedMinutes ?? 0), 0);
  const scheduledMinutesNext7Days = calendar.reduce(
    (sum, block) => sum + Math.max(0, Math.round((block.endsAt.getTime() - block.startsAt.getTime()) / 60_000)),
    0,
  );

  return {
    generatedAt: now.toISOString(),
    today: toLocalIsoDate(now, timezone),
    timezone,
    locale: preferences.locale,
    planningRules: {
      maxDailyWorkMinutes: preferences.maxDailyWorkMinutes,
      bufferMinutes: preferences.bufferMinutes,
      availability: preferences.availability,
    },
    workload: {
      openTaskCount,
      sampledOpenTaskCount: tasks.length,
      estimatedOpenTaskMinutesInSample: estimatedOpenMinutesSample,
      scheduledMinutesFromListedBlocksNext7Days: scheduledMinutesNext7Days,
      listedCalendarBlockCount: calendar.length,
      listedExternalCalendarEventCount: externalCalendarEvents.length,
      activeGoalCount,
      sampledActiveGoalCount: goals.length,
      activeProjectCount,
      sampledActiveProjectCount: projects.length,
    },
    sampleLimits: {
      openTasks: 12,
      goals: 6,
      projects: 6,
      upcomingCalendarBlocks: 12,
      externalCalendarEvents: 12,
      activeRoutines: 8,
      dependenciesPerTask: 3,
    },
    openTasks: tasks.map((task) => ({
      id: task.id,
      title: task.title.slice(0, 120),
      status: task.status,
      priority: task.priority,
      dueDate: task.dueAt ? toLocalIsoDate(task.dueAt, timezone) : null,
      estimatedMinutes: task.estimatedMinutes,
      energyRequirement: task.energyRequirement,
      focusRequirement: task.focusRequirement,
      project: task.project?.name?.slice(0, 80) ?? null,
      goal: task.goal?.title?.slice(0, 80) ?? null,
      dependsOn: task.dependencies.map((dependency) => ({
        id: dependency.dependsOn.id,
        title: dependency.dependsOn.title.slice(0, 100),
        status: dependency.dependsOn.status,
      })),
    })),
    goals: goals.map((goal) => ({
      id: goal.id,
      title: goal.title.slice(0, 120),
      status: goal.status,
      deadline: goal.deadline ? toLocalIsoDate(goal.deadline, timezone) : null,
      successCriteria: goal.successCriteria?.slice(0, 300) ?? null,
      taskCount: goal._count.tasks,
      milestoneCount: goal._count.milestones,
    })),
    projects: projects.map((project) => ({
      id: project.id,
      name: project.name.slice(0, 100),
      description: project.description?.slice(0, 200) ?? null,
      taskCount: project._count.tasks,
    })),
    upcomingCalendar: calendar.map((block) => ({
      kind: block.kind,
      title: block.title.slice(0, 100),
      startsAt: block.startsAt.toISOString(),
      endsAt: block.endsAt.toISOString(),
      status: block.status,
      provider: block.provider,
      isAllDay: block.isAllDay,
      task: block.task ? { title: block.task.title.slice(0, 100), status: block.task.status } : null,
    })),
    activeRoutines: routines.map((routine) => ({
      title: routine.title.slice(0, 100),
      frequency: routine.frequency,
      interval: routine.interval,
      timeOfDay: routine.timeOfDay,
      durationMinutes: routine.durationMinutes,
      weekdays: routine.weekdays,
    })),
    evidenceNote: "Focus-session history and routine completion history are intentionally omitted. Use dedicated insights only when specifically relevant.",
  };
}

export type WorkspaceSummary = ReturnType<typeof shapeWorkspaceSummary>;

/* ------------------------------------------------------------------ */
/* Compact summary for the chat assistant                              */
/* ------------------------------------------------------------------ */

/** Hard caps keep the chat prompt small no matter how much data the user has. */
export const SUMMARY_LIMITS = { tasks: 5, goals: 3, calendar: 4 } as const;

export type WorkspaceSummaryRows = {
  workspace: { id: string; name: string; type: "personal" | "team" };
  now: Date;
  timezone: string;
  locale: string;
  maxDailyWorkMinutes: number;
  bufferMinutes: number;
  counts: { openTasks: number; overdueTasks: number; activeGoals: number; activeProjects: number; activeRoutines: number };
  tasks: Array<{ id: string; title: string; priority: string; dueAt: Date | null; estimatedMinutes: number | null }>;
  goals: Array<{ id: string; title: string; deadline: Date | null }>;
  calendar: Array<{ title: string; startsAt: Date; endsAt: Date }>;
};

/**
 * Pure shaping step (no I/O) so the output size can be unit-tested.
 * The summary is deliberately incomplete: counts plus the few most relevant
 * items. Anything more detailed must be fetched through the read tools.
 */
export function shapeWorkspaceSummary(rows: WorkspaceSummaryRows) {
  const day = (value: Date | null) => (value ? toLocalIsoDate(value, rows.timezone) : null);
  return {
    workspace: rows.workspace,
    today: toLocalIsoDate(rows.now, rows.timezone),
    timezone: rows.timezone,
    locale: rows.locale,
    planningRules: { maxDailyWorkMinutes: rows.maxDailyWorkMinutes, bufferMinutes: rows.bufferMinutes },
    counts: rows.counts,
    topOpenTasks: rows.tasks.slice(0, SUMMARY_LIMITS.tasks).map((task) => ({
      id: task.id,
      title: task.title.slice(0, 120),
      priority: task.priority,
      due: day(task.dueAt),
      minutes: task.estimatedMinutes,
    })),
    activeGoalsByDeadline: rows.goals.slice(0, SUMMARY_LIMITS.goals).map((goal) => ({
      id: goal.id,
      title: goal.title.slice(0, 120),
      deadline: day(goal.deadline),
    })),
    nextCalendarBlocks: rows.calendar.slice(0, SUMMARY_LIMITS.calendar).map((block) => ({
      title: block.title.slice(0, 80),
      start: block.startsAt.toISOString(),
      end: block.endsAt.toISOString(),
    })),
    note: "Summary only. Call the read tools for full lists, availability, focus history or schedule proposals.",
  };
}

/**
 * Lean replacement for buildWorkspaceContext in the chat flow: 8 small,
 * workspace-scoped queries instead of loading large focus-session and routine
 * histories into every prompt.
 */
export async function buildWorkspaceSummary(
  userId: string,
  timezone: string,
  preferences: Pick<WorkspaceContextPreferences, "locale" | "maxDailyWorkMinutes" | "bufferMinutes">,
  now = new Date(),
  requestedWorkspaceId?: string,
) {
  const workspaceId = requestedWorkspaceId ?? await getPersonalWorkspaceId(userId);
  const workspace = await prisma.workspace.findUnique({ where: { id: workspaceId }, select: { id: true, name: true, type: true } });
  if (!workspace) throw new Error("Workspace not found");
  const horizonEnd = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
  const open = { in: ["todo", "in_progress"] as ("todo" | "in_progress")[] };
  const activeGoal = { in: ["active", "paused"] as ("active" | "paused")[] };

  const [tasks, openTasks, overdueTasks, goals, activeGoals, activeProjects, activeRoutines, calendarBlocks, externalCalendarEvents] = await Promise.all([
    prisma.task.findMany({
      where: { workspaceId, status: open },
      orderBy: [{ dueAt: "asc" }, { priority: "desc" }, { createdAt: "asc" }],
      take: SUMMARY_LIMITS.tasks,
      select: { id: true, title: true, priority: true, dueAt: true, estimatedMinutes: true },
    }),
    prisma.task.count({ where: { workspaceId, status: open } }),
    prisma.task.count({ where: { workspaceId, status: open, dueAt: { lt: now } } }),
    prisma.goal.findMany({
      where: { workspaceId, status: activeGoal },
      orderBy: [{ deadline: "asc" }, { updatedAt: "desc" }],
      take: SUMMARY_LIMITS.goals,
      select: { id: true, title: true, deadline: true },
    }),
    prisma.goal.count({ where: { workspaceId, status: activeGoal } }),
    prisma.project.count({ where: { workspaceId, status: "active" } }),
    prisma.routine.count({ where: { userId, isActive: true } }),
    prisma.scheduleBlock.findMany({
      where: { userId, workspaceId, status: "planned", startsAt: { lt: horizonEnd }, endsAt: { gt: now } },
      orderBy: { startsAt: "asc" },
      take: SUMMARY_LIMITS.calendar,
      select: { title: true, startsAt: true, endsAt: true },
    }),
    prisma.calendarExternalEvent.findMany({
      where: { connection: { userId, workspaceId, status: "active" }, status: { not: "cancelled" }, startAt: { lt: horizonEnd }, endAt: { gt: now } },
      orderBy: { startAt: "asc" },
      take: SUMMARY_LIMITS.calendar,
      select: { title: true, startAt: true, endAt: true },
    }),
  ]);
  const calendar = [
    ...calendarBlocks.map((block) => ({ title: block.title, startsAt: block.startsAt, endsAt: block.endsAt })),
    ...externalCalendarEvents.map((event) => ({ title: event.title, startsAt: event.startAt, endsAt: event.endAt })),
  ].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime()).slice(0, SUMMARY_LIMITS.calendar);

  return shapeWorkspaceSummary({
    workspace,
    now,
    timezone,
    locale: preferences.locale,
    maxDailyWorkMinutes: preferences.maxDailyWorkMinutes,
    bufferMinutes: preferences.bufferMinutes,
    counts: { openTasks, overdueTasks, activeGoals, activeProjects, activeRoutines },
    tasks,
    goals,
    calendar,
  });
}
