"use client";

import Link from "next/link";
import { useMemo } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import {
  Activity, ArrowUpRight, Check, Circle, Clock3, FolderKanban, Layers3, Plus, Target, type LucideIcon,
} from "lucide-react";
import { useDashboard } from "@/features/dashboard/queries";
import { useMyWorkItems, useMyWorkOverview, type MyWorkItem } from "@/features/my-work/queries";
import { useUpdateTask } from "@/features/tasks/queries";
import { api } from "@/lib/api/client";
import type { DashboardCalendarEntry, Project } from "@/lib/api/types";
import { addDays, formatDateLabel, localDate, todayIn } from "@/lib/tz";
import { useAuth } from "@/lib/auth/auth-context";
import { useLanguage } from "@/components/i18n/language-provider";
import { useWorkspace } from "@/components/workspace/workspace-provider";
import { Avatar, EmptyPanel, formatMinutes, formatProductDate, ProgressTrack } from "./shared";

type ProjectTimelineSummary = { summary: { totalTasks: number; completedTasks: number; progressPercent: number } };
type WorkspaceActivity = { id: string; action: string; entityType: string; createdAt: string; actor: { id: string; name: string | null; email: string } | null; metadata?: unknown };
const PRIORITY_ORDER: Record<MyWorkItem["priority"], number> = { urgent: 0, high: 1, medium: 2, low: 3 };

function activityCopy(action: string, locale: "fa" | "en") {
  const labels: Record<string, [string, string]> = {
    "task.created": ["یک وظیفه ایجاد کرد", "created a task"],
    "task.updated": ["یک وظیفه را به‌روزرسانی کرد", "updated a task"],
    "task.deleted": ["یک وظیفه را حذف کرد", "deleted a task"],
    "project.created": ["یک پروژه ایجاد کرد", "created a project"],
    "project.updated": ["یک پروژه را به‌روزرسانی کرد", "updated a project"],
    "workspace.invitation_created": ["یک عضو را دعوت کرد", "invited a teammate"],
    "workspace.member_joined": ["به فضای کاری پیوست", "joined the workspace"],
  };
  return labels[action]?.[locale === "fa" ? 0 : 1] ?? (locale === "fa" ? "فعالیتی ثبت کرد" : "made an update");
}

function dateTime(value: string, locale: "fa" | "en", timezone: string) {
  return new Intl.DateTimeFormat(locale === "fa" ? "fa-IR" : "en-US", { timeZone: timezone, hour: "2-digit", minute: "2-digit" }).format(new Date(value));
}

function DashboardMetric({ icon: Icon, label, value, detail, tone }: {
  icon: LucideIcon; label: string; value: string | number; detail: string; tone: "neutral" | "blue" | "green" | "orange";
}) {
  return <article className={`overview-metric tone-${tone}`}><span className="overview-metric-icon"><Icon size={18} strokeWidth={1.8} /></span><span className="overview-metric-copy"><small>{label}</small><strong>{value}</strong><em>{detail}</em></span></article>;
}

function DashboardTask({ item, locale, timezone, onComplete, completing }: {
  item: MyWorkItem; locale: "fa" | "en"; timezone: string; onComplete: (item: MyWorkItem) => void; completing: boolean;
}) {
  const fa = locale === "fa";
  const canComplete = item.permissions?.canComplete ?? item.workspace.role !== "guest";
  const priorityLabel = fa ? ({ urgent: "فوری", high: "زیاد", medium: "متوسط", low: "کم" }[item.priority]) : item.priority[0]!.toUpperCase() + item.priority.slice(1);
  return <article className="overview-task-row">
    <button type="button" className="overview-task-check" disabled={!canComplete || completing} onClick={() => onComplete(item)} aria-label={fa ? `تکمیل ${item.title}` : `Complete ${item.title}`} title={canComplete ? (fa ? "علامت‌گذاری به‌عنوان انجام‌شده" : "Mark complete") : (fa ? "فقط خواندنی" : "Read only")}>
      {completing ? <span className="overview-task-spinner" /> : <Circle size={18} strokeWidth={1.7} />}
    </button>
    <div className="overview-task-main"><strong>{item.title}</strong><small>{item.project?.name ?? item.workspace.name}{item.source === "team" && item.assignee?.name ? ` · ${item.assignee.name}` : ""}</small></div>
    <span className={`overview-priority is-${item.priority}`}>{priorityLabel}</span>
    <span className="overview-task-date">{item.dueAt ? formatProductDate(item.dueAt, locale, timezone) : (fa ? "بدون موعد" : "No due date")}</span>
  </article>;
}

function CalendarPreview({ entry, locale, timezone, workspaceName }: { entry: DashboardCalendarEntry; locale: "fa" | "en"; timezone: string; workspaceName: string }) {
  const external = entry.kind === "external_event";
  return <Link className="overview-event-row" href={entry.taskId ? "/my-work" : "/calendar"}>
    <time>{entry.isAllDay ? (locale === "fa" ? "تمام روز" : "All day") : dateTime(entry.startsAt, locale, timezone)}</time>
    <span className={`overview-event-dot ${external ? "is-external" : ""}`} />
    <span className="overview-event-copy"><strong>{entry.title}</strong><small>{entry.isAllDay ? (locale === "fa" ? "رویداد تمام‌روزه" : "All-day event") : workspaceName}</small></span>
  </Link>;
}

export function DashboardProductPage() {
  const { user } = useAuth();
  const { locale, t } = useLanguage();
  const { activeWorkspace } = useWorkspace();
  const timezone = user?.timezone ?? "UTC";
  const today = todayIn(timezone);
  const dashboard = useDashboard(activeWorkspace?.id);
  const goalTimezone = dashboard.data?.workspaceTimezone ?? activeWorkspace?.timezone ?? timezone;
  const overview = useMyWorkOverview();
  const myWork = useMyWorkItems({ pageSize: 100 });
  const updateTask = useUpdateTask();
  const projects = useQuery({
    queryKey: ["projects", "dashboard", activeWorkspace?.id],
    enabled: Boolean(activeWorkspace?.id),
    queryFn: async () => (await api.page<Project[]>("/projects?page=1&pageSize=50&status=active")).data,
  });
  const projectTimelines = useQueries({ queries: (projects.data ?? []).slice(0, 5).map((project) => ({ queryKey: ["project-timeline", project.id], queryFn: () => api.get<ProjectTimelineSummary>(`/projects/${project.id}/timeline`) })) });
  const activity = useQuery({
    queryKey: ["workspace-activity", activeWorkspace?.id, "dashboard"], enabled: Boolean(activeWorkspace?.id),
    queryFn: async () => (await api.page<WorkspaceActivity[]>(`/workspaces/${activeWorkspace!.id}/activity?page=1&pageSize=4`)).data,
  });

  const blocks = useMemo(() => (dashboard.data?.today.blocks ?? []).filter((entry) => entry.status !== "cancelled").sort((a, b) => a.startsAt.localeCompare(b.startsAt)), [dashboard.data?.today.blocks]);
  const plannedMinutes = useMemo(() => {
    const intervals = blocks.filter((entry) => !entry.isAllDay).map((entry) => ({ start: new Date(entry.startsAt).getTime(), end: new Date(entry.endsAt).getTime() })).filter((item) => Number.isFinite(item.start) && Number.isFinite(item.end) && item.end > item.start).sort((a, b) => a.start - b.start);
    let total = 0; let current: { start: number; end: number } | null = null;
    for (const interval of intervals) { if (!current) current = { ...interval }; else if (interval.start <= current.end) current.end = Math.max(current.end, interval.end); else { total += current.end - current.start; current = { ...interval }; } }
    if (current) total += current.end - current.start;
    return Math.round(total / 60_000);
  }, [blocks]);
  const displayName = (user?.name ?? user?.email ?? t("دوست من", "there")).split(/[ @]/)[0];
  const todayLabel = formatDateLabel(today, { weekday: "short", month: "short", day: "numeric" }, locale);
  const sortedOpenTasks = useMemo(() => [...(myWork.data?.items ?? [])].filter((task) => task.status !== "done" && task.status !== "cancelled").sort((a, b) => PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority] || (a.dueAt ? new Date(a.dueAt).getTime() : Number.MAX_SAFE_INTEGER) - (b.dueAt ? new Date(b.dueAt).getTime() : Number.MAX_SAFE_INTEGER)), [myWork.data?.items]);
  const priorityTasks = sortedOpenTasks.slice(0, 5);
  const todayFocusTasks = sortedOpenTasks.filter((task) => (task.dueAt ? localDate(task.dueAt, timezone) === today : false) || (task.upcomingBlocks ?? []).some((block) => localDate(block.startsAt, timezone) === today)).slice(0, 5);
  const focusTasks = todayFocusTasks.length ? todayFocusTasks : priorityTasks;
  const projectProgress = (projects.data ?? []).slice(0, 5).map((project, index) => ({ project, timeline: projectTimelines[index]?.data as ProjectTimelineSummary | undefined }));
  const progressValues = projectProgress.map((item) => item.timeline?.summary.progressPercent).filter((value): value is number => typeof value === "number");
  const avgProjectProgress = progressValues.length ? Math.round(progressValues.reduce((sum, value) => sum + value, 0) / progressValues.length) : null;
  const weekLoad = useMemo(() => {
    const allEntries = [...(dashboard.data?.today.blocks ?? []), ...(dashboard.data?.upcomingBlocks ?? [])];
    const unique = new Map<string, DashboardCalendarEntry>();
    for (const entry of allEntries) unique.set(`${entry.kind}:${entry.id}`, entry);
    return Array.from({ length: 7 }, (_, index) => {
      const day = addDays(today, index);
      const intervals = Array.from(unique.values()).filter((entry) => !entry.isAllDay && entry.status !== "cancelled" && localDate(entry.startsAt, timezone) === day).map((entry) => ({ start: new Date(entry.startsAt).getTime(), end: new Date(entry.endsAt).getTime() })).filter((item) => item.end > item.start);
      const minutes = intervals.reduce((sum, item) => sum + Math.round((item.end - item.start) / 60_000), 0);
      return { day, label: formatDateLabel(day, { weekday: "short" }, locale), minutes };
    });
  }, [dashboard.data?.today.blocks, dashboard.data?.upcomingBlocks, today, timezone, locale]);
  const maxWeekMinutes = Math.max(60, ...weekLoad.map((item) => item.minutes));
  const goals = dashboard.data?.goals ?? [];
  const completeTask = (item: MyWorkItem) => updateTask.mutate({ id: item.id, status: "done" });

  return <div className="product-page overview-page">
    <header className="overview-page-header"><div><div className="overview-date-line">{todayLabel}</div><h1>{t("نمای کلی", "Overview")}</h1><p>{t("خلاصه‌ای از کارها، برنامه و پیشرفتت.", `Your work at a glance, ${displayName}.`)}</p></div><div className="overview-header-actions"><Link href="/tasks?new=1" className="product-btn primary"><Plus size={15} />{t("وظیفه جدید", "Add task")}</Link></div></header>

    <section className="overview-metrics-grid" aria-label={t("خلاصه کارها", "Work summary")}>
      <DashboardMetric icon={Check} label={t("وظایف امروز", "Tasks today")} value={dashboard.data?.tasks.dueToday ?? "—"} detail={t("موعد امروز", "Due today")} tone="neutral" />
      <DashboardMetric icon={FolderKanban} label={t("پروژه‌های فعال", "Active projects")} value={projects.data?.length ?? "—"} detail={activeWorkspace?.name ?? t("فضای کاری", "Workspace")} tone="blue" />
      <DashboardMetric icon={Activity} label={t("پیشرفت پروژه‌ها", "Project progress")} value={avgProjectProgress === null ? "—" : `${avgProjectProgress}%`} detail={t("پروژه‌های فعال منتخب", "Top active projects")} tone="green" />
      <DashboardMetric icon={Clock3} label={t("زمان برنامه‌ریزی‌شده", "Scheduled time")} value={formatMinutes(plannedMinutes, locale)} detail={t("امروز", "Today")} tone="orange" />
    </section>

    <div className="overview-main-grid">
      <section className="overview-panel overview-focus-panel">
        <div className="overview-panel-heading"><div><h2>{t("تمرکز امروز", todayFocusTasks.length ? "Today’s Focus" : "Priority work")}</h2><p>{t("کارهایی که بیشترین اهمیت را دارند.", todayFocusTasks.length ? "Tasks due or scheduled today." : "Your highest-priority open tasks.")}</p></div><Link href="/my-work">{t("مشاهده همه", "View all")} <ArrowUpRight size={14} /></Link></div>
        {myWork.isPending ? <div className="overview-panel-state">{t("در حال دریافت وظایف…", "Loading your tasks…")}</div> : myWork.isError ? <div className="overview-panel-state is-error">{t("وظایف بارگذاری نشدند.", "Tasks could not be loaded.")} <button type="button" onClick={() => void myWork.refetch()}>{t("تلاش دوباره", "Retry")}</button></div> : priorityTasks.length ? <div className="overview-task-list">{focusTasks.map((item) => <DashboardTask key={item.id} item={item} locale={locale} timezone={timezone} onComplete={completeTask} completing={updateTask.isPending} />)}</div> : <EmptyPanel title={t("همه‌چیز انجام شده", "You’re all caught up")} description={t("در حال حاضر کار بازی برای نمایش وجود ندارد.", "There are no open tasks in your work queue.")} action={<Link href="/tasks?new=1" className="overview-inline-link">{t("ساخت وظیفه", "Create a task")}</Link>} />}
        <div className="overview-panel-footer"><span><Layers3 size={14} />{t("کارهای شخصی و تیمی", "Personal and team work")}</span><strong>{overview.data?.tasks.open ?? "—"} {t("کار باز", "open")}</strong></div>
      </section>

      <section className="overview-panel overview-week-panel">
        <div className="overview-panel-heading"><div><h2>{t("این هفته", "This Week")}</h2><p>{t("بار کاری بر اساس زمان‌بندی ثبت‌شده.", "Workload based on scheduled time blocks.")}</p></div><Link href="/calendar">{t("تقویم", "Calendar")} <ArrowUpRight size={14} /></Link></div>
        {dashboard.isPending ? <div className="overview-panel-state">{t("در حال محاسبه برنامه…", "Calculating your schedule…")}</div> : <div className="overview-week-chart" role="img" aria-label={t("زمان برنامه‌ریزی‌شده برای هفت روز آینده", "Scheduled time over the next seven days")}>
          {weekLoad.map((item, index) => <div className="overview-week-column" key={item.day}><span className="overview-week-value">{item.minutes ? formatMinutes(item.minutes, locale) : "—"}</span><div className="overview-week-track"><i className={index === 0 ? "is-current" : ""} style={{ height: `${item.minutes ? Math.max(5, item.minutes / maxWeekMinutes * 100) : 3}%` }} /></div><small>{item.label}</small></div>)}
        </div>}
        <div className="overview-week-footer"><span>{t("زمان کل برنامه‌ریزی‌شده امروز", "Scheduled today")}</span><strong>{formatMinutes(plannedMinutes, locale)}</strong></div>
      </section>
    </div>

    <div className="overview-bottom-grid">
      <section className="overview-panel">
        <div className="overview-panel-heading"><div><h2>{t("پروژه‌ها", "Projects")}</h2><p>{t("وضعیت پروژه‌های در جریان.", "A quick look at active delivery.")}</p></div><Link href="/projects">{t("همه پروژه‌ها", "View all")} <ArrowUpRight size={14} /></Link></div>
        {projects.isPending ? <div className="overview-panel-state">{t("در حال دریافت پروژه‌ها…", "Loading projects…")}</div> : projectProgress.length ? <div className="overview-project-list">{projectProgress.map(({ project, timeline }) => <Link key={project.id} href={`/projects/${project.id}`} className="overview-project-row"><span className="overview-project-mark"><FolderKanban size={16} /></span><span className="overview-project-copy"><strong>{project.name}</strong><small>{project._count?.tasks ?? 0} {t("وظیفه", "tasks")}</small></span><ProgressTrack value={timeline?.summary.progressPercent ?? 0} tone="green" /><b>{timeline ? `${timeline.summary.progressPercent}%` : "—"}</b></Link>)}</div> : <EmptyPanel title={t("پروژه فعالی نیست", "No active projects")} description={t("اولین پروژه‌ات را بساز.", "Create your first project to get started.")} action={<Link href="/projects" className="overview-inline-link">{t("ساخت پروژه", "Create project")}</Link>} />}
      </section>

      <section className="overview-panel overview-schedule-panel">
        <div className="overview-panel-heading"><div><h2>{t("برنامه امروز", "Today’s Schedule")}</h2><p>{t("جلسه‌ها و بلوک‌های تمرکز.", "Meetings and focus blocks.")}</p></div><Link href="/calendar">{t("باز کردن", "Open")} <ArrowUpRight size={14} /></Link></div>
        {dashboard.isPending ? <div className="overview-panel-state">{t("در حال دریافت برنامه…", "Loading schedule…")}</div> : blocks.length ? <div className="overview-event-list">{blocks.slice(0, 5).map((entry) => <CalendarPreview key={`${entry.kind}-${entry.id}`} entry={entry} locale={locale} timezone={timezone} workspaceName={activeWorkspace?.name ?? "NEXORA"} />)}</div> : <EmptyPanel title={t("برنامه‌ای ثبت نشده", "Nothing scheduled yet")} description={t("از تقویم برای زمان‌بندی کارها استفاده کن.", "Use Calendar to plan a focus block or meeting.")} />}
      </section>

      <section className="overview-panel overview-goals-panel">
        <div className="overview-panel-heading"><div><h2>{t("هدف‌های فعال", "Active Goals")}</h2><p>{t("پیشرفت در مسیر اهداف.", "Progress toward your outcomes.")}</p></div><Link href="/goals">{t("همه هدف‌ها", "View all")} <ArrowUpRight size={14} /></Link></div>
        {goals.length ? <div className="overview-goal-list">{goals.slice(0, 3).map((goal) => <Link key={goal.id} href={`/goals/${goal.id}`} className="overview-goal-row"><span><Target size={16} /></span><div><strong>{goal.title}</strong><small>{goal.deadline ? formatProductDate(goal.deadline, locale, goalTimezone) : t("بدون موعد", "No deadline")}</small><ProgressTrack value={goal.progress?.percent ?? 0} tone="green" /></div><b>{goal.progress?.percent ?? 0}%</b></Link>)}</div> : <EmptyPanel title={t("هنوز هدفی ثبت نشده", "No active goals yet")} description={t("یک هدف بساز تا پیشرفت بلندمدتت را دنبال کنی.", "Create a goal to track longer-term progress.")} />}
      </section>
    </div>

    {activity.data?.length ? <section className="overview-panel overview-activity-panel"><div className="overview-panel-heading"><div><h2>{t("فعالیت‌های اخیر", "Recent Activity")}</h2><p>{t("تغییرات اخیر فضای کاری.", "Recent workspace updates.")}</p></div><Link href="/team">{t("تیم", "Team")} <ArrowUpRight size={14} /></Link></div><div className="overview-activity-list">{activity.data.map((item) => <div className="overview-activity-row" key={item.id}><Avatar name={item.actor?.name} email={item.actor?.email} /><div><strong>{item.actor?.name ?? item.actor?.email ?? t("عضو تیم", "A teammate")} {activityCopy(item.action, locale)}</strong><small>{new Intl.RelativeTimeFormat(locale === "fa" ? "fa" : "en", { numeric: "auto" }).format(-Math.max(0, Math.round((Date.now() - new Date(item.createdAt).getTime()) / 60_000)), "minute")}</small></div><Activity size={15} /></div>)}</div></section> : null}
  </div>;
}
