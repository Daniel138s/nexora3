import { randomUUID } from "node:crypto";
import { AppError } from "../../common/errors/app-error.js";
import { addDays, localDate, toLocalIsoDate, zonedTimeToUtc } from "../../common/utils/time.js";
import { prisma } from "../../infrastructure/prisma.js";
import { buildPersonalSituation } from "../ai/situation-awareness.js";
import { getPersonalWorkspaceId } from "../workspaces/workspace-access.js";

export type AssistantInsight = {
  id: string;
  tone: "positive" | "warning" | "info";
  title: string;
  description: string;
  href: string;
};

function startOfDate(date: string) {
  return new Date(`${date}T00:00:00.000Z`);
}

function minutesBetween(start: Date, end: Date) {
  return Math.max(0, Math.round((end.getTime() - start.getTime()) / 60_000));
}

function priorityRank(priority: string) {
  return priority === "urgent" ? -1 : priority === "high" ? 0 : priority === "medium" ? 1 : 2;
}

export async function getAssistantOverview(userId: string, now = new Date()) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { timezone: true, name: true, preferences: { select: { locale: true, maxDailyWorkMinutes: true } } },
  });
  if (!user) throw AppError.notFound("User");

  const timezone = user.timezone;
  const date = toLocalIsoDate(now, timezone);
  const local = localDate(now, timezone);
  const tomorrow = addDays(local, 1);
  const dayStart = zonedTimeToUtc(local, timezone);
  const dayEnd = zonedTimeToUtc(tomorrow, timezone);
  const dateOnlyStart = startOfDate(date);
  const dateOnlyEnd = startOfDate(toLocalIsoDate(dayEnd, timezone));
  const openStatus = { in: ["todo", "in_progress"] as ("todo" | "in_progress")[] };
  const workspaceId = await getPersonalWorkspaceId(userId);

  const [openTasks, openTaskCount, overdueTasks, dueTodayTasks, dueTodayCount, completedToday, blocks, routineOccurrences, focusSessions, activeGoals, situation] = await Promise.all([
    prisma.task.findMany({
      where: { workspaceId, status: openStatus },
      orderBy: [{ priority: "desc" }, { dueAt: "asc" }, { createdAt: "asc" }],
      take: 80,
      select: { id: true, title: true, priority: true, status: true, dueAt: true, estimatedMinutes: true },
    }),
    prisma.task.count({ where: { workspaceId, status: openStatus } }),
    prisma.task.count({ where: { workspaceId, status: openStatus, dueAt: { lt: now } } }),
    prisma.task.findMany({
      where: { workspaceId, status: openStatus, dueAt: { gte: dayStart, lt: dayEnd } },
      orderBy: [{ priority: "desc" }, { dueAt: "asc" }],
      take: 30,
      select: { id: true, title: true, priority: true, dueAt: true, estimatedMinutes: true },
    }),
    prisma.task.count({ where: { workspaceId, status: openStatus, dueAt: { gte: dayStart, lt: dayEnd } } }),
    prisma.task.count({ where: { workspaceId, status: "done", completedAt: { gte: dayStart, lt: dayEnd } } }),
    prisma.scheduleBlock.findMany({
      where: { userId, workspaceId, status: { in: ["planned", "completed"] }, startsAt: { lt: dayEnd }, endsAt: { gt: dayStart } },
      orderBy: { startsAt: "asc" },
      take: 80,
      select: { id: true, title: true, startsAt: true, endsAt: true, status: true, taskId: true },
    }),
    prisma.routineOccurrence.findMany({
      where: { userId, occurrenceDate: { gte: dateOnlyStart, lt: dateOnlyEnd } },
      include: { routine: { select: { id: true, title: true, timeOfDay: true, durationMinutes: true } } },
      orderBy: [{ startsAt: "asc" }, { createdAt: "asc" }],
    }),
    prisma.focusSession.findMany({
      where: { userId, workspaceId, status: "completed", endedAt: { gte: dayStart, lt: dayEnd } },
      select: { elapsedSeconds: true },
    }),
    prisma.goal.findMany({
      where: { userId, status: "active", deadline: { not: null, lte: new Date(dayEnd.getTime() + 14 * 86_400_000) } },
      orderBy: [{ deadline: "asc" }, { createdAt: "asc" }],
      take: 5,
      select: { id: true, title: true, deadline: true },
    }),
    buildPersonalSituation(userId, timezone, user.preferences?.maxDailyWorkMinutes ?? 360, now),
  ]);

  const sortedTasks = [...openTasks].sort((a, b) =>
    priorityRank(a.priority) - priorityRank(b.priority)
    || (a.dueAt?.getTime() ?? Number.MAX_SAFE_INTEGER) - (b.dueAt?.getTime() ?? Number.MAX_SAFE_INTEGER),
  );
  const minutesInsideToday = (start: Date, end: Date) => minutesBetween(
    new Date(Math.max(start.getTime(), dayStart.getTime())),
    new Date(Math.min(end.getTime(), dayEnd.getTime())),
  );
  const plannedMinutes = blocks
    .filter((block) => block.status === "planned")
    .reduce((total, block) => total + minutesInsideToday(block.startsAt, block.endsAt), 0);
  const completedMinutes = blocks
    .filter((block) => block.status === "completed")
    .reduce((total, block) => total + minutesInsideToday(block.startsAt, block.endsAt), 0);
  const workloadMinutes = plannedMinutes + completedMinutes;
  const focusMinutes = Math.round(focusSessions.reduce((total, session) => total + session.elapsedSeconds, 0) / 60);
  const completedRoutines = routineOccurrences.filter((item) => item.status === "completed").length;
  const pendingRoutines = routineOccurrences.filter((item) => item.status === "planned").length;
  const maxDailyWorkMinutes = user.preferences?.maxDailyWorkMinutes ?? 360;
  const locale = user.preferences?.locale ?? "fa";
  const insights: AssistantInsight[] = [];

  if (overdueTasks > 0) {
    insights.push({
      id: "overdue",
      tone: "warning",
      title: locale === "fa" ? `${overdueTasks} کار عقب‌افتاده داری` : `${overdueTasks} overdue ${overdueTasks === 1 ? "task" : "tasks"}`,
      description: locale === "fa" ? "قبل از اضافه‌کردن کارهای جدید، مهلت‌های گذشته را مرور کن و موارد مهم را جابه‌جا کن." : "Review overdue work before adding more tasks. Move important items to a realistic slot.",
      href: "/tasks?view=overdue",
    });
  }

  if (workloadMinutes > maxDailyWorkMinutes) {
    const overflow = workloadMinutes - maxDailyWorkMinutes;
    insights.push({
      id: "capacity",
      tone: "warning",
      title: locale === "fa" ? "برنامه از ظرفیت روزانه بیشتر است" : "Your plan is over daily capacity",
      description: locale === "fa" ? `${overflow} دقیقه از ظرفیت تعیین‌شده بیشتر برنامه‌ریزی شده؛ بخشی از کارها را منتقل کن.` : `${overflow} minutes exceed your saved daily work limit. Consider moving flexible work.`,
      href: "/planner",
    });
  }

  if (blocks.filter((block) => block.status === "planned").length === 0 && openTasks.length > 0) {
    insights.push({
      id: "unscheduled",
      tone: "info",
      title: locale === "fa" ? "هنوز برنامه‌ی زمانی نداری" : "Your day has no scheduled work",
      description: locale === "fa" ? "چند کار مهم را انتخاب کن و برایشان بازه‌ی زمانی واقع‌بینانه در نظر بگیر." : "Choose a few important tasks and give them realistic time blocks.",
      href: "/planner",
    });
  }

  if (sortedTasks.length > 0) {
    const first = sortedTasks[0]!;
    insights.push({
      id: "next-task",
      tone: "positive",
      title: locale === "fa" ? "پیشنهاد برای شروع" : "A good place to start",
      description: locale === "fa" ? `«${first.title}» را در اولویت بگذار${first.estimatedMinutes ? `؛ حدود ${first.estimatedMinutes} دقیقه زمان تخمینی دارد` : ""}.` : `Prioritize “${first.title}”${first.estimatedMinutes ? ` — estimated at ${first.estimatedMinutes} minutes` : ""}.`,
      href: `/tasks?task=${first.id}`,
    });
  }

  const routineSignal = situation.signals.find((signal) => signal.id === "routine_consistency_needs_support");
  if (routineSignal) {
    const rate = routineSignal.evidence.completionRatePercent;
    insights.push({
      id: "routine-pattern",
      tone: "info",
      title: locale === "fa" ? "شاید بهتر باشد عادت‌ها را سبک‌تر کنیم" : "A gentler routine may work better",
      description: locale === "fa"
        ? `در ۱۴ روز اخیر، ${rate}٪ از نوبت‌های ثبت‌شده عادت‌ها تکمیل شده‌اند. به‌جای اضافه‌کردن فشار، یک عادت را کوچک‌تر و قابل‌انجام‌تر کنیم.`
        : `${rate}% of recorded routine occurrences were completed in the last 14 days. Consider making one routine smaller rather than adding pressure.`,
      href: "/routines",
    });
  }
  const completionSignal = situation.signals.find((signal) => signal.id === "completion_activity_up");
  if (completionSignal) {
    const current = completionSignal.evidence.current7Days;
    const previous = completionSignal.evidence.previous7Days;
    insights.push({
      id: "completion-activity",
      tone: "positive",
      title: locale === "fa" ? "پیشرفت ثبت‌شده بیشتر شده" : "More progress has been recorded",
      description: locale === "fa"
        ? `در ۷ روز اخیر ${current} کار تکمیل شده؛ در ۷ روز قبل ${previous} کار بود. لازم نیست صرفاً به‌خاطر این روند، برنامه را سنگین‌تر کنیم.`
        : `${current} tasks were completed in the last 7 days, compared with ${previous} in the previous 7 days. There is no need to increase workload just because of this improvement.`,
      href: "/tasks",
    });
  }
  const changedCompletionSignal = situation.signals.find((signal) => signal.id === "completion_activity_changed");
  if (changedCompletionSignal) {
    const current = changedCompletionSignal.evidence.current7Days;
    const previous = changedCompletionSignal.evidence.previous7Days;
    insights.push({
      id: "completion-activity-changed",
      tone: "info",
      title: locale === "fa" ? "ریتم ثبت کارها تغییر کرده" : "Your recorded task pace has changed",
      description: locale === "fa"
        ? `در ۷ روز اخیر ${current} کار تکمیل شده، درحالی‌که در ۷ روز قبل ${previous} کار ثبت شده بود. این فقط یک تغییر در داده‌های ثبت‌شده است؛ پیش از بازچینی برنامه، شرایط این هفته را در نظر بگیریم.`
        : `${current} tasks were completed in the last 7 days, compared with ${previous} in the prior 7 days. This is only a change in recorded activity; consider this week's circumstances before changing the plan.`,
      href: "/tasks",
    });
  }
  const focusSignal = situation.signals.find((signal) => signal.id === "focus_window_pattern");
  if (focusSignal) {
    const windowName = String(focusSignal.evidence.strongestWindow ?? "");
    const labelsFa: Record<string, string> = { morning: "صبح", late_morning: "اواخر صبح", afternoon: "بعدازظهر", evening: "عصر" };
    const labelsEn: Record<string, string> = { morning: "morning", late_morning: "late morning", afternoon: "afternoon", evening: "evening" };
    insights.push({
      id: "focus-pattern",
      tone: "positive",
      title: locale === "fa" ? "یک الگوی تمرکز قابل‌توجه" : "A useful focus pattern",
      description: locale === "fa"
        ? `در داده‌های ثبت‌شده، کیفیت جلسات تمرکز در ${labelsFa[windowName] ?? "این بازه"} بهتر بوده است. می‌توانی کارهای عمیق را در همین بازه امتحان کنی؛ این فقط یک الگوی اولیه است.`
        : `Your recorded focus ratings have been stronger in the ${labelsEn[windowName] ?? "same"}. Try placing deep work there; this is an early pattern, not a guarantee.`,
      href: "/focus",
    });
  }

  if (insights.length === 0) {
    insights.push({
      id: "balanced",
      tone: "positive",
      title: locale === "fa" ? "برنامه‌ات متعادل به نظر می‌رسد" : "Your day looks balanced",
      description: locale === "fa" ? "با همین ریتم پیش برو و بین بلوک‌های تمرکز، زمان بازیابی را حفظ کن." : "Keep your pace and protect the recovery time between focus blocks.",
      href: "/calendar",
    });
  }

  const summary = locale === "fa"
    ? `${openTaskCount} کار باز، ${dueTodayCount} کار با موعد امروز و ${blocks.length} بازه در تقویم داری.`
    : `You have ${openTaskCount} open tasks, ${dueTodayCount} due today, and ${blocks.length} calendar blocks.`;

  return {
    date,
    timezone,
    greetingName: user.name,
    summary,
    stats: {
      openTasks: openTaskCount,
      overdueTasks,
      dueTodayTasks: dueTodayCount,
      completedToday,
      plannedMinutes,
      completedMinutes,
      workloadMinutes,
      focusMinutes,
      routinesDue: routineOccurrences.length,
      routinesCompleted: completedRoutines,
      routinesPending: pendingRoutines,
      maxDailyWorkMinutes,
    },
    priorities: sortedTasks.slice(0, 5),
    dueToday: dueTodayTasks,
    blocks,
    routines: routineOccurrences.map((item) => ({
      id: item.id,
      title: item.routine.title,
      timeOfDay: item.routine.timeOfDay,
      durationMinutes: item.routine.durationMinutes,
      status: item.status,
    })),
    goals: activeGoals,
    situation,
    insights,
  };
}

export async function buildBriefing(userId: string, kind: "morning" | "evening", now = new Date()) {
  const overview = await getAssistantOverview(userId, now);
  const locale = await prisma.userPreference.findUnique({ where: { userId }, select: { locale: true } }).then((row) => row?.locale ?? "fa");
  const date = overview.date;

  if (kind === "morning") {
    const title = locale === "fa" ? "برنامه‌ی امروزت آماده است" : "Your day is ready";
    const body = overview.summary;
    return {
      userId,
      kind,
      date,
      title,
      body,
      payload: { date, stats: overview.stats, priorities: overview.priorities.slice(0, 3).map((task) => ({ id: task.id, title: task.title })), insights: overview.insights.slice(0, 5), situation: overview.situation },
    };
  }

  // The dueToday list already contains only tasks that are not completed.
  const unfinishedDue = overview.dueToday;
  const title = locale === "fa" ? "مرور پایان روز" : "Your evening review";
  const dueTodayCount = overview.stats.dueTodayTasks;
  const body = locale === "fa"
    ? `امروز ${overview.stats.completedToday} کار تکمیل شد و ${overview.stats.focusMinutes} دقیقه تمرکز ثبت کردی. ${dueTodayCount ? `${dueTodayCount} کار با موعد امروز هنوز نیاز به بررسی دارد.` : "کارهای دارای موعد امروز بررسی شدند."}`
    : `${overview.stats.completedToday} tasks completed and ${overview.stats.focusMinutes} focus minutes logged. ${dueTodayCount ? `${dueTodayCount} tasks due today still need a decision.` : "Your due-today tasks have been reviewed."}`;
  return {
    userId,
    kind,
    date,
    title,
    body,
    payload: {
      date,
      stats: overview.stats,
      unfinishedDueCount: dueTodayCount,
      unfinishedDue: unfinishedDue.slice(0, 10).map((task) => ({ id: task.id, title: task.title })),
      insights: overview.insights.slice(0, 5),
      situation: overview.situation,
    },
  };
}

export async function getBriefings(userId: string, limit = 20) {
  return prisma.$queryRaw<Array<{
    id: string; kind: "morning" | "evening"; localDate: Date; title: string; body: string;
    payload: unknown; readAt: Date | null; pushedAt: Date | null; createdAt: Date;
  }>>`
    SELECT "id", "kind", "localDate", "title", "body", "payload", "readAt", "pushedAt", "createdAt"
    FROM "AssistantBriefing" WHERE "userId" = ${userId}::uuid
    ORDER BY "localDate" DESC, "createdAt" DESC LIMIT ${limit}
  `;
}

export async function markBriefingRead(userId: string, id: string) {
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    UPDATE "AssistantBriefing" SET "readAt" = COALESCE("readAt", NOW()), "updatedAt" = NOW()
    WHERE "id" = ${id}::uuid AND "userId" = ${userId}::uuid RETURNING "id"
  `;
  if (!rows[0]) throw AppError.notFound("Briefing");
  return { id, read: true };
}

export async function createScheduledBriefing(userId: string, kind: "morning" | "evening", now = new Date()) {
  const overviewDate = await prisma.user.findUnique({ where: { id: userId }, select: { timezone: true } });
  if (!overviewDate) throw AppError.notFound("User");
  const date = toLocalIsoDate(now, overviewDate.timezone);
  const localDateValue = startOfDate(date);
  const existing = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "AssistantBriefing"
    WHERE "userId" = ${userId}::uuid AND "kind" = ${kind}::"AssistantBriefingKind" AND "localDate" = ${localDateValue}::date
    LIMIT 1
  `;
  if (existing[0]) return existing[0].id;

  const content = await buildBriefing(userId, kind, now);
  const id = randomUUID();
  const inserted = await prisma.$queryRaw<Array<{ id: string }>>`
    INSERT INTO "AssistantBriefing" ("id", "userId", "kind", "localDate", "title", "body", "payload", "createdAt", "updatedAt")
    VALUES (${id}::uuid, ${userId}::uuid, ${kind}::"AssistantBriefingKind", ${localDateValue}::date, ${content.title}, ${content.body}, ${JSON.stringify(content.payload)}::jsonb, NOW(), NOW())
    ON CONFLICT ("userId", "kind", "localDate") DO NOTHING
    RETURNING "id"
  `;
  if (inserted[0]) return inserted[0].id;
  const raced = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "AssistantBriefing"
    WHERE "userId" = ${userId}::uuid AND "kind" = ${kind}::"AssistantBriefingKind" AND "localDate" = ${localDateValue}::date
    LIMIT 1
  `;
  return raced[0]?.id ?? null;
}
