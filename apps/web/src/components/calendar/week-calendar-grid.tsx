"use client";

import { useEffect, useMemo, useState, type DragEvent } from "react";
import { GripVertical, Plus } from "lucide-react";
import { ActionMenu, type MenuItem } from "@/components/ui/menu";
import { cn } from "@/lib/cn";
import { localDate, localTime } from "@/lib/tz";
import type { ScheduleBlock } from "@/lib/api/types";
import { layoutOverlappingIntervals, minutesToClock, snapMinutesToInterval } from "@/components/calendar/calendar-layout";

const START_HOUR = 0;
const END_HOUR = 24;
const HOUR_HEIGHT = 48;
const HOURS = Array.from({ length: END_HOUR - START_HOUR }, (_, index) => START_HOUR + index);

function minutesOfDay(clock: string) {
  const [hour = 0, minute = 0] = clock.split(":").map(Number);
  return hour * 60 + minute;
}

function clockLabel(hour: number, locale: "fa" | "en") {
  if (locale === "fa") {
    return new Intl.DateTimeFormat("fa-IR", { timeZone: "UTC", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .format(new Date(Date.UTC(2020, 0, 1, hour, 0)));
  }
  if (hour === 0 || hour === 24) return "12 AM";
  if (hour === 12) return "12 PM";
  return `${hour % 12}${hour < 12 ? " AM" : " PM"}`;
}

const EVENT_STYLES: Record<ScheduleBlock["status"], string> = {
  planned: "calendar-event-planned",
  completed: "calendar-event-completed",
  missed: "calendar-event-missed",
  cancelled: "calendar-event-cancelled",
};

type Props = {
  days: string[];
  byDay: ReadonlyMap<string, ScheduleBlock[]>;
  today: string;
  timezone: string;
  locale: "fa" | "en";
  t: (fa: string, en: string) => string;
  dateLabel: (date: string, options: Intl.DateTimeFormatOptions) => string;
  displayTime: (date: string) => string;
  onOpenDay: (day: string) => void;
  onEditBlock: (block: ScheduleBlock, day: string) => void;
  onAddBlock: (day: string, time: string) => void;
  onMoveBlock: (blockId: string, day: string, time: string) => void;
  getActionItems: (block: ScheduleBlock) => MenuItem[];
};

export function WeekCalendarGrid({
  days, byDay, today, timezone, locale, t, dateLabel, displayTime,
  onOpenDay, onEditBlock, onAddBlock, onMoveBlock, getActionItems,
}: Props) {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [clockNow, setClockNow] = useState<Date | null>(null);
  useEffect(() => {
    setClockNow(new Date());
    const timer = window.setInterval(() => setClockNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const nowMinutes = clockNow ? minutesOfDay(localTime(clockNow, timezone)) : 0;
  const nowTop = (nowMinutes / 60) * HOUR_HEIGHT;
  const showNow = days.includes(today) && clockNow !== null;

  const dayLayouts = useMemo(() => new Map(days.map((day) => {
    const intervals = (byDay.get(day) ?? [])
      .filter((block) => block.status !== "cancelled")
      .map((block) => {
        const startDay = localDate(block.startsAt, timezone);
        const endDay = localDate(new Date(new Date(block.endsAt).getTime() - 1), timezone);
        const start = startDay < day ? 0 : minutesOfDay(localTime(block.startsAt, timezone));
        let end = endDay > day ? 24 * 60 : minutesOfDay(localTime(block.endsAt, timezone));
        if (end <= start && endDay === day) end += 24 * 60;
        return {
          id: block.id,
          block,
          startMinutes: Math.max(0, start),
          endMinutes: Math.min(24 * 60, end),
        };
      })
      .filter((item) => item.endMinutes > item.startMinutes);
    return [day, layoutOverlappingIntervals(intervals)] as const;
  })), [days, byDay, timezone]);

  function handleDrop(event: DragEvent<HTMLDivElement>, day: string) {
    event.preventDefault();
    event.stopPropagation();
    const blockId = event.dataTransfer.getData("text/plain") || draggingId;
    const rect = event.currentTarget.getBoundingClientRect();
    if (!blockId || rect.height <= 0) {
      setDraggingId(null);
      setDropTarget(null);
      return;
    }
    const offset = Math.max(0, Math.min(rect.height, event.clientY - rect.top));
    const rawMinutes = START_HOUR * 60 + (offset / HOUR_HEIGHT) * 60;
    const snapped = snapMinutesToInterval(rawMinutes, 15, START_HOUR * 60, END_HOUR * 60 - 15);
    onMoveBlock(blockId, day, minutesToClock(snapped));
    setDraggingId(null);
    setDropTarget(null);
  }

  return (
    <div className="calendar-week-shell">
      <div className="calendar-week-scroll" dir={locale === "fa" ? "rtl" : "ltr"}>
        <div className="calendar-week-canvas" style={{ gridTemplateColumns: `64px repeat(7, minmax(144px, 1fr))` }}>
          <div className="calendar-week-corner">
            <span>{t("زمان", "TIME")}</span>
            <span className="calendar-week-zone">{timezone}</span>
          </div>
          {days.map((day) => {
            const isToday = day === today;
            const dayBlocks = (byDay.get(day) ?? []).filter((block) => block.status !== "cancelled");
            return (
              <div key={`head-${day}`} className={cn("calendar-week-dayhead", isToday && "is-today")}>
                <button type="button" onClick={() => onOpenDay(day)} className="calendar-week-daybutton" aria-label={t(`نمای روز ${day}`, `Open ${day}`)}>
                  <span className="calendar-week-weekday">{dateLabel(day, { weekday: "short" })}</span>
                  <span className="calendar-week-daynumber">{dateLabel(day, { day: "numeric" })}</span>
                  {isToday && <span className="calendar-week-today-label">{t("امروز", "TODAY")}</span>}
                </button>
                <span className="calendar-week-daycount">{dayBlocks.length} {t("بازه", "blocks")}</span>
                <button type="button" className="calendar-week-add" onClick={() => onAddBlock(day, "09:00")} aria-label={t(`افزودن بازه در ${day}`, `Add block on ${day}`)}>
                  <Plus size={14} />
                </button>
              </div>
            );
          })}

          <div className="calendar-week-timeaxis" style={{ height: `${HOURS.length * HOUR_HEIGHT}px` }}>
            {HOURS.map((hour) => (
              <div key={hour} className="calendar-week-hourlabel" style={{ top: `${(hour - START_HOUR) * HOUR_HEIGHT}px` }}>
                {clockLabel(hour, locale)}
              </div>
            ))}
          </div>

          {days.map((day) => {
            const dayLayoutsForColumn = dayLayouts.get(day) ?? [];
            return (
              <div
                key={day}
                className={cn("calendar-week-lane", day === today && "is-today", dropTarget === day && "is-drop-target")}
                style={{ height: `${HOURS.length * HOUR_HEIGHT}px` }}
                onDragOver={(event) => {
                  if (!draggingId) return;
                  event.preventDefault();
                  event.dataTransfer.dropEffect = "move";
                  setDropTarget(day);
                }}
                onDragLeave={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropTarget((current) => current === day ? null : current);
                }}
                onDrop={(event) => handleDrop(event, day)}
              >
                {HOURS.map((hour) => (
                  <button
                    key={hour}
                    type="button"
                    className="calendar-week-slot"
                    style={{ top: `${(hour - START_HOUR) * HOUR_HEIGHT}px`, height: `${HOUR_HEIGHT}px` }}
                    onClick={() => onAddBlock(day, `${String(hour).padStart(2, "0")}:00`)}
                    aria-label={t(`افزودن بازه در ${day} ساعت ${clockLabel(hour, locale)}`, `Add a block on ${day} at ${clockLabel(hour, locale)}`)}
                  >
                    <span><Plus size={12} />{t("افزودن", "Add")}</span>
                  </button>
                ))}
                {dayLayoutsForColumn.map((item) => {
                  const { block, startMinutes, endMinutes, column, columnCount } = item;
                  const top = ((startMinutes - START_HOUR * 60) / 60) * HOUR_HEIGHT + 3;
                  const height = Math.max(34, ((endMinutes - startMinutes) / 60) * HOUR_HEIGHT - 6);
                  const width = 100 / columnCount;
                  return (
                    <article
                      key={block.id}
                      className={cn("calendar-event", EVENT_STYLES[block.status], draggingId === block.id && "is-dragging")}
                      style={{
                        top: `${top}px`,
                        height: `${height}px`,
                        insetInlineStart: `calc(${column * width}% + 4px)`,
                        insetInlineEnd: "auto",
                        width: `calc(${width}% - 8px)`,
                      }}
                    >
                      <button type="button" className="calendar-event-main" onClick={() => onEditBlock(block, day)} title={block.title}>
                        {block.status === "planned" && (
                          <span
                            className="calendar-event-grip"
                            draggable
                            title={t("برای جابه‌جایی بکش", "Drag to reschedule")}
                            aria-label={t("دسته جابه‌جایی بازه", "Reschedule handle")}
                            onDragStart={(event) => {
                              event.dataTransfer.effectAllowed = "move";
                              event.dataTransfer.setData("text/plain", block.id);
                              setDraggingId(block.id);
                            }}
                            onDragEnd={() => { setDraggingId(null); setDropTarget(null); }}
                          ><GripVertical size={12} aria-hidden="true" /></span>
                        )}
                        <span className="calendar-event-title">{block.title}</span>
                        <span className="calendar-event-time">{displayTime(block.startsAt)} – {displayTime(block.endsAt)}</span>
                        {height >= 76 && <span className="calendar-event-status">{block.status === "completed" ? t("انجام‌شده", "Completed") : block.status === "missed" ? t("از دست‌رفته", "Missed") : t("برای جابه‌جایی بکش", "Drag to move")}</span>}
                      </button>
                      <div className="calendar-event-menu"><ActionMenu items={getActionItems(block)} label={t(`عملیات ${block.title}`, `Actions for ${block.title}`)} /></div>
                    </article>
                  );
                })}
                {showNow && day === today && <div className="calendar-now-line" style={{ top: `${nowTop}px` }}><span /></div>}
              </div>
            );
          })}
        </div>
      </div>
      <div className="calendar-week-legend">
        <span><i className="legend-planned" />{t("زمان‌بندی‌شده", "Scheduled")}</span>
        <span><i className="legend-completed" />{t("انجام‌شده", "Completed")}</span>
        <span><i className="legend-missed" />{t("از دست‌رفته", "Missed")}</span>
        <span className="calendar-week-hint">{t("برای افزودن روی فضای خالی کلیک کن · برای جابه‌جایی، بازه را بکش", "Click an empty slot to add · drag a planned block to reschedule")}</span>
      </div>
    </div>
  );
}
