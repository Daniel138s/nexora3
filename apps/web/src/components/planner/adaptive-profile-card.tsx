"use client";

import { BrainCircuit, Clock3, Compass, Sparkles } from "lucide-react";
import { useAdaptiveProfile } from "@/features/schedule/queries";
import { Badge, Card, IconTile, ProgressBar } from "@/components/ui/primitives";
import { ErrorState } from "@/components/ui/feedback";
import { useLanguage } from "@/components/i18n/language-provider";

const confidenceTone = { low: "neutral", learning: "brand", high: "ok" } as const;

export function AdaptiveProfileCard() {
  const { t } = useLanguage();
  const query = useAdaptiveProfile();
  if (query.isPending) return <Card className="p-5"><div className="h-5 w-40 animate-pulse rounded bg-canvas" /><div className="mt-3 h-20 animate-pulse rounded-xl bg-canvas" /></Card>;
  if (query.isError || !query.data) return <Card className="p-4"><ErrorState error={query.error} onRetry={() => void query.refetch()} /></Card>;
  const profile = query.data;
  const confidenceLabel = profile.confidence === "low" ? t("در حال یادگیری", "Learning") : profile.confidence === "learning" ? t("در حال شخصی‌سازی", "Personalizing") : t("تنظیم‌شده با داده‌های کافی", "Well calibrated");
  const bestWindow = profile.focusWindows.find((window) => window.id === profile.bestFocusWindow);

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-4">
        <div className="flex items-center gap-3">
          <IconTile className="bg-brand-50 text-brand-700"><BrainCircuit size={18} /></IconTile>
          <div><h2 className="text-sm font-semibold">{t("الگوی شخصی تو", "Your adaptive profile")}</h2><p className="mt-0.5 text-xs text-muted">{t("NEXORA از نشست‌های تمرکز تکمیل‌شده و زمان ثبت‌شدهٔ تو یاد می‌گیرد.", "NEXORA learns from your completed focus sessions and tracked focus time.")}</p></div>
        </div>
        <Badge tone={confidenceTone[profile.confidence]}>{confidenceLabel}</Badge>
      </div>
      <div className="grid gap-4 p-5 lg:grid-cols-[1fr_1.4fr]">
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-xl bg-canvas p-3"><p className="text-2xl font-bold tabular-nums">{profile.ratedFocusSessions}</p><p className="text-[11px] text-muted">{t("نشست‌های تمرکز امتیازدهی‌شده", "Rated focus sessions")}</p></div>
            <div className="rounded-xl bg-canvas p-3"><p className="text-2xl font-bold tabular-nums">{profile.completedTasksWithTimeData}</p><p className="text-[11px] text-muted">{t("وظایف تکمیل‌شده با زمان ثبت‌شده", "Tracked completed tasks")}</p></div>
          </div>
          {bestWindow ? (
            <div className="rounded-xl border border-ok/20 bg-ok-soft/40 p-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-ok"><Compass size={14} /> {t("بهترین بازهٔ تمرکز", "Strongest focus window")}</div>
              <p className="mt-1 text-lg font-semibold text-ink">{t(bestWindow.id === "morning" ? "صبح" : bestWindow.id === "midday" ? "اواخر صبح" : bestWindow.id === "afternoon" ? "بعدازظهر" : "عصر", bestWindow.label)}</p>
              <p className="text-xs text-muted">{String(bestWindow.startHour).padStart(2, "0")}:00–{String(bestWindow.endHour).padStart(2, "0")}:00 · {bestWindow.sampleCount} {t("نشست امتیازدهی‌شده", "rated sessions")}</p>
            </div>
          ) : (
            <div className="rounded-xl border border-line bg-canvas p-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-ink"><Sparkles size={14} /> {t("شخصی‌سازی در حال شروع است", "Personalization is starting")}</div>
              <p className="mt-1 text-xs leading-5 text-muted">{t("به نشست‌های تکمیل‌شده در بخش تمرکز و یادآورها امتیاز بده. NEXORA برای شناسایی ساعت‌های مناسب تو به بازخوردهای تکرارشونده نیاز دارد.", "Rate completed focus sessions in Focus & reminders. NEXORA needs repeated feedback before it can reliably identify your strongest hours.")}</p>
            </div>
          )}
        </div>
        <div className="space-y-3">
          <div className="flex items-center justify-between"><p className="text-xs font-semibold text-ink">{t("کیفیت تمرکز در ساعت‌های مختلف روز", "Focus quality by time of day")}</p><span className="text-[10px] text-muted">{t("{days} روز گذشته", "Last {days} days").replace("{days}", String(profile.observationDays))}</span></div>
          <div className="grid grid-cols-2 gap-2">
            {profile.focusWindows.map((window) => (
              <div key={window.id} className="rounded-xl border border-line p-3">
                <div className="flex items-center justify-between gap-2"><p className="text-xs font-semibold">{t(window.id === "morning" ? "صبح" : window.id === "midday" ? "اواخر صبح" : window.id === "afternoon" ? "بعدازظهر" : "عصر", window.label)}</p><span className="text-[10px] tabular-nums text-muted">{window.score === null ? "—" : `${window.score}/100`}</span></div>
                <p className="mt-0.5 text-[10px] text-muted">{String(window.startHour).padStart(2, "0")}:00–{String(window.endHour).padStart(2, "0")}:00 · {window.sampleCount} {t("نمونه", "samples")}</p>
                <div className="mt-2"><ProgressBar value={window.score ?? 0} /></div>
              </div>
            ))}
          </div>
          {profile.durationCalibrations.length > 0 && (
            <div className="rounded-xl border border-line p-3">
              <p className="flex items-center gap-2 text-xs font-semibold"><Clock3 size={13} /> {t("تنظیم تخمین زمان تمرکز", "Focus-time estimate calibration")}</p>
              <div className="mt-2 space-y-2">
                {profile.durationCalibrations.map((item) => (
                  <div key={`${item.energyRequirement}:${item.focusRequirement}`} className="flex items-center justify-between gap-3 text-xs">
                    <span className="text-muted">{t(item.energyRequirement === "high" ? "انرژی زیاد" : item.energyRequirement === "low" ? "انرژی کم" : "انرژی متوسط", `${item.energyRequirement} energy`)} · {t(item.focusRequirement === "high" ? "تمرکز زیاد" : item.focusRequirement === "low" ? "تمرکز کم" : "تمرکز متوسط", `${item.focusRequirement} focus`)}</span>
                    <span className="font-semibold tabular-nums">{Math.round(item.correctionFactor * 100)}% <span className="font-normal text-muted">· {item.sampleTasks} {t("وظیفه", "tasks")}</span></span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
      {profile.recommendations.length > 0 && <div className="border-t border-line bg-canvas px-5 py-3"><ul className="space-y-1 text-xs leading-5 text-muted">{profile.recommendations.slice(0, 3).map((tip) => {
        const localized = tip.startsWith("Rate completed focus sessions")
          ? t("به نشست‌های تمرکز تکمیل‌شده امتیاز بده تا NEXORA ساعت‌های مناسب تو را بهتر بشناسد.", tip)
          : tip.startsWith("Complete and track at least three tasks")
            ? t("حداقل سه وظیفه را در یک دستهٔ انرژی و تمرکز مشابه تکمیل و زمانشان را ثبت کن تا تخمین‌ها دقیق‌تر شوند.", tip)
            : tip;
        return <li key={tip}>• {localized}</li>;
      })}</ul></div>}
    </Card>
  );
}
