"use client";

import Link from "next/link";

import {
  CalendarDays,
  ChevronLeft,
  Clock3,
  ChevronRight,
  Plus,
  Sparkles,
  Layers3,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { AutoScheduleDialog } from "@/components/tasks/auto-schedule-dialog";
import { WeekCalendarGrid } from "@/components/calendar/week-calendar-grid";
import { BlockFormDialog } from "@/components/tasks/block-form-dialog";
import { ConfirmDialog } from "@/components/ui/dialog";
import { ErrorState, LoadingBlock } from "@/components/ui/feedback";
import { ActionMenu } from "@/components/ui/menu";
import { Badge, Button, Card } from "@/components/ui/primitives";
import { useToast } from "@/components/ui/toast";
import { useBlocks, useDeleteBlock, useSweepMissed, useUpdateBlock } from "@/features/schedule/queries";
import { usePreferences } from "@/features/settings/queries";
import { useMyWorkItems } from "@/features/my-work/queries";
import type { ScheduleBlock } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/auth-context";
import { useLanguage } from "@/components/i18n/language-provider";
import { cn } from "@/lib/cn";
import {
  addDays,
  addMonths,
  daysBetween,
  formatDateLabel,
  localDate,
  localTime,
  startOfLocalDay,
  startOfMonth,
  startOfWeek,
  todayIn,
  zonedToUtc,
} from "@/lib/tz";
import { layoutOverlappingIntervals, unionDurationMinutes } from "@/components/calendar/calendar-layout";

type CalendarMode = "day" | "week" | "month" | "timeline";

const STATUS_STYLE: Record<ScheduleBlock["status"], string> = {
  planned: "border-brand-200 bg-brand-50 text-ink",
  completed: "border-ok/30 bg-ok-soft text-ink",
  missed: "border-bad/30 bg-bad-soft text-ink",
  cancelled: "border-line bg-canvas opacity-60 text-muted",
};

const HOUR_HEIGHT = 56;
const DAY_START_HOUR = 0;
const DAY_END_HOUR = 24;
const HOURS = Array.from({ length: DAY_END_HOUR - DAY_START_HOUR }, (_, index) => index + DAY_START_HOUR);

function minutesOfDay(clock: string) {
  const [hour = 0, minute = 0] = clock.split(":").map(Number);
  return hour * 60 + minute;
}

function clockLabel(hour: number, locale: "fa" | "en") {
  if (locale === "fa") return new Intl.DateTimeFormat("fa-IR", { timeZone: "UTC", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(Date.UTC(2020, 0, 1, hour % 24, 0)));
  if (hour === 0 || hour === 24) return "12 AM";
  if (hour === 12) return "12 PM";
  return `${hour % 12}${hour < 12 ? " AM" : " PM"}`;
}

function formatDuration(minutes: number, locale: "fa" | "en") {
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  if (locale === "fa") {
    const number = new Intl.NumberFormat("fa-IR");
    if (!hours && !remainder) return "۰ دقیقه";
    return [hours ? `${number.format(hours)} ساعت` : "", remainder ? `${number.format(remainder)} دقیقه` : ""].filter(Boolean).join(" و ");
  }
  if (!hours && !remainder) return "0m";
  return [hours ? `${hours}h` : "", remainder ? `${remainder}m` : ""].filter(Boolean).join(" ");
}

export default function CalendarPage() {
  const { user } = useAuth();
  const { locale, t } = useLanguage();
  const isFa = locale === "fa";
  const timezone = user?.timezone ?? "UTC";
  const dateLabel = (date: string, options: Intl.DateTimeFormatOptions) => formatDateLabel(date, options, locale);
  const displayTime = (date: string) => new Intl.DateTimeFormat(isFa ? "fa-IR" : "en-GB", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(date));
  const toast = useToast();
  const prefs = usePreferences();
  const workItems = useMyWorkItems({ pageSize: 50 });
  const today = todayIn(timezone);
  const weekStartsOn = isFa ? 6 : (prefs.data?.weekStartsOn ?? 1);

  const [mode, setMode] = useState<CalendarMode>("day");
  const [calendarFilter, setCalendarFilter] = useState<"all" | "planned" | "completed" | "missed">("all");
  const dayTimelineRef = useRef<HTMLDivElement>(null);
  const [anchor, setAnchor] = useState(today);
  const weekStart = startOfWeek(anchor, weekStartsOn);
  const monthStart = startOfMonth(anchor);
  const nextMonthStart = addMonths(monthStart, 1);
  const monthGridStart = startOfWeek(monthStart, weekStartsOn);
  const monthGridEnd = addDays(startOfWeek(addDays(nextMonthStart, -1), weekStartsOn), 7);
  const monthGridDays = useMemo(
    () => Array.from({ length: daysBetween(monthGridStart, monthGridEnd) }, (_, index) => addDays(monthGridStart, index)),
    [monthGridStart, monthGridEnd],
  );
  const weekDays = useMemo(() => Array.from({ length: 7 }, (_, index) => addDays(weekStart, index)), [weekStart]);

  const rangeStart = mode === "day" ? anchor : mode === "week" ? weekStart : mode === "timeline" ? anchor : monthGridStart;
  const rangeEnd = mode === "day" ? addDays(anchor, 1) : mode === "week" ? addDays(weekStart, 7) : mode === "timeline" ? addDays(anchor, 7) : monthGridEnd;
  const from = startOfLocalDay(rangeStart, timezone).toISOString();
  const to = startOfLocalDay(rangeEnd, timezone).toISOString();
  const blocks = useBlocks(from, to);
  const update = useUpdateBlock();
  const remove = useDeleteBlock();
  const sweep = useSweepMissed();
  const [blockDialog, setBlockDialog] = useState<{ open: boolean; block: ScheduleBlock | null; date?: string; time?: string; defaultTitle?: string }>({ open: false, block: null });
  const [clockNow, setClockNow] = useState<Date | null>(null);
  const [autoOpen, setAutoOpen] = useState(false);
  const [deleting, setDeleting] = useState<ScheduleBlock | null>(null);

  // Convert stale planned sessions into visible missed sessions only once per page visit.
  const swept = useRef(false);
  useEffect(() => {
    if (swept.current) return;
    swept.current = true;
    sweep.mutate(undefined, {
      onSuccess: (result) => result.missedCount > 0 && toast.success(t(`${result.missedCount} بازه قبلی به‌عنوان ازدست‌رفته ثبت شد`, `${result.missedCount} past blocks were marked as missed`)),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    setClockNow(new Date());
    const timer = window.setInterval(() => setClockNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (mode === "day" && dayTimelineRef.current) {
      dayTimelineRef.current.scrollTop = 7 * HOUR_HEIGHT;
    }
  }, [mode, anchor]);

  const visibleBlocks = useMemo(() => (blocks.data ?? []).filter((block) => block.status !== "cancelled"), [blocks.data]);
  // Count every block that overlaps the selected period, including overnight spillovers.
  const periodStart = mode === "month" ? monthStart : rangeStart;
  const periodEnd = mode === "month" ? nextMonthStart : rangeEnd;
  const periodBlocks = useMemo(() => {
    const periodStartAt = startOfLocalDay(periodStart, timezone).getTime();
    const periodEndAt = startOfLocalDay(periodEnd, timezone).getTime();
    return visibleBlocks.filter((block) => new Date(block.startsAt).getTime() < periodEndAt && new Date(block.endsAt).getTime() > periodStartAt);
  }, [visibleBlocks, timezone, periodStart, periodEnd]);
  const byDay = useMemo(() => {
    const map = new Map<string, ScheduleBlock[]>();
    for (const block of visibleBlocks) {
      const startDay = localDate(block.startsAt, timezone);
      const endDay = localDate(new Date(new Date(block.endsAt).getTime() - 1), timezone);
      let day = startDay;
      while (day <= endDay) {
        map.set(day, [...(map.get(day) ?? []), block].sort((a, b) => a.startsAt.localeCompare(b.startsAt)));
        day = addDays(day, 1);
      }
    }
    return map;
  }, [visibleBlocks, timezone]);

  const dayLayouts = useMemo(() => layoutOverlappingIntervals((byDay.get(anchor) ?? []).map((block) => {
    const startDay = localDate(block.startsAt, timezone);
    const endDay = localDate(new Date(new Date(block.endsAt).getTime() - 1), timezone);
    const start = startDay < anchor ? 0 : minutesOfDay(localTime(block.startsAt, timezone));
    let end = endDay > anchor ? 24 * 60 : minutesOfDay(localTime(block.endsAt, timezone));
    if (end <= start && endDay === anchor) end += 24 * 60;
    return { id: block.id, block, startMinutes: Math.max(0, start), endMinutes: Math.min(24 * 60, end) };
  })), [byDay, anchor, timezone]);

  const weekWorkload = useMemo(() => weekDays.map((day) => {
    const items = (byDay.get(day) ?? []).filter((block) => block.status === "planned");
    const intervals = items.map((block) => {
      const startDay = localDate(block.startsAt, timezone);
      const endDay = localDate(new Date(new Date(block.endsAt).getTime() - 1), timezone);
      const start = startDay < day ? 0 : minutesOfDay(localTime(block.startsAt, timezone));
      let end = endDay > day ? 24 * 60 : minutesOfDay(localTime(block.endsAt, timezone));
      if (end <= start && endDay === day) end += 24 * 60;
      return { id: block.id, startMinutes: start, endMinutes: Math.min(24 * 60, end) };
    });
    return { day, count: items.length, minutes: unionDurationMinutes(intervals) };
  }), [weekDays, byDay, timezone]);
  const weeklyPlannedMinutes = weekWorkload.reduce((total, day) => total + day.minutes, 0);
  const maxDailyMinutes = Math.max(60, ...weekWorkload.map((day) => day.minutes));
  const selectedDayMinutes = useMemo(() => {
    const intervals = (byDay.get(anchor) ?? []).filter((block) => block.status === "planned").map((block) => {
      const startDay = localDate(block.startsAt, timezone);
      const endDay = localDate(new Date(new Date(block.endsAt).getTime() - 1), timezone);
      const start = startDay < anchor ? 0 : minutesOfDay(localTime(block.startsAt, timezone));
      const end = endDay > anchor ? 24 * 60 : minutesOfDay(localTime(block.endsAt, timezone));
      return { id: block.id, startMinutes: start, endMinutes: Math.max(start, end) };
    });
    return unionDurationMinutes(intervals);
  }, [byDay, anchor, timezone]);
  const dailyCapacity = prefs.data?.maxDailyWorkMinutes ?? 360;
  const unscheduledTasks = (workItems.data?.items ?? []).filter((item) => item.status !== "done" && item.status !== "cancelled" && (item.scheduledState === "unscheduled" || (item.scheduledState == null && !item.upcomingBlocks?.length)));
  const selectedDayTasks = (workItems.data?.items ?? []).filter((item) =>
    item.status !== "done" && item.status !== "cancelled" && (
      (item.dueAt ? localDate(item.dueAt, timezone) === anchor : false)
      || (item.startAt ? localDate(item.startAt, timezone) === anchor : false)
      || (item.upcomingBlocks ?? []).some((block) => localDate(block.startsAt, timezone) === anchor)
    ),
  ).slice(0, 5);
  const selectedDayBlocks = byDay.get(anchor) ?? [];
  const upcomingDayBlocks = selectedDayBlocks
    .filter((block) => anchor !== today || new Date(block.endsAt).getTime() > (clockNow?.getTime() ?? Date.now()))
    .slice(0, 5);
  const filteredDayLayouts = calendarFilter === "all"
    ? dayLayouts
    : dayLayouts.filter((item) => item.block.status === calendarFilter);
  const dayProgress = Math.min(100, Math.round((selectedDayMinutes / Math.max(1, dailyCapacity)) * 100));

  const setStatus = (block: ScheduleBlock, status: ScheduleBlock["status"], message: string) =>
    update.mutate({ id: block.id, status }, { onSuccess: () => toast.success(message), onError: (error) => toast.error(error) });

  const moveBlock = (blockId: string, day: string, time: string) => {
    const block = visibleBlocks.find((item) => item.id === blockId);
    if (!block || block.status !== "planned") return;
    const durationMs = Math.max(15 * 60_000, new Date(block.endsAt).getTime() - new Date(block.startsAt).getTime());
    const startsAt = zonedToUtc(day, time, timezone);
    const endsAt = new Date(startsAt.getTime() + durationMs);
    if (startsAt.toISOString() === block.startsAt) return;
    update.mutate(
      { id: block.id, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() },
      {
        onSuccess: () => toast.success(t("زمان بازه با موفقیت جابه‌جا شد", "Schedule block rescheduled")),
        onError: (error) => toast.error(error),
      },
    );
  };

  const actionItems = (block: ScheduleBlock) => [
    { label: t("علامت‌گذاری به‌عنوان انجام‌شده", "Mark completed"), onSelect: () => setStatus(block, "completed", t("بازه انجام شد", "Block completed")), hidden: block.status === "completed" },
    { label: t("بازگشایی", "Reopen"), onSelect: () => setStatus(block, "planned", t("بازه دوباره باز شد", "Block reopened")), hidden: block.status === "planned" },
    { label: t("ویرایش زمان", "Edit time"), onSelect: () => setBlockDialog({ open: true, block, date: localDate(block.startsAt, timezone) }) },
    { label: t("حذف", "Delete"), danger: true, onSelect: () => setDeleting(block) },
  ];

  function movePeriod(delta: -1 | 1) {
    setAnchor((current) => {
      if (mode === "day") return addDays(current, delta);
      if (mode === "week" || mode === "timeline") return addDays(current, delta * (mode === "week" ? 7 : 7));
      return addMonths(current, delta);
    });
  }

  const rangeLabel = mode === "day"
    ? dateLabel(anchor, { weekday: "long", month: "long", day: "numeric", year: "numeric" })
    : mode === "week"
      ? `${dateLabel(weekDays[0]!, { month: "short", day: "numeric" })} – ${dateLabel(weekDays[6]!, { month: "short", day: "numeric", year: "numeric" })}`
      : mode === "timeline"
        ? `${dateLabel(anchor, { month: "short", day: "numeric" })} – ${dateLabel(addDays(anchor, 6), { month: "short", day: "numeric", year: "numeric" })}`
        : dateLabel(monthStart, { month: "long", year: "numeric" });

  const nowMinutes = clockNow ? minutesOfDay(localTime(clockNow, timezone)) : 0;
  const showDayNow = anchor === today && clockNow !== null;

  return (
    <div className="calendar-page calendar-v18-page mx-auto max-w-[1580px] space-y-5">
      <header className="calendar-product-header calendar-v20-header">
        <div className="calendar-heading-copy">
          <h1>{t("تقویم", "Calendar")}</h1>
          <p>{t("روز، هفته و ماهت را با NEXORA برنامه‌ریزی کن.", "Plan your day, week and month with NEXORA.")}</p>
        </div>
        <div className="calendar-v20-header-tools">
          <div className="calendar-v20-view-switch" role="group" aria-label={t("نمای تقویم", "Calendar view")}>
            <button type="button" aria-pressed={mode === "day"} onClick={() => setMode("day")}><CalendarDays size={15} />{t("روز", "Day")}</button>
            <button type="button" aria-pressed={mode === "week"} onClick={() => setMode("week")}><Layers3 size={15} />{t("هفته", "Week")}</button>
            <button type="button" aria-pressed={mode === "month"} onClick={() => setMode("month")}><CalendarDays size={15} />{t("ماه", "Month")}</button>
            <button type="button" className="calendar-v20-timeline-toggle" aria-pressed={mode === "timeline"} onClick={() => setMode("timeline")} title={t("خط زمانی", "Timeline")}><Clock3 size={14} /><span>{t("خط زمانی", "Timeline")}</span></button>
          </div>
          <div className="calendar-v20-date-control" aria-label={t("تغییر تاریخ", "Change date")}>
            <button type="button" className="calendar-v20-today-button" onClick={() => setAnchor(today)}>{t("امروز", "Today")}</button>
            <button type="button" aria-label={t("بازه قبلی", `Previous ${mode}`)} onClick={() => movePeriod(-1)}><ChevronLeft size={17} /></button>
            <button type="button" aria-label={t("بازه بعدی", `Next ${mode}`)} onClick={() => movePeriod(1)}><ChevronRight size={17} /></button>
            <span aria-live="polite">{rangeLabel}</span>
          </div>
          <Button className="calendar-v20-add-button" onClick={() => setBlockDialog({ open: true, block: null, date: anchor })}><Plus size={15} />{t("افزودن رویداد", "Add Event")}</Button>
        </div>
      </header>

      {blocks.isPending ? <LoadingBlock label={t("در حال بارگذاری تقویم…", "Loading your calendar…")} /> : blocks.isError ? (
        <ErrorState error={blocks.error} onRetry={() => void blocks.refetch()} />
      ) : mode === "day" ? (
        <div className="calendar-v19-day-layout">
          <aside className="calendar-v19-left-rail">
            <section className="calendar-v19-mini-month">
              <div className="calendar-v19-mini-month-heading">
                <strong>{dateLabel(monthStart, { month: "long", year: "numeric" })}</strong>
                <div>
                  <button type="button" aria-label={t("ماه قبل", "Previous month")} onClick={() => setAnchor((current) => addMonths(current, -1))}><ChevronLeft size={14} /></button>
                  <button type="button" aria-label={t("ماه بعد", "Next month")} onClick={() => setAnchor((current) => addMonths(current, 1))}><ChevronRight size={14} /></button>
                </div>
              </div>
              <div className="calendar-v19-mini-weekdays">
                {Array.from({ length: 7 }, (_, index) => <span key={index}>{dateLabel(addDays(startOfWeek("2026-01-04", weekStartsOn), index), { weekday: "narrow" })}</span>)}
              </div>
              <div className="calendar-v19-mini-days">
                {monthGridDays.map((day) => (
                  <button
                    key={day}
                    type="button"
                    onClick={() => setAnchor(day)}
                    aria-pressed={day === anchor}
                    className={`${day === anchor ? "is-selected" : ""} ${day === today ? "is-today" : ""} ${day.slice(0, 7) !== monthStart.slice(0, 7) ? "is-outside" : ""}`}
                  >{dateLabel(day, { day: "numeric" })}</button>
                ))}
              </div>
            </section>

            <section className="calendar-v19-quick-filters">
              <div className="calendar-v19-rail-heading"><h3>{t("فیلترهای سریع", "Quick Filters")}</h3></div>
              {([
                ["all", t("همه رویدادها", "All Events"), selectedDayBlocks.length],
                ["planned", t("برنامه‌ریزی‌شده", "Planned"), selectedDayBlocks.filter((block) => block.status === "planned").length],
                ["completed", t("انجام‌شده", "Completed"), selectedDayBlocks.filter((block) => block.status === "completed").length],
                ["missed", t("نیازمند بازبینی", "Needs review"), selectedDayBlocks.filter((block) => block.status === "missed").length],
              ] as const).map(([value, label, count]) => (
                <button key={value} type="button" className={`calendar-v19-filter-row ${calendarFilter === value ? "is-active" : ""}`} onClick={() => setCalendarFilter(value)}>
                  <span className={`calendar-v19-filter-dot tone-${value}`} />
                  <span>{label}</span><strong>{count}</strong>
                </button>
              ))}
            </section>

            <section className="calendar-v19-focus-tip">
              <span className="calendar-v19-focus-tip-icon"><Sparkles size={17} /></span>
              <strong>{t("متمرکز بمان!", "Stay focused!")}</strong>
              <p>{t(`${selectedDayTasks.length} وظیفه برای این روز در فهرستت داری.`, `You have ${selectedDayTasks.length} tasks to keep in view today.`)}</p>
              <Link href="/my-work">{t("دیدن کارهای من", "View my work")} <ChevronRight size={13} /></Link>
            </section>
          </aside>

          <section className="calendar-v19-day-center">
            <div className="calendar-v19-day-heading calendar-v20-day-heading">
              <div>
                <h2>{dateLabel(anchor, { weekday: "long", month: "long", day: "numeric" })}</h2>
                <p>{anchor === today ? t("روز پرباری پیش رو داری!", "A productive day ahead!") : t("برنامه روز انتخاب‌شده", "Your schedule for the selected day")} <span className="sr-only">{t("برنامه روز", "Daily timeline")}</span></p>
              </div>
              <Button variant="secondary" onClick={() => setAnchor(today)}>{t("امروز", "Today")}</Button>
            </div>

            <div className="calendar-v19-timeline-card">
              <div className="calendar-v19-timeline-scroll" ref={dayTimelineRef}>
                <div className="relative" style={{ height: `${HOURS.length * HOUR_HEIGHT}px` }}>
                  {HOURS.map((hour) => (
                    <div key={hour} className="calendar-day-hour-row" style={{ top: `${(hour - DAY_START_HOUR) * HOUR_HEIGHT}px`, height: `${HOUR_HEIGHT}px` }}>
                      <div className="calendar-day-hour-label">{clockLabel(hour, locale)}</div>
                      <button
                        type="button"
                        aria-label={t(`افزودن بازه در ساعت ${clockLabel(hour, locale)}`, `Add block at ${clockLabel(hour, locale)}`)}
                        onClick={() => setBlockDialog({ open: true, block: null, date: anchor, time: `${String(hour).padStart(2, "0")}:00` })}
                        className="calendar-day-hour-slot group"
                      >
                        <span className="calendar-day-slot-hint"><Plus size={12} />{t("برنامه‌ریزی این ساعت", "Plan this hour")}</span>
                      </button>
                    </div>
                  ))}
                  <div className="calendar-day-events-layer">
                    {filteredDayLayouts.map((item) => {
                      const { block, startMinutes, endMinutes, column, columnCount } = item;
                      const top = (startMinutes - DAY_START_HOUR * 60) / 60 * HOUR_HEIGHT;
                      const height = Math.max(34, (endMinutes - startMinutes) / 60 * HOUR_HEIGHT - 3);
                      const width = 100 / columnCount;
                      return (
                        <div key={block.id} className={cn("calendar-day-event calendar-v19-event pointer-events-auto absolute overflow-visible rounded-xl border", STATUS_STYLE[block.status])} style={{ top: `${top}px`, height: `${height}px`, insetInlineStart: `calc(${column * width}% + 8px)`, insetInlineEnd: "auto", width: `calc(${width}% - 12px)` }}>
                          <button type="button" className="calendar-day-event-main flex h-full w-full items-start gap-1 overflow-hidden px-2 py-1 text-start" onClick={() => setBlockDialog({ open: true, block, date: localDate(block.startsAt, timezone) })}>
                            <span className="min-w-0 flex-1 overflow-hidden">
                              <span className={cn("block truncate text-xs font-semibold", block.status === "completed" && "line-through")}>{block.title}</span>
                              <span className="block truncate text-[10px] text-muted">{displayTime(block.startsAt)} – {displayTime(block.endsAt)}</span>
                              {height >= 72 && block.status === "completed" && <span className="mt-1 block text-[10px] text-ok">{t("انجام‌شده", "Completed")}</span>}
                            </span>
                          </button>
                          <div className="calendar-day-event-menu"><ActionMenu items={actionItems(block)} label={t(`عملیات برای ${block.title}`, `Actions for ${block.title}`)} /></div>
                        </div>
                      );
                    })}
                    {showDayNow && clockNow && <div className="calendar-day-now-line" style={{ top: `${(nowMinutes / 60) * HOUR_HEIGHT}px` }}><span>{displayTime(clockNow.toISOString())}</span></div>}
                  </div>
                </div>
              </div>
              <div className="calendar-v19-legend">
                <span><i className="tone-planned" />{t("برنامه‌ریزی‌شده", "Planned")}</span>
                <span><i className="tone-completed" />{t("انجام‌شده", "Completed")}</span>
                <span><i className="tone-missed" />{t("از دست‌رفته", "Missed")}</span>
              </div>
            </div>
          </section>

          <aside className="calendar-v19-right-rail">
            <section className="calendar-v19-side-card">
              <div className="calendar-v19-side-card-heading"><h3>{t("رویدادهای پیش‌رو", "Upcoming")}</h3><button type="button" onClick={() => setMode("week")}>{t("مشاهده همه", "View all")} <ChevronRight size={13} /></button></div>
              {upcomingDayBlocks.length ? upcomingDayBlocks.slice(0, 4).map((block) => (
                <button key={block.id} type="button" className="calendar-v19-upcoming-row" onClick={() => setBlockDialog({ open: true, block, date: localDate(block.startsAt, timezone) })}>
                  <span className={`calendar-v19-upcoming-dot status-${block.status}`} />
                  <span><strong>{block.title}</strong><small>{displayTime(block.startsAt)} – {displayTime(block.endsAt)}</small></span>
                  <em>{block.status === "completed" ? t("انجام‌شده", "Done") : block.status === "missed" ? t("بازبینی", "Review") : t("برنامه", "Planned")}</em>
                </button>
              )) : <p className="calendar-v19-empty-note">{t("رویداد دیگری برای این روز ثبت نشده است.", "No more events are scheduled for this day.")}</p>}
            </section>

            <section className="calendar-v19-side-card">
              <div className="calendar-v19-side-card-heading"><h3>{t("وظایف این روز", "Tasks Today")}</h3><Link href="/my-work">{t("مشاهده همه", "View all")} <ChevronRight size={13} /></Link></div>
              {workItems.isPending ? <p className="calendar-v19-empty-note">{t("در حال دریافت وظایف…", "Loading tasks…")}</p> : selectedDayTasks.length ? selectedDayTasks.slice(0, 4).map((item) => (
                <Link key={item.id} href="/my-work" className="calendar-v19-task-row">
                  <span className="calendar-v19-task-check" />
                  <span><strong>{item.title}</strong><small>{item.estimatedMinutes ? formatDuration(item.estimatedMinutes, locale) : t("زمان تخمینی ثبت نشده", "No estimate")}</small></span>
                  <em className={`priority-${item.priority}`}>{item.priority}</em>
                </Link>
              )) : <p className="calendar-v19-empty-note">{t("وظیفه‌ای برای این روز پیدا نشد.", "No tasks are linked to this day.")}</p>}
            </section>

            <section className="calendar-v19-day-insight">
              <div><span className="calendar-v19-insight-icon"><Sparkles size={17} /></span><strong>{t("بینش روز", "Day Insight")}</strong></div>
              <p>{t(`${formatDuration(selectedDayMinutes, locale)} از ظرفیت روزانه ${formatDuration(dailyCapacity, locale)} برنامه‌ریزی شده است.`, `${dayProgress}% of your daily capacity is scheduled. Keep some room for unexpected work.`)}</p>
              <div className="calendar-v19-insight-track"><i style={{ width: `${dayProgress}%` }} /></div>
              <small>{t("ظرفیت برنامه‌ریزی‌شده", "Scheduled capacity")} · {dayProgress}%</small>
            </section>
          </aside>
        </div>
      ) : mode === "week" ? (
        <div className="calendar-week-layout">
          <aside className="calendar-month-sidebar">
            <div className="calendar-mini-month">
              <div className="calendar-mini-month-heading"><strong>{dateLabel(monthStart, { month: "long", year: "numeric" })}</strong><div><button type="button" aria-label={t("ماه قبل", "Previous month")} onClick={() => setAnchor((current) => addMonths(current, -1))}><ChevronLeft size={14} /></button><button type="button" aria-label={t("ماه بعد", "Next month")} onClick={() => setAnchor((current) => addMonths(current, 1))}><ChevronRight size={14} /></button></div></div>
              <div className="calendar-mini-weekdays">{Array.from({ length: 7 }, (_, index) => <span key={index}>{dateLabel(addDays(startOfWeek("2026-01-04", weekStartsOn), index), { weekday: "narrow" })}</span>)}</div>
              <div className="calendar-mini-days">{monthGridDays.map((day) => <button key={day} type="button" onClick={() => setAnchor(day)} className={`${day === anchor ? "is-selected" : ""} ${day === today ? "is-today" : ""} ${day.slice(0, 7) !== monthStart.slice(0, 7) ? "is-outside" : ""}`}>{dateLabel(day, { day: "numeric" })}</button>)}</div>
            </div>
            <section className="calendar-week-summary">
              <div className="calendar-week-summary-heading"><div><span>{t("بار کاری هفته", "WEEKLY LOAD")}</span><strong>{formatDuration(weeklyPlannedMinutes, locale)}</strong></div><small>{weekWorkload.reduce((total, day) => total + day.count, 0)} {t("بازه فعال", "active blocks")}</small></div>
              <div className="calendar-week-load-bars">
                {weekWorkload.map((item) => (
                  <button key={item.day} type="button" onClick={() => { setAnchor(item.day); setMode("day"); }} title={`${dateLabel(item.day, { weekday: "long", month: "short", day: "numeric" })} · ${formatDuration(item.minutes, locale)}`}>
                    <span className="calendar-week-load-track"><i style={{ height: `${item.minutes ? Math.max(8, (item.minutes / maxDailyMinutes) * 100) : 3}%` }} /></span>
                    <span className="calendar-week-load-day">{dateLabel(item.day, { weekday: "narrow" })}</span>
                  </button>
                ))}
              </div>
            </section>
            <div className="calendar-mini-legend"><h3>{t("وضعیت بازه‌ها", "Block status")}</h3><span><i className="mini-legend-work" />{t("برنامه‌ریزی‌شده", "Planned")}</span><span><i className="mini-legend-personal" />{t("انجام‌شده", "Completed")}</span><span><i className="mini-legend-focus" />{t("نیازمند بازبینی", "Needs review")}</span><button type="button" onClick={() => setBlockDialog({ open: true, block: null, date: anchor })}><Plus size={13} />{t("افزودن بازه", "Add block")}</button></div>
          </aside>
          <section className="calendar-week-primary">
            <WeekCalendarGrid
              days={weekDays}
              byDay={byDay}
              today={today}
              timezone={timezone}
              locale={locale}
              t={t}
              dateLabel={dateLabel}
              displayTime={displayTime}
              onOpenDay={(day) => { setAnchor(day); setMode("day"); }}
              onEditBlock={(block, day) => setBlockDialog({ open: true, block, date: day })}
              onAddBlock={(day, time) => setBlockDialog({ open: true, block: null, date: day, time })}
              onMoveBlock={moveBlock}
              getActionItems={actionItems}
            />
          </section>
          <aside className="calendar-v18-ai-panel">
            <div className="calendar-v18-panel-tabs"><span className="is-active">{t("برنامه", "Plan")}</span><button type="button" onClick={() => setAutoOpen(true)}><Sparkles size={14} />AI Planner</button></div>
            <section className="calendar-v18-optimize-card"><span className="calendar-v18-spark"><Sparkles size={16} /></span><div><strong>{t("روزت را بهینه کن", "Optimize your day")}</strong><p>{t("وظایف را زمان‌بندی کن و زمان تمرکزت را متعادل نگه دار.", "Schedule tasks and balance your workload with a smarter plan.")}</p></div><button type="button" aria-label={t("بهینه‌سازی برنامه", "Optimize schedule")} onClick={() => setAutoOpen(true)}><ChevronRight size={16} /></button></section>
            <section className="calendar-v18-unscheduled"><div className="calendar-v18-section-heading"><h3>{t("وظایف زمان‌بندی‌نشده", "Unscheduled Tasks")}</h3><span>{workItems.isPending ? "—" : unscheduledTasks.length}</span></div>
              {workItems.isPending ? <p className="calendar-v18-muted">{t("در حال دریافت وظایف…", "Loading tasks…")}</p> : unscheduledTasks.length ? unscheduledTasks.slice(0, 5).map((item) => <Link key={item.id} href="/my-work" className="calendar-v18-unscheduled-row"><span>{item.title}</span><i className={`priority-${item.priority}`}>{item.priority}</i></Link>) : <p className="calendar-v18-muted">{t("همه وظایف باز در تقویم برنامه دارند.", "All open tasks have a schedule.")}</p>}
            </section>
            <section className="calendar-v18-suggestions"><div className="calendar-v18-section-heading"><h3>{t("پیشنهادهای زمان‌بندی", "Scheduling Suggestions")}</h3><Sparkles size={15} /></div>
              <button type="button" className="calendar-v18-suggestion" onClick={() => setBlockDialog({ open: true, block: null, date: anchor, time: "10:00", defaultTitle: "Focus time" })}><span className="calendar-v18-suggestion-icon"><CalendarDays size={16} /></span><span><strong>{t("افزودن زمان تمرکز", "Add Focus Time")}</strong><small>{t("یک بازه جدید در روز انتخاب‌شده", "Create a focus block on the selected day")}</small></span><Plus size={15} /></button>
              {unscheduledTasks.length > 0 && <button type="button" className="calendar-v18-suggestion" onClick={() => setAutoOpen(true)}><span className="calendar-v18-suggestion-icon is-blue"><Layers3 size={16} /></span><span><strong>{t(`زمان‌بندی ${Math.min(unscheduledTasks.length, 2)} وظیفه`, `Schedule ${Math.min(unscheduledTasks.length, 2)} tasks`)}</strong><small>{t("با توجه به ظرفیت آزاد تقویم", "Fit tasks into available calendar space")}</small></span><Plus size={15} /></button>}
            </section>
            <section className="calendar-v18-focus"><div className="calendar-v18-focus-heading"><strong>{t("زمان تمرکز", "Focus Time")}</strong><span>{formatDuration(selectedDayMinutes, locale)} / {formatDuration(dailyCapacity, locale)}</span></div><div className="calendar-v18-focus-track"><i style={{ width: `${Math.min(100, Math.round(selectedDayMinutes / Math.max(1, dailyCapacity) * 100))}%` }} /></div></section>
          </aside>
        </div>
      ) : mode === "timeline" ? (
        <Card className="calendar-v18-timeline-view overflow-hidden">
          <div className="calendar-v18-timeline-heading"><div><h2>{t("خط زمانی برنامه", "Schedule timeline")}</h2><p>{t("هفت روز آینده را به‌ترتیب زمانی مرور کن.", "Review the next seven days in chronological order.")}</p></div><Badge tone="neutral">{periodBlocks.length} {t("بازه", "blocks")}</Badge></div>
          <div className="calendar-v18-timeline-list">
            {Array.from({ length: 7 }, (_, index) => addDays(anchor, index)).map((day) => {
              const dayItems = byDay.get(day) ?? [];
              return <section className="calendar-v18-timeline-day" key={day}>
                <header><span>{dateLabel(day, { weekday: "short" })}</span><strong>{dateLabel(day, { month: "short", day: "numeric" })}</strong><small>{dayItems.length} {t("بازه", "blocks")}</small></header>
                <div className="calendar-v18-timeline-events">{dayItems.length ? dayItems.map((block) => <button type="button" key={block.id} className={`calendar-v18-timeline-event status-${block.status}`} onClick={() => setBlockDialog({ open: true, block, date: day })}><time>{displayTime(block.startsAt)}</time><span><strong>{block.title}</strong><small>{displayTime(block.endsAt)} · {block.status.replaceAll("_", " ")}</small></span><i /></button>) : <p>{t("برنامه‌ای ثبت نشده است.", "Nothing scheduled.")}</p>}</div>
              </section>;
            })}
          </div>
        </Card>
      ) : (
        <Card className="calendar-month-board" aria-label={t("تقویم ماهانه", "Monthly calendar")}>
          <div className="calendar-month-summary">
            <div className="calendar-month-summary-title">
              <span className="calendar-month-summary-icon"><CalendarDays size={19} /></span>
              <div>
                <h2>{rangeLabel}</h2>
                <p>{t("یک نمای روشن و قابل مرور از برنامهٔ ماهت.", "A clear overview of your month at a glance.")}</p>
              </div>
            </div>
            <div className="calendar-month-summary-stats">
              <span><i className="is-planned" /><strong>{periodBlocks.filter((block) => block.status === "planned").length}</strong><small>{t("برنامه‌ریزی‌شده", "Planned")}</small></span>
              <span><i className="is-completed" /><strong>{periodBlocks.filter((block) => block.status === "completed").length}</strong><small>{t("انجام‌شده", "Completed")}</small></span>
              <span><i className="is-missed" /><strong>{periodBlocks.filter((block) => block.status === "missed").length}</strong><small>{t("ازدست‌رفته", "Missed")}</small></span>
            </div>
          </div>
          <div className="calendar-month-weekdays" aria-hidden="true">
            {Array.from({ length: 7 }, (_, index) => addDays(monthGridStart, index)).map((day) => (
              <span key={day}>{dateLabel(day, { weekday: "short" })}</span>
            ))}
          </div>
          <div className="calendar-month-grid">
            {monthGridDays.map((day) => {
              const items = byDay.get(day) ?? [];
              const inMonth = day.slice(0, 7) === monthStart.slice(0, 7);
              const isToday = day === today;
              const isSelected = day === anchor;
              return (
                <section key={day} className={cn("calendar-month-cell", !inMonth && "is-outside", isToday && "is-today", isSelected && "is-selected")} aria-label={dateLabel(day, { weekday: "long", month: "long", day: "numeric" })}>
                  <header className="calendar-month-cell-heading">
                    <button type="button" aria-label={t(`نمای روز ${dateLabel(day, { day: "numeric", month: "long" })}`, `Open ${day}`)} onClick={() => { setAnchor(day); setMode("day"); }} className="calendar-month-day-button">
                      <strong>{dateLabel(day, { day: "numeric" })}</strong><span>{dateLabel(day, { weekday: "short" })}</span>
                    </button>
                    {items.length > 0 && <span className="calendar-month-day-count">{items.length}</span>}
                    <button type="button" aria-label={t(`افزودن بازه در ${dateLabel(day, { day: "numeric", month: "long" })}`, `Add block on ${day}`)} onClick={() => setBlockDialog({ open: true, block: null, date: day })} className="calendar-month-add"><Plus size={14} /></button>
                  </header>
                  <div className="calendar-month-events">
                    {items.slice(0, 3).map((block) => (
                      <div key={block.id} className={`calendar-month-event-row is-${block.status}`}>
                        <button type="button" className="calendar-month-event" onClick={() => setBlockDialog({ open: true, block, date: day })} title={`${block.title} · ${displayTime(block.startsAt)}`}>
                          <span className="calendar-month-event-dot" />
                          <time>{displayTime(block.startsAt)}</time>
                          <strong>{block.title}</strong>
                        </button>
                        <ActionMenu items={actionItems(block)} label={t(`عملیات برای ${block.title}`, `Actions for ${block.title}`)} />
                      </div>
                    ))}
                    {items.length > 3 && <button type="button" className="calendar-month-more" onClick={() => { setAnchor(day); setMode("day"); }}>+{items.length - 3} {t("رویداد دیگر", "more")}</button>}
                    {items.length === 0 && <button type="button" className="calendar-month-empty" onClick={() => setBlockDialog({ open: true, block: null, date: day })}>{t("+ برنامه‌ریزی", "+ Add a block")}</button>}
                  </div>
                </section>
              );
            })}
          </div>
          <footer className="calendar-month-footer">
            <span className="calendar-month-total"><strong>{periodBlocks.length}</strong> {t("بازه در این ماه", "blocks this month")}</span>
            <span className="calendar-month-legend"><i className="is-planned" />{t("برنامه‌ریزی‌شده", "Planned")}</span>
            <span className="calendar-month-legend"><i className="is-completed" />{t("انجام‌شده", "Completed")}</span>
            <span className="calendar-month-legend"><i className="is-missed" />{t("از دست‌رفته", "Missed")}</span>
          </footer>
        </Card>
      )}

      <BlockFormDialog
        open={blockDialog.open}
        block={blockDialog.block}
        {...(blockDialog.date ? { defaultDate: blockDialog.date } : {})}
        {...(blockDialog.time ? { defaultTime: blockDialog.time } : {})}
        {...("defaultTitle" in blockDialog && blockDialog.defaultTitle ? { defaultTitle: blockDialog.defaultTitle } : {})}
        onClose={() => setBlockDialog({ open: false, block: null })}
      />
      <AutoScheduleDialog open={autoOpen} onClose={() => setAutoOpen(false)} />
      <ConfirmDialog
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        title={t("این بازه حذف شود؟", "Remove this block?")}
        message={t(`«${deleting?.title ?? ""}» از تقویم حذف می‌شود؛ خود وظیفه باقی می‌ماند.`, `"${deleting?.title ?? ""}" will be removed from your calendar. The task itself is kept.`)}
        confirmLabel={t("حذف", "Remove")}
        pending={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting.id, {
          onSuccess: () => { setDeleting(null); toast.success(t("بازه حذف شد", "Block removed")); },
          onError: (error) => toast.error(error),
        })}
      />
    </div>
  );
}
