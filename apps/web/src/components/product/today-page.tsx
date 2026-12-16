"use client";

import Link from "next/link";
import { useMemo, type CSSProperties } from "react";
import {
  AlertCircle,
  ArrowUpLeft,
  ArrowUpRight,
  CalendarClock,
  CalendarDays,
  CheckCircle2,
  Circle,
  Clock3,
  Compass,
  ExternalLink,
  ListTodo,
  Layers3,
  Plus,
  RefreshCw,
  Sparkles,
  Target,
  Users,
  Zap,
} from "lucide-react";
import { useDashboard } from "@/features/dashboard/queries";
import { useMyWorkItems, useMyWorkNextActions, useMyWorkOverview, type MyWorkItem, type MyWorkNextAction } from "@/features/my-work/queries";
import { useUpdateTask } from "@/features/tasks/queries";
import type { DashboardCalendarEntry } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/auth-context";
import { useLanguage } from "@/components/i18n/language-provider";
import { useWorkspace } from "@/components/workspace/workspace-provider";
import { formatDateLabel, localDate, todayIn } from "@/lib/tz";
import { EmptyPanel, formatMinutes, formatProductDate } from "./shared";

type TodayEvent = DashboardCalendarEntry & { workspaceName?: string; taskId?: string | null };
const PRIORITY_ORDER: Record<MyWorkItem["priority"], number> = { urgent: 0, high: 1, medium: 2, low: 3 };

function safeCalendarUrl(value: string | null | undefined) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function timeLabel(value: string, locale: "fa" | "en", timezone: string) {
  return new Intl.DateTimeFormat(locale === "fa" ? "fa-IR" : "en-GB", { timeZone: timezone, hour: "2-digit", minute: "2-digit" }).format(new Date(value));
}

function eventMinutes(event: Pick<TodayEvent, "startsAt" | "endsAt">): number {
  const start = Date.parse(event.startsAt);
  const end = Date.parse(event.endsAt);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 0;
  return Math.round((end - start) / 60_000);
}

function isOpen(item: MyWorkItem) {
  return item.status === "todo" || item.status === "in_progress";
}

function isTodayItem(item: MyWorkItem, today: string, timezone: string) {
  if (item.dueAt && localDate(item.dueAt, timezone) === today) return true;
  if (item.startAt && localDate(item.startAt, timezone) === today) return true;
  return (item.upcomingBlocks ?? []).some((block) => localDate(block.startsAt, timezone) === today);
}

function TodayTaskRow({ item, locale, timezone, onComplete, completing }: {
  item: MyWorkItem;
  locale: "fa" | "en";
  timezone: string;
  onComplete: (item: MyWorkItem) => void;
  completing: boolean;
}) {
  const { t } = useLanguage();
  const fa = locale === "fa";
  const canComplete = item.permissions?.canComplete ?? item.workspace.role !== "guest";
  const priority = item.priority;
  const priorityLabel = fa ? ({ urgent: "فوری", high: "زیاد", medium: "متوسط", low: "کم" }[priority]) : priority[0]!.toUpperCase() + priority.slice(1);
  const dueLabel = item.dueAt ? formatProductDate(item.dueAt, locale, timezone) : t("بدون موعد", "No due date");
  const scheduledAt = item.upcomingBlocks?.find((block) => localDate(block.startsAt, timezone) === todayIn(timezone));
  return (
    <article className="today-task-row">
      <button
        type="button"
        className="today-task-check"
        disabled={!canComplete || completing}
        onClick={() => onComplete(item)}
        aria-label={t(`تکمیل ${item.title}`, `Complete ${item.title}`)}
        title={canComplete ? t("انجام شد", "Mark complete") : t("دسترسی فقط خواندنی", "Read-only access")}
      >
        {completing ? <span className="today-task-spinner" /> : <Circle size={19} />}
      </button>
      <div className="today-task-main">
        <div className="today-task-title-line"><strong>{item.title}</strong>{item.dependencyState === "blocked" && <span className="today-blocked-badge"><AlertCircle size={11} />{t("وابسته", "Blocked")}</span>}</div>
        <div className="today-task-context">
          <span>{item.workspace.name}</span>
          {item.project?.name && <><i>·</i><span>{item.project.name}</span></>}
          {item.source === "team" && item.assignee?.name && <><i>·</i><span>{t("مسئول", "Assigned")}: {item.assignee.name}</span></>}
        </div>
      </div>
      <div className="today-task-trailing">
        <span className={`today-priority is-${priority}`}><i />{priorityLabel}</span>
        {scheduledAt ? <time><Clock3 size={12} />{timeLabel(scheduledAt.startsAt, locale, timezone)}</time> : <time><CalendarDays size={12} />{dueLabel}</time>}
        <span className={`today-source is-${item.source}`}>{item.source === "team" ? t("تیمی", "Team") : t("شخصی", "Personal")}</span>
      </div>
    </article>
  );
}

function TodayEventRow({ event, locale, timezone, workspaceName }: {
  event: TodayEvent;
  locale: "fa" | "en";
  timezone: string;
  workspaceName: string;
}) {
  const { t } = useLanguage();
  const external = event.kind === "external_event";
  const externalUrl = safeCalendarUrl(event.htmlLink);
  const content = (
    <>
      <span className="today-event-time">{event.isAllDay ? t("تمام روز", "All day") : timeLabel(event.startsAt, locale, timezone)}</span>
      <span className={`today-event-dot ${external ? "is-external" : "is-nexora"}`} />
      <span className="today-event-content">
        <strong>{event.title}</strong>
        <small>
          {event.isAllDay ? t("رویداد تمام‌روزه", "All-day event") : formatMinutes(eventMinutes(event), locale)}
          <span>·</span>
          {event.workspaceName ?? (external ? event.source : workspaceName)}
          {event.location && <><span>·</span>{event.location}</>}
        </small>
      </span>
      {external && externalUrl && <ExternalLink size={14} className="today-event-external" />}
    </>
  );
  if (external && externalUrl) return <a className="today-event-row" href={externalUrl} target="_blank" rel="noreferrer">{content}</a>;
  return <Link className="today-event-row" href={event.taskId ? "/my-work" : "/calendar"}>{content}</Link>;
}

function TodayMetric({ icon: Icon, label, value, note, tone }: {
  icon: typeof CalendarDays;
  label: string;
  value: string | number;
  note: string;
  tone: "violet" | "red" | "blue" | "green";
}) {
  return <article className={`today-metric is-${tone}`}><span><Icon size={16} /></span><div><small>{label}</small><strong>{value}</strong><em>{note}</em></div></article>;
}

export function TodayProductPage() {
  const { user } = useAuth();
  const { locale, t } = useLanguage();
  const { activeWorkspace } = useWorkspace();
  const timezone = user?.timezone ?? "UTC";
  const today = todayIn(timezone);
  const now = Date.now();
  const dashboard = useDashboard(activeWorkspace?.id);
  const overview = useMyWorkOverview();
  const nextActions = useMyWorkNextActions(1);
  const work = useMyWorkItems({ status: "all", pageSize: 100 });
  const updateTask = useUpdateTask();
  const items = work.data?.items ?? [];

  const openItems = useMemo(() => items.filter(isOpen), [items]);
  const todayItems = useMemo(() => openItems
    .filter((item) => isTodayItem(item, today, timezone))
    .sort((a, b) => PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority]
      || (a.dueAt ? new Date(a.dueAt).getTime() : Number.MAX_SAFE_INTEGER) - (b.dueAt ? new Date(b.dueAt).getTime() : Number.MAX_SAFE_INTEGER)), [openItems, today, timezone]);
  const overdueItems = useMemo(() => openItems
    .filter((item) => item.dueAt && new Date(item.dueAt).getTime() < now)
    .sort((a, b) => new Date(a.dueAt!).getTime() - new Date(b.dueAt!).getTime())
    .slice(0, 5), [openItems, now]);
  const events = useMemo<TodayEvent[]>(() => {
    const base = (dashboard.data?.today.blocks ?? []).map((entry) => ({ ...entry, workspaceName: activeWorkspace?.name ?? t("فضای کاری", "Workspace") }));
    const knownIds = new Set(base.map((entry) => entry.id));
    const unified: TodayEvent[] = [];
    for (const item of items) {
      if (!isOpen(item)) continue;
      for (const block of item.upcomingBlocks ?? []) {
        if (knownIds.has(block.id) || localDate(block.startsAt, timezone) !== today) continue;
        knownIds.add(block.id);
        unified.push({
          id: block.id,
          title: item.title,
          startsAt: block.startsAt,
          endsAt: block.endsAt,
          status: block.status,
          kind: "schedule_block",
          source: item.source,
          taskId: item.id,
          workspaceName: item.workspace.name,
        });
      }
    }
    return [...base, ...unified].filter((entry) => entry.status !== "cancelled").sort((a, b) => {
      if (a.isAllDay && !b.isAllDay) return -1;
      if (!a.isAllDay && b.isAllDay) return 1;
      return a.startsAt.localeCompare(b.startsAt);
    });
  }, [dashboard.data?.today.blocks, items, activeWorkspace?.name, timezone, today, t]);

  const completedToday = useMemo(() => {
    const scheduledTaskIds = new Set(events.map((event) => event.taskId).filter((id): id is string => Boolean(id)));
    return items.filter((item) => item.status === "done"
      && item.completedAt
      && localDate(item.completedAt, timezone) === today
      && (isTodayItem(item, today, timezone) || scheduledTaskIds.has(item.id)));
  }, [items, events, today, timezone]);

  const plannedMinutes = useMemo(() => {
    const intervals = events
      .filter((event) => !event.isAllDay)
      .map((event) => ({ start: new Date(event.startsAt).getTime(), end: new Date(event.endsAt).getTime() }))
      .filter((interval) => Number.isFinite(interval.start) && Number.isFinite(interval.end) && interval.end > interval.start)
      .sort((a, b) => a.start - b.start);
    let total = 0;
    let current: { start: number; end: number } | null = null;
    for (const interval of intervals) {
      if (!current) current = { ...interval };
      else if (interval.start <= current.end) current.end = Math.max(current.end, interval.end);
      else { total += current.end - current.start; current = { ...interval }; }
    }
    if (current) total += current.end - current.start;
    return Math.round(total / 60_000);
  }, [events]);
  const upcomingEvent = events.find((event) => !event.isAllDay && new Date(event.endsAt).getTime() > now);
  const dateLabel = formatDateLabel(today, { weekday: "long", month: "long", day: "numeric" }, locale);
  const completedCount = completedToday.length;
  const taskTotal = todayItems.length + completedCount;
  const completionPercent = taskTotal > 0 ? Math.round((completedCount / taskTotal) * 100) : 0;
  const completeTask = (item: MyWorkItem) => updateTask.mutate({ id: item.id, status: "done" });

  return (
    <div className="product-page today-v17-page">
      <header className="today-v17-header">
        <div>
          <span className="today-v17-eyebrow"><span />{t("برنامه روزانه", "DAILY WORKSPACE")}</span>
          <h1>{t("امروز", "Today")}</h1>
          <p>{t(`${dateLabel} · یک روز واقعی، با برنامه‌ای قابل اجرا.`, `${dateLabel} · A realistic plan for the day ahead.`)}</p>
        </div>
        <div className="today-v17-header-actions">
          <Link href="/my-work" className="today-v17-btn is-secondary"><Layers3 size={15} />{t("همه کارهای من", "All my work")}</Link>
          <Link href="/tasks?new=1" className="today-v17-btn is-primary"><Plus size={15} />{t("وظیفه جدید", "New task")}</Link>
        </div>
      </header>

      <section className="today-v17-hero">
        <div className="today-v17-hero-copy">
          <span className="today-v17-hero-kicker"><Sparkles size={14} />{t("تمرکز امروز", "TODAY’S FOCUS")}</span>
          <h2>{todayItems.length > 0 ? t(`${todayItems.length} کار برای امروز پیش رو داری.`, `You have ${todayItems.length} tasks in today’s focus list.`) : t("امروز را با یک قدم روشن شروع کن.", "Start the day with one clear next step.")}</h2>
          <p>{upcomingEvent ? t(`رویداد بعدی: ${upcomingEvent.title} در ساعت ${timeLabel(upcomingEvent.startsAt, locale, timezone)}.`, `Next on your schedule: ${upcomingEvent.title} at ${timeLabel(upcomingEvent.startsAt, locale, timezone)}.`) : t("برنامه زمان‌بندی‌شده‌ای برای ادامه روز پیدا نشد؛ می‌توانی زمانت را آگاهانه برنامه‌ریزی کنی.", "There’s no upcoming block on your calendar. Use the open space intentionally.")}</p>
          <div className="today-v17-hero-actions">
            <Link href="/my-work" className="today-v17-hero-link">{t("برنامه‌ریزی دوباره با AI", "Replan with AI")} <ArrowUpRight size={14} /></Link>
            <Link href="/calendar" className="today-v17-hero-link is-muted">{t("باز کردن تقویم", "Open calendar")} <CalendarDays size={14} /></Link>
          </div>
        </div>
        <div className="today-v17-hero-side">
          <div className="today-v17-progress-ring" style={{ "--progress": `${completionPercent}%` } as CSSProperties}>
            <div><strong>{completionPercent}%</strong><span>{t("پیشرفت امروز", "Today’s progress")}</span></div>
          </div>
          <div className="today-v17-progress-copy"><strong>{completedCount} / {taskTotal}</strong><span>{t("کار تکمیل‌شده در فهرست امروز", "tasks completed in today’s list")}</span></div>
        </div>
        <span className="today-v17-hero-glow" />
      </section>

      <section className="today-v17-metrics">
        <TodayMetric icon={ListTodo} label={t("کارهای امروز", "Today’s tasks")} value={todayItems.length} note={t("در فهرست تمرکز", "In your focus list")} tone="violet" />
        <TodayMetric icon={AlertCircle} label={t("عقب‌افتاده", "Overdue")} value={overview.data?.tasks.overdue ?? "—"} note={t("در تمام فضاهای کاری", "Across all workspaces")} tone="red" />
        <TodayMetric icon={CalendarClock} label={t("بازه‌های امروز", "Today’s blocks")} value={events.length} note={formatMinutes(plannedMinutes, locale)} tone="blue" />
        <TodayMetric icon={CheckCircle2} label={t("تکمیل‌شده امروز", "Completed today")} value={completedCount} note={t("در وظایف دریافت‌شده", "In loaded work items")} tone="green" />
      </section>

      <section className="today-v17-next-action" aria-live="polite" aria-label={t("پیشنهاد قدم بعدی", "Recommended next action")}>
        <div className="today-v17-next-action-heading">
          <span className="today-v17-ai-icon"><Compass size={17} /></span>
          <div><span className="today-v17-panel-kicker">{t("پیشنهاد مبتنی بر برنامه", "PLANNER-GROUNDED SUGGESTION")}</span><h2>{t("قدم بعدی پیشنهادی", "Suggested next step")}</h2></div>
          <Link href="/my-work">{t("بررسی برنامه", "Review plan")} <ArrowUpRight size={13} /></Link>
        </div>
        {nextActions.isPending ? (
          <div className="today-v17-next-action-state"><span className="today-v17-spinner" />{t("در حال بررسی ظرفیت و کارهای قابل انجام…", "Checking capacity and feasible work…")}</div>
        ) : nextActions.isError ? (
          <div className="today-v17-next-action-state is-error">{t("پیشنهاد برنامه‌ریز در دسترس نیست؛ فهرست کارهای امروز همچنان پایین صفحه است.", "Planner suggestion is unavailable; your regular focus list is still below.")} <button type="button" onClick={() => void nextActions.refetch()}>{t("تلاش دوباره", "Retry")}</button></div>
        ) : nextActions.data?.recommendedNextAction ? (() => {
          const action: MyWorkNextAction = nextActions.data.recommendedNextAction;
          const title = action.kind === "existing_commitment" && action.task ? action.task.title : action.title;
          const goalTitle = action.goal?.title ?? action.task?.goalTitle ?? null;
          const minutes = action.minutes ?? Math.max(0, Math.round((Date.parse(action.endsAt) - Date.parse(action.startsAt)) / 60_000));
          const priorityLabel = action.priority ? t(
            ({ urgent: "فوری", high: "زیاد", medium: "متوسط", low: "کم" } as const)[action.priority],
            ({ urgent: "Urgent", high: "High", medium: "Medium", low: "Low" } as const)[action.priority],
          ) : null;
          const estimateBasis = action.estimateAdjusted
            ? t("مدت با سابقه کار اصلاح شده", "Duration adjusted using work history")
            : action.estimateEvidence?.source === "user_estimate"
              ? t("بر پایه برآورد خودت", "Based on your estimate")
              : action.estimateEvidence?.source === "personal_calibration"
                ? t("بر پایه زمان‌های واقعی کارهای مشابه", "Based on your similar completed work")
                : t("برآورد محافظه‌کارانه سیستم", "Conservative system estimate");
          return (
            <div className="today-v17-next-action-body">
              <div className="today-v17-next-action-copy">
                <span className={`today-v17-next-action-badge ${action.kind === "existing_commitment" ? "is-scheduled" : "is-proposed"}`}>
                  {action.kind === "existing_commitment" ? t("از قبل در تقویم", "Already scheduled") : t("پیشنهاد برنامه‌ریز · اعمال‌نشده", "Planner suggestion · not applied")}
                </span>
                <strong>{title}</strong>
                <p>{action.kind === "existing_commitment"
                  ? t("این بازه از قبل برنامه‌ریزی شده؛ اگر شرایط عوض شده، می‌توانی سناریوی بازیابی را بررسی کنی.", "This block is already on your schedule. If your day has changed, review a recovery plan.")
                  : t("این کار در ظرفیت امروز و با توجه به تقویم و وابستگی‌ها جا می‌شود. چیزی هنوز تغییر نکرده است.", "This task fits today's capacity, calendar and dependencies. Nothing has been changed.")}</p>
                <div className="today-v17-next-action-meta">
                  <span><Clock3 size={12} />{timeLabel(action.startsAt, locale, timezone)} · {formatMinutes(minutes, locale)}</span>
                  {action.source && <span>{action.source === "team" ? t("کار تیمی", "Team task") : t("کار شخصی", "Personal task")}</span>}
                  {priorityLabel && <span><Zap size={12} />{priorityLabel}</span>}
                  {action.dueAt && <span><CalendarDays size={12} />{t("موعد", "Due")}: {formatProductDate(action.dueAt, locale, timezone)}</span>}
                  {goalTitle && <span><Target size={12} />{goalTitle}</span>}
                  {action.kind === "suggested_task" && <span title={action.estimateReason ?? undefined}>{estimateBasis}</span>}
                </div>
              </div>
              <div className="today-v17-next-action-capacity">
                <strong>{formatMinutes(nextActions.data.summary.remainingCapacityMinutes, locale)}</strong>
                <span>{t("ظرفیت باقی‌مانده", "capacity remaining")}</span>
                {nextActions.data.summary.unscheduledTasks > 0 && <small>{t(`${nextActions.data.summary.unscheduledTasks} کار در ظرفیت امروز جا نشد`, `${nextActions.data.summary.unscheduledTasks} task(s) do not fit today`)}</small>}
              </div>
            </div>
          );
        })() : (
          <div className="today-v17-next-action-state">{t("برای امروز بازهٔ آزاد مناسبی برای کار پیدا نشد. موعدها و کارهای زمان‌بندی‌نشده را در «کارهای من» بررسی کن.", "No suitable work slot was found today. Review deadlines and unscheduled tasks in My Work.")} <Link href="/my-work">{t("باز کردن کارهای من", "Open My Work")} <ArrowUpRight size={13} /></Link></div>
        )}
      </section>

      <div className="today-v17-main-grid">
        <section className="today-v17-panel today-v17-timeline-panel">
          <div className="today-v17-panel-heading"><div><span className="today-v17-panel-kicker">{t("برنامه زمان‌بندی", "YOUR TIMELINE")}</span><h2>{t("رویدادها و بازه‌های امروز", "Events & focus blocks")}</h2><p>{t("رویدادهای تقویم فضای فعلی و بازه‌های وظایف قابل‌دسترسی را یک‌جا ببین.", "Calendar events from the active workspace and accessible task blocks, together.")}</p></div><Link href="/calendar">{t("تقویم کامل", "Full calendar")} <ArrowUpRight size={14} /></Link></div>
          {dashboard.isPending || work.isPending ? <div className="today-v17-state"><span className="today-v17-spinner" />{t("در حال آماده‌سازی برنامه امروز…", "Preparing today’s timeline…")}</div> : dashboard.isError && work.isError ? <div className="today-v17-state is-error">{t("دریافت برنامه با مشکل مواجه شد.", "Could not load today’s plan.")} <button onClick={() => { void dashboard.refetch(); void work.refetch(); }}><RefreshCw size={13} />{t("تلاش دوباره", "Retry")}</button></div> : events.length ? <div className="today-v17-timeline">{events.map((event) => <TodayEventRow key={`${event.kind}-${event.id}`} event={event} locale={locale} timezone={timezone} workspaceName={activeWorkspace?.name ?? t("فضای کاری", "Workspace")} />)}</div> : <EmptyPanel title={t("تقویم امروز خالی است", "Your calendar is clear")} description={t("یک بازه تمرکز بساز یا وظیفه‌ای را زمان‌بندی کن تا برنامه اینجا نمایش داده شود.", "Create a focus block or schedule a task to build your day.")} action={<Link href="/calendar" className="today-v17-inline-link">{t("برنامه‌ریزی زمان", "Schedule time")}</Link>} />}
          <div className="today-v17-panel-footer"><span><Clock3 size={13} />{t("زمان برنامه‌ریزی‌شده", "Scheduled time")}</span><strong>{formatMinutes(plannedMinutes, locale)}</strong></div>
        </section>

        <section className="today-v17-panel today-v17-focus-panel">
          <div className="today-v17-panel-heading"><div><span className="today-v17-panel-kicker">{t("قدم بعدی", "NEXT ACTIONS")}</span><h2>{t("فهرست تمرکز", "Focus list")}</h2><p>{t("کارهای شخصی و تیمی که امروز باید به آن‌ها توجه کنی.", "Personal and team tasks that deserve attention today.")}</p></div><span className="today-v17-count">{todayItems.length}</span></div>
          {work.isPending ? <div className="today-v17-state"><span className="today-v17-spinner" />{t("در حال دریافت وظایف…", "Loading tasks…")}</div> : work.isError ? <div className="today-v17-state is-error">{t("وظایف بارگذاری نشدند.", "Could not load tasks.")} <button onClick={() => void work.refetch()}>{t("تلاش دوباره", "Retry")}</button></div> : todayItems.length ? <div className="today-v17-task-list">{todayItems.slice(0, 7).map((item) => <TodayTaskRow key={item.id} item={item} locale={locale} timezone={timezone} onComplete={completeTask} completing={updateTask.isPending} />)}</div> : <EmptyPanel title={t("فهرست امروز خالی است", "Nothing in your focus list")} description={t("کارهایی که موعد یا زمان‌بندی آن‌ها امروز است، اینجا جمع می‌شوند.", "Tasks due or scheduled for today will appear here.")} action={<Link href="/tasks?new=1" className="today-v17-inline-link">{t("افزودن وظیفه", "Add a task")}</Link>} />}
          <div className="today-v17-panel-footer"><span><Users size={13} />{t("کارهای تیمی و شخصی", "Personal & team tasks")}</span><strong>{overview.data?.workspaces.total ?? "—"} {t("فضا", "spaces")}</strong></div>
        </section>
      </div>

      <div className="today-v17-bottom-grid">
        <section className="today-v17-panel today-v17-overdue-panel">
          <div className="today-v17-panel-heading"><div><span className="today-v17-panel-kicker is-warning">{t("نیازمند توجه", "NEEDS ATTENTION")}</span><h2>{t("کارهای عقب‌افتاده", "Overdue tasks")}</h2><p>{t("مواردی که موعدشان گذشته و هنوز باز هستند.", "Open tasks whose deadlines have passed.")}</p></div><Link href="/my-work">{t("مدیریت کارها", "Manage work")} <ArrowUpRight size={14} /></Link></div>
          {overdueItems.length ? <div className="today-v17-overdue-list">{overdueItems.map((item) => <div className="today-v17-overdue-row" key={item.id}><span className="today-v17-overdue-mark"><AlertCircle size={14} /></span><span><strong>{item.title}</strong><small>{item.workspace.name} · {item.dueAt ? formatProductDate(item.dueAt, locale, timezone) : "—"}</small></span><b>{item.priority === "urgent" || item.priority === "high" ? t("مهم", "High") : t("باز", "Open")}</b></div>)}</div> : <div className="today-v17-clear-state"><CheckCircle2 size={18} /><span>{t("هیچ کار عقب‌افتاده‌ای در فهرست دریافت‌شده وجود ندارد.", "No overdue tasks in the loaded work list.")}</span></div>}
        </section>

        <section className="today-v17-ai-card">
          <span className="today-v17-ai-icon"><Compass size={18} /></span>
          <span className="today-v17-panel-kicker">{t("برنامه‌ریزی تطبیقی", "ADAPTIVE PLANNING")}</span>
          <h2>{t("برنامه با واقعیت روزت هماهنگ باشد.", "Let the plan adapt to your real day.")}</h2>
          <p>{t("اگر زمانت کم شد یا کاری عقب افتاد، سناریوهای جدید را با توجه به ظرفیت و موعدها بررسی کن.", "When time gets tight or work slips, compare new scenarios against your capacity and deadlines.")}</p>
          <div className="today-v17-ai-facts"><span><Zap size={13} />{t("ظرفیت واقعی", "Real capacity")}</span><span><Target size={13} />{t("اولویت‌ها و موعدها", "Priorities & deadlines")}</span></div>
          <Link href="/my-work" className="today-v17-ai-button">{t("ساخت برنامه جدید", "Build a new plan")} <ArrowUpLeft size={15} /></Link>
        </section>
      </div>

      {work.data?.meta && work.data.meta.total > work.data.items.length && <p className="today-v17-data-note">{t(`نمایش ${work.data.items.length} مورد از ${work.data.meta.total} وظیفه قابل‌دسترسی؛ برای مشاهده همه موارد وارد کارهای من شو.`, `Showing ${work.data.items.length} of ${work.data.meta.total} accessible tasks. Open My Work to browse the full list.`)} <Link href="/my-work">{t("مشاهده همه", "View all")}</Link></p>}
    </div>
  );
}

