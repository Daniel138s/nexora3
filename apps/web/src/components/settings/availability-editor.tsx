"use client";

import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { useLanguage } from "@/components/i18n/language-provider";
import { BareInput, Switch } from "@/components/ui/form";
import { Button } from "@/components/ui/primitives";
import type { AvailabilityWindow } from "@/lib/api/types";

const DAYS: { weekday: number; label: string }[] = [
  { weekday: 1, label: "Monday" },
  { weekday: 2, label: "Tuesday" },
  { weekday: 3, label: "Wednesday" },
  { weekday: 4, label: "Thursday" },
  { weekday: 5, label: "Friday" },
  { weekday: 6, label: "Saturday" },
  { weekday: 0, label: "Sunday" },
];

/** Weekly free-time editor. Each day can have several windows; the planner only schedules inside them. */
export function AvailabilityEditor({ value, onSave, saving }: { value: AvailabilityWindow[]; onSave: (windows: AvailabilityWindow[]) => void; saving: boolean }) {
  const { t } = useLanguage();
  const [windows, setWindows] = useState<AvailabilityWindow[]>(value);
  const [error, setError] = useState<string | null>(null);

  const update = (next: AvailabilityWindow[]) => {
    setWindows(next);
    setError(null);
  };

  const toggleDay = (weekday: number, enabled: boolean) =>
    update(enabled ? [...windows, { weekday, start: "09:00", end: "17:00" }] : windows.filter((w) => w.weekday !== weekday));

  function save() {
    for (const w of windows) {
      if (w.start >= w.end) {
        setError(t("ساعت پایان هر بازه باید بعد از ساعت شروع باشد.", "Every window must end after it starts."));
        return;
      }
    }
    for (const { weekday, label } of DAYS) {
      const day = windows.filter((w) => w.weekday === weekday).sort((a, b) => a.start.localeCompare(b.start));
      for (let i = 1; i < day.length; i++) {
        if (day[i]!.start < day[i - 1]!.end) {
          setError(t(`بازه‌های روز ${["یکشنبه", "دوشنبه", "سه‌شنبه", "چهارشنبه", "پنجشنبه", "جمعه", "شنبه"][weekday]} با هم هم‌پوشانی دارند.`, `${label} has overlapping windows.`));
          return;
        }
      }
    }
    onSave([...windows].sort((a, b) => a.weekday - b.weekday || a.start.localeCompare(b.start)));
  }

  return (
    <div className="space-y-3">
      <ul className="divide-y divide-line rounded-xl border border-line">
        {DAYS.map(({ weekday, label }) => {
          const dayWindows = windows.map((w, index) => ({ w, index })).filter(({ w }) => w.weekday === weekday);
          const dayLabel = t(["یکشنبه", "دوشنبه", "سه‌شنبه", "چهارشنبه", "پنجشنبه", "جمعه", "شنبه"][weekday]!, label);
          return (
            <li key={weekday} className="flex flex-wrap items-start gap-x-6 gap-y-2 px-4 py-3">
              <div className="w-36 pt-1.5"><Switch checked={dayWindows.length > 0} onChange={(on) => toggleDay(weekday, on)} label={dayLabel} /></div>
              <div className="min-w-0 flex-1 space-y-2">
                {dayWindows.length === 0 && <p className="pt-1.5 text-sm text-faint">{t("زمانی در دسترس نیست", "Not available")}</p>}
                {dayWindows.map(({ w, index }) => (
                  <div key={index} className="flex items-center gap-2">
                    <BareInput aria-label={t(`شروع ${dayLabel}`, `${label} start`)} type="time" value={w.start} onChange={(e) => update(windows.map((x, i) => (i === index ? { ...x, start: e.target.value } : x)))} className="w-32" />
                    <span className="text-muted">{t("تا", "to")}</span>
                    <BareInput aria-label={t(`پایان ${dayLabel}`, `${label} end`)} type="time" value={w.end} onChange={(e) => update(windows.map((x, i) => (i === index ? { ...x, end: e.target.value } : x)))} className="w-32" />
                    <button type="button" aria-label={t(`حذف بازهٔ ${dayLabel}`, `Remove ${label} window`)} onClick={() => update(windows.filter((_, i) => i !== index))} className="rounded-lg p-1.5 text-muted hover:bg-bad-soft hover:text-bad"><Trash2 size={15} /></button>
                  </div>
                ))}
                {dayWindows.length > 0 && (
                  <Button type="button" variant="ghost" className="px-2 py-1 text-xs" onClick={() => update([...windows, { weekday, start: "18:00", end: "20:00" }])}><Plus size={13} />{t("افزودن بازه", "Add window")}</Button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {error && <p role="alert" className="text-sm text-bad">{error}</p>}
      <div className="flex justify-end"><Button onClick={save} disabled={saving}>{saving ? t("در حال ذخیره…", "Saving...") : t("ذخیرهٔ زمان‌های دسترسی", "Save availability")}</Button></div>
    </div>
  );
}
