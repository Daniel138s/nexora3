"use client";

import { useEffect, useRef, useState } from "react";
import { useLanguage } from "@/components/i18n/language-provider";
import { BrainCircuit, Sparkles } from "lucide-react";
import { Dialog } from "@/components/ui/dialog";
import { LoadingBlock } from "@/components/ui/feedback";
import { Select } from "@/components/ui/form";
import { Button } from "@/components/ui/primitives";
import { useToast } from "@/components/ui/toast";
import { useRecordBehaviorEvent } from "@/features/schedule/queries";
import { useCommitMyWorkPlan, useProposeMyWorkPlan, useRejectMyWorkPlan, type MyWorkPlan } from "@/features/my-work/queries";
import type { AdaptiveScheduleScenarioId, ScheduleProposal } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/auth-context";
import { cn } from "@/lib/cn";
import { formatDateLabel, localDate, localTime } from "@/lib/tz";

function localizePlannerMessage(value: string, t: (fa: string, en: string) => string, locale: "fa" | "en") {
  if (value === "No availability is configured, so nothing can be scheduled.") {
    return t("هیچ بازهٔ دسترسی تعریف نشده است؛ بنابراین چیزی قابل زمان‌بندی نیست.", value);
  }
  if (value === "The due date has already passed.") return t("مهلت انجام این وظیفه گذشته است.", value);
  if (value === "Not enough free time before the due date.") return t("تا پیش از مهلت انجام، زمان آزاد کافی وجود ندارد.", value);
  if (value.startsWith("Blocked by unfinished prerequisite task(s): ")) {
    return t(`به‌دلیل تکمیل‌نشدن پیش‌نیازها مسدود است: ${value.slice("Blocked by unfinished prerequisite task(s): ".length)}`, value);
  }
  if (value.startsWith("The daily work limit (")) {
    const match = value.match(/The daily work limit \((\d+) minutes\) leaves too little capacity for this task\./);
    return match ? t(`محدودیت کار روزانه (${match[1]} دقیقه) ظرفیت کافی برای این وظیفه باقی نمی‌گذارد.`, value) : value;
  }
  if (value.startsWith("This task needs one uninterrupted block")) {
    return t("این وظیفه به یک بازهٔ بدون وقفه نیاز دارد، اما زمان تخمینی آن از بازهٔ تمرکز آزاد طولانی‌تر است. امکان تقسیم وظیفه را فعال کن یا تخمین را کاهش بده.", value);
  }
  if (value.startsWith("Not enough free time in the next ")) {
    const match = value.match(/Not enough free time in the next (\d+) days\./);
    return match ? t(`در ${match[1]} روز آینده زمان آزاد کافی وجود ندارد.`, value) : value;
  }
  const estimate = value.match(/^"(.+)" has no estimate or a non-positive estimate; assumed (\d+) minutes\.$/);
  if (estimate) return t(`برای «${estimate[1]}» زمان تخمینی معتبری ثبت نشده بود؛ ${estimate[2]} دقیقه در نظر گرفته شد.`, value);
  const capacity = value.match(/^(\d{4}-\d{2}-\d{2}) already has (\d+) booked minutes, above the daily planning limit of (\d+) minutes\.$/);
  if (capacity) {
    const date = formatDateLabel(capacity[1]!, { month: "long", day: "numeric" }, locale);
    return t(`${date} از قبل ${capacity[2]} دقیقه زمان رزروشده دارد که از سقف روزانهٔ ${capacity[3]} دقیقه بیشتر است.`, value);
  }
  return value;
}

/**
 * Uses the unified cross-workspace planner to prepare a reviewable draft. The
 * user can choose the scenario and exact blocks before any calendar writes.
 */
export function AutoScheduleDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t, locale } = useLanguage();
  const { user } = useAuth();
  const timezone = user?.timezone ?? "UTC";
  const toast = useToast();
  const numberLabel = (value: number) => new Intl.NumberFormat(locale === "fa" ? "fa-IR" : "en-US").format(value);
  const durationLabel = (minutes: number | null | undefined) => {
    if (!minutes) return locale === "fa" ? "۰ دقیقه" : "0m";
    const hours = Math.floor(minutes / 60);
    const remainder = minutes % 60;
    if (locale === "fa") return [hours ? `${numberLabel(hours)} ساعت` : "", remainder ? `${numberLabel(remainder)} دقیقه` : ""].filter(Boolean).join(" و ") || "۰ دقیقه";
    return hours === 0 ? `${remainder}m` : remainder === 0 ? `${hours}h` : `${hours}h ${remainder}m`;
  };
  const propose = useProposeMyWorkPlan();
  const commit = useCommitMyWorkPlan();
  const reject = useRejectMyWorkPlan();
  const recordBehaviorEvent = useRecordBehaviorEvent();
  const [horizon, setHorizon] = useState(7);
  const [plan, setPlan] = useState<MyWorkPlan | null>(null);
  const options = plan?.proposal ?? null;
  const [selectedScenarioId, setSelectedScenarioId] = useState<AdaptiveScheduleScenarioId | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [committed, setCommitted] = useState(false);
  const isOpenRef = useRef(open);

  const selectedScenario = options?.scenarios.find((scenario) => scenario.id === selectedScenarioId) ?? null;
  const proposal: ScheduleProposal | null = selectedScenario && options
    ? { ...selectedScenario.proposal, adaptive: options.adaptive }
    : null;
  const estimateEvidenceCounts = proposal ? {
    calibrated: proposal.taskDecisions.filter((decision) => decision.estimateEvidence.source === "personal_calibration").length,
    userProvided: proposal.taskDecisions.filter((decision) => decision.estimateEvidence.source === "user_estimate").length,
    defaults: proposal.taskDecisions.filter((decision) => decision.estimateEvidence.source === "system_default").length,
  } : null;

  const run = async (days: number) => {
    if (plan?.status === "draft") await reject.mutateAsync(plan.id).catch(() => undefined);
    setPlan(null);
    setSelectedScenarioId(null);
    setSelected(new Set());
    propose.mutate(
      { horizonDays: days },
      {
        onSuccess: (result) => {
          if (!isOpenRef.current) {
            void reject.mutateAsync(result.id).catch(() => undefined);
            return;
          }
          setPlan(result);
          setSelectedScenarioId(result.proposal.recommendedScenarioId);
          const recommended = result.proposal.scenarios.find((scenario) => scenario.id === result.proposal.recommendedScenarioId);
          setSelected(new Set(recommended?.proposal.blocks.map((_, i) => i) ?? []));
        },
        onError: (e) => toast.error(e),
      },
    );
  };

  useEffect(() => {
    isOpenRef.current = open;
  }, [open]);

  useEffect(() => {
    if (open) {
      setPlan(null);
      setSelectedScenarioId(null);
      setSelected(new Set());
      setCommitted(false);
      void run(horizon);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  function chooseScenario(id: AdaptiveScheduleScenarioId) {
    const nextScenario = options?.scenarios.find((scenario) => scenario.id === id);
    if (!nextScenario) return;
    setSelectedScenarioId(id);
    setSelected(new Set(nextScenario.proposal.blocks.map((_, index) => index)));
  }

  const toggle = (i: number) => {
    const taskId = proposal?.blocks[i]?.taskId;
    if (!taskId || !proposal) return;
    const taskIndexes = proposal.blocks.flatMap((block, index) => block.taskId === taskId ? [index] : []);
    setSelected((current) => {
      const next = new Set(current);
      const allSelected = taskIndexes.every((index) => next.has(index));
      for (const index of taskIndexes) {
        if (allSelected) next.delete(index);
        else next.add(index);
      }
      return next;
    });
  };

  function handleClose() {
    isOpenRef.current = false;
    if (plan?.status === "draft" && !committed) {
      void reject.mutateAsync(plan.id).catch(() => undefined);
    }
    onClose();
  }

  async function save() {
    if (!proposal || !plan) return;
    const blocks = proposal.blocks.filter((_, i) => selected.has(i));
    try {
      if (selected.size !== proposal.blocks.length) {
        await recordBehaviorEvent.mutateAsync({
          eventType: "proposal_edited",
          subjectType: "proposal",
          idempotencyKey: `proposal-edited-${crypto.randomUUID()}`,
          metadata: { editedFields: ["task_selection"] },
        });
      }
      if (!selectedScenario) return;
      await commit.mutateAsync({
        id: plan.id,
        scenarioId: selectedScenario.id,
        blockIndexes: [...selected].sort((a, b) => a - b),
      });
      setCommitted(true);
      toast.success(t(`${blocks.length} بازه به تقویمت اضافه شد.`, `${blocks.length} blocks added to your calendar`));
      onClose();
    } catch (e) {
      toast.error(e);
    }
  }

  // Group by local day for readability.
  const byDay = new Map<string, { index: number; block: ScheduleProposal["blocks"][number] }[]>();
  proposal?.blocks.forEach((block, index) => {
    const day = localDate(block.startsAt, timezone);
    byDay.set(day, [...(byDay.get(day) ?? []), { index, block }]);
  });

  return (
    <Dialog
      open={open}
      onClose={handleClose}
      size="lg"
      title={t("زمان‌بندی خودکار وظایف", "Auto-schedule my tasks")}
      description={t("وظایف شخصی و وظایف تخصیص‌یافته از تیم‌ها با توجه به مهلت، اولویت و پیش‌نیازها در زمان‌های آزاد تو قرار می‌گیرند. تا تأیید نکنی چیزی به تقویم اضافه نمی‌شود.", "Your personal tasks and tasks assigned to you across teams are scheduled around deadlines, priorities and dependencies. Nothing is added to your calendar until you confirm.")}
      footer={
        <>
          <Button variant="secondary" onClick={handleClose}>{t("انصراف", "Cancel")}</Button>
          <Button onClick={() => void save()} disabled={commit.isPending || selected.size === 0}>
            {commit.isPending ? t("در حال ذخیره…", "Saving...") : t(`افزودن ${selected.size} بازه`, `Add ${selected.size} blocks`)}
          </Button>
        </>
      }
    >
      <div className="mb-4 w-48">
        <Select
          label={t("برنامه‌ریزی تا", "Plan ahead")}
          value={horizon}
          onChange={(e) => {
            setHorizon(Number(e.target.value));
            void run(Number(e.target.value));
          }}
        >
          <option value={3}>{t("۳ روز", "3 days")}</option>
          <option value={7}>{t("۱ هفته", "1 week")}</option>
          <option value={14}>{t("۲ هفته", "2 weeks")}</option>
          <option value={30}>{t("۱ ماه", "1 month")}</option>
        </Select>
      </div>

      {propose.isPending || !plan || !options || !proposal || !selectedScenario ? (
        <LoadingBlock label={t("در حال پیدا کردن زمان‌های مناسب…", "Finding the best slots...")} />
      ) : (
        <div className="space-y-4">
          <section aria-label={t("مقایسه سناریوهای زمان‌بندی", "Schedule scenario comparison")}>
            <div className="mb-2 flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-ink">{t("کدام سبک برنامه‌ریزی مناسب‌تر است؟", "Which planning style fits best?")}</h3>
              <span className="text-[10px] text-muted">{t("امتیاز مقایسه‌ای، نه احتمال موفقیت", "Comparative score, not a success probability")}</span>
            </div>
            <div className="grid gap-2 sm:grid-cols-3">
              {options.scenarios.map((scenario) => {
                const active = selectedScenarioId === scenario.id;
                const scenarioTitle = scenario.id === "balanced"
                  ? t("متعادل", "Balanced")
                  : scenario.id === "lighter_load"
                    ? t("فشار کمتر", "Lighter load")
                    : t("تمرکز طولانی‌تر", "Longer focus");
                const scenarioDescription = scenario.id === "balanced"
                  ? t("با سقف کاری و فاصله‌های فعلی تو.", "Keeps your current work limit and buffers.")
                  : scenario.id === "lighter_load"
                    ? t("کار کمتر در روز و زمان تنفس بیشتر.", "Less work per day and more breathing room.")
                    : t("بازه‌های طولانی‌تر برای کار عمیق.", "Longer uninterrupted blocks for deep work.");
                return (
                  <button
                    key={scenario.id}
                    type="button"
                    onClick={() => chooseScenario(scenario.id)}
                    aria-pressed={active}
                    className={cn("rounded-xl border p-3 text-start transition", active ? "border-brand-500 bg-brand-50/70 ring-1 ring-brand-500/20" : "border-line bg-white hover:border-brand-200")}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-xs font-semibold text-ink">{scenarioTitle}</span>
                      {scenario.id === options.recommendedScenarioId && <span className="rounded-full bg-brand-100 px-2 py-0.5 text-[9px] font-semibold text-brand-700">{t("پیشنهاد NEXORA", "NEXORA pick")}</span>}
                    </div>
                    <p className="mt-1 min-h-9 text-[11px] leading-4 text-muted">{scenarioDescription}</p>
                    <div className="mt-2 flex items-end justify-between gap-2">
                      <strong className="text-xl tabular-nums text-ink">{scenario.score}<span className="text-xs font-normal text-muted">/100</span></strong>
                      <span className="text-[10px] text-muted">{numberLabel(scenario.metrics.tasksScheduled)} {t("از", "of")} {numberLabel(scenario.metrics.tasksConsidered)} {t("وظیفه", "tasks")}</span>
                    </div>
                    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-line"><div className="h-full rounded-full bg-brand-500" style={{ width: `${scenario.score}%` }} /></div>
                    <p className="mt-2 text-[10px] text-muted">{numberLabel(scenario.metrics.blocksCreated)} {t("بازه", "blocks")} · {numberLabel(scenario.metrics.utilizationPercent)}٪ {t("ظرفیت", "capacity")}</p>
                  </button>
                );
              })}
            </div>
          </section>
          <p className="rounded-lg border border-line bg-surface-muted px-3 py-2 text-[11px] leading-5 text-muted">
            {options.personalization.usedBehaviorData
              ? options.personalization.explanation
              : t("هنوز بازخورد رفتاری کافی برای تغییر ترجیح سناریو وجود ندارد؛ پیشنهاد فعلی فقط از معیارهای زمان‌بندی استفاده می‌کند.", "There is not enough behavioral feedback to personalize scenario ranking yet; the current recommendation uses planning metrics only.")}
          </p>
          {proposal.warnings.length > 0 && <ul className="space-y-1 rounded-xl bg-warn-soft px-4 py-3 text-sm text-warn">{proposal.warnings.map((w) => <li key={w}>{localizePlannerMessage(w, t, locale)}</li>)}</ul>}
          <div className="rounded-2xl border border-brand-100 bg-brand-50/60 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="flex items-center gap-2 text-sm font-semibold text-ink"><BrainCircuit size={16} className="text-brand-600" />{t("برنامه‌ریزی شخصی‌سازی‌شده", "Personalized planning")}</p>
              <span className="rounded-full bg-white px-2.5 py-1 text-[10px] font-semibold text-brand-700">{proposal.adaptive.profile.confidence === "high" ? t("تخمین‌های دقیق‌تر", "Well calibrated") : proposal.adaptive.profile.confidence === "learning" ? t("در حال یادگیری الگوی تو", "Learning your patterns") : t("در حال شناخت الگوی تو", "Getting to know you")}</span>
            </div>
            <p className="mt-1 text-xs leading-5 text-muted">
              {proposal.adaptive.profile.bestFocusWindow
                ? t(`کارهای نیازمند تمرکز بالا نزدیک به بهترین بازهٔ تمرکز تو قرار می‌گیرند: ${proposal.adaptive.profile.focusWindows.find((window) => window.id === proposal.adaptive.profile.bestFocusWindow)?.label ?? proposal.adaptive.profile.bestFocusWindow}.`, `High-focus work is preferentially placed around your strongest window: ${proposal.adaptive.profile.focusWindows.find((window) => window.id === proposal.adaptive.profile.bestFocusWindow)?.label ?? proposal.adaptive.profile.bestFocusWindow}.`)
                : t("تا وقتی بازخورد تمرکز کافی جمع شود، NEXORA ترجیح ساعت روز را خنثی نگه می‌دارد و از زمان‌های دسترسی تو پیروی می‌کند.", "Until enough focus feedback is collected, NEXORA keeps time-of-day preferences neutral and follows your availability.")}
              {proposal.adaptive.adjustedTaskCount > 0
                ? t(` تخمین ${proposal.adaptive.adjustedTaskCount} وظیفه با استفاده از زمان تمرکز ثبت‌شده برای کارهای تکمیل‌شده تنظیم شد.`, ` ${proposal.adaptive.adjustedTaskCount} task estimate(s) were calibrated using tracked focus time from completed work.`)
                : estimateEvidenceCounts && estimateEvidenceCounts.calibrated > 0
                  ? t("سوابق انجام کار بررسی شدند؛ اما برای تخمین‌های فعلی تغییر معناداری لازم نبود.", "Tracked completion history was reviewed, but no material adjustment was needed for the current estimates.")
                  : estimateEvidenceCounts && estimateEvidenceCounts.userProvided > 0
                    ? t("تخمین‌های ثبت‌شده هنوز با داده‌های عملکرد شخصی کالیبره نشده‌اند.", "Entered estimates have not yet been calibrated against your own completion history.")
                    : t("برای برخی وظایف تخمین ثبت نشده و از مقدار پیش‌فرض استفاده می‌شود.", "Some tasks have no saved estimate and use a system fallback.")}
            </p>
            {estimateEvidenceCounts && (
              <div className="mt-2 flex flex-wrap gap-2 text-[10px]">
                <span className="rounded-full bg-white px-2.5 py-1 text-muted">{t(`کالیبره‌شده: ${numberLabel(estimateEvidenceCounts.calibrated)}`, `Personally calibrated: ${numberLabel(estimateEvidenceCounts.calibrated)}`)}</span>
                <span className="rounded-full bg-white px-2.5 py-1 text-muted">{t(`تخمین ثبت‌شده: ${numberLabel(estimateEvidenceCounts.userProvided)}`, `User estimates: ${numberLabel(estimateEvidenceCounts.userProvided)}`)}</span>
                <span className="rounded-full bg-white px-2.5 py-1 text-muted">{t(`پیش‌فرض سیستم: ${numberLabel(estimateEvidenceCounts.defaults)}`, `System defaults: ${numberLabel(estimateEvidenceCounts.defaults)}`)}</span>
              </div>
            )}
            {estimateEvidenceCounts && estimateEvidenceCounts.defaults > 0 && (
              <p className="mt-2 rounded-lg bg-warn-soft px-3 py-2 text-[11px] leading-5 text-warn">
                {t(`برای ${numberLabel(estimateEvidenceCounts.defaults)} وظیفه زمان تخمینی ثبت نشده بود و مقدار پیش‌فرض استفاده شده است. پیش از تأیید برنامه این موارد را بررسی کن.`, `${numberLabel(estimateEvidenceCounts.defaults)} task(s) have no saved estimate, so a system fallback was used. Review these tasks before confirming the plan.`)}
              </p>
            )}
            {proposal.taskDecisions.some((decision) => decision.estimateAdjusted) && (
              <div className="mt-3 space-y-1.5 border-t border-brand-100 pt-3">
                {proposal.taskDecisions.filter((decision) => decision.estimateAdjusted).map((decision) => (
                  <div key={decision.taskId} className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="min-w-0 flex-1 truncate font-medium text-ink">{decision.title}</span>
                    <span className="shrink-0 text-muted">{durationLabel(decision.originalEstimateMinutes)} <span aria-hidden="true">→</span> <strong className="text-brand-700">{durationLabel(decision.planningEstimateMinutes)}</strong></span>
                    <span className="shrink-0 text-[10px] text-muted">
                      {decision.estimateEvidence.confidence === "high"
                        ? t("اطمینان بالا", "High confidence")
                        : decision.estimateEvidence.confidence === "medium"
                          ? t("اطمینان متوسط", "Medium confidence")
                          : t("اطمینان محدود", "Low confidence")}
                      {decision.estimateEvidence.sampleTasks > 0 ? ` · ${numberLabel(decision.estimateEvidence.sampleTasks)} ${t("نمونه", "samples")}` : ""}
                    </span>
                  </div>
                ))}
              </div>
            )}
            {proposal.adaptive.profile.ratedFocusSessions < 4 && <p className="mt-2 flex items-center gap-1.5 text-[11px] text-muted"><Sparkles size={12} /> {t("برای بهبود پیشنهاد ساعت‌ها، نشست‌های تکمیل‌شده را در بخش تمرکز و یادآورها امتیاز بده.", "Rate completed sessions in Focus & reminders to improve time-of-day recommendations.")}</p>}
            {selectedScenario && (
              <ul className="mt-3 list-disc space-y-1 border-t border-brand-100 pt-3 ps-5 text-[11px] leading-4 text-muted">
                {(selectedScenario.id === "balanced"
                  ? [t("تنظیمات فعلی ظرفیت و فاصله‌های زمانی حفظ می‌شوند.", "Your current capacity and buffer settings are preserved."), t("این گزینه مبنای مقایسه با دو سناریوی دیگر است.", "This is the baseline for comparing the other scenarios.")]
                  : selectedScenario.id === "lighter_load"
                    ? [t("ظرفیت روزانه به سمت ۸۵٪ تنظیم فعلی کاهش می‌یابد؛ با حداقل ۶۰ دقیقه.", "Daily capacity targets about 85% of your current setting, with a 60-minute minimum."), t("۱۰ دقیقه فاصله بیشتر اضافه می‌شود و ممکن است بعضی کارها در برنامه جا نشوند.", "Adds 10 minutes of buffer and may leave some tasks unscheduled.")]
                    : [t("برای کارهای نیازمند تمرکز، بازه‌های طولانی‌تری در نظر گرفته می‌شود.", "Longer blocks are used for work that benefits from sustained focus."), t("این سبک ممکن است برای کارهای کوتاه یا علاقه به استراحت‌های مکرر مناسب نباشد.", "This may not suit short tasks or a preference for frequent breaks.")]
                ).map((item) => <li key={item}>{item}</li>)}
              </ul>
            )}
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="rounded-xl border border-line bg-white px-3 py-3">
              <p className="text-xs text-muted">{t("وظایف زمان‌بندی‌شده", "Tasks placed")}</p>
              <p className="mt-1 text-lg font-semibold text-ink">{proposal.summary.tasksScheduled}<span className="text-sm font-normal text-muted"> / {proposal.summary.tasksConsidered}</span></p>
            </div>
            <div className="rounded-xl border border-line bg-white px-3 py-3">
              <p className="text-xs text-muted">{t("زمان کاری پیشنهادی", "Planned work")}</p>
              <p className="mt-1 text-lg font-semibold text-ink">{durationLabel(proposal.summary.scheduledMinutes)}</p>
            </div>
            <div className="rounded-xl border border-line bg-white px-3 py-3">
              <p className="text-xs text-muted">{t("ظرفیت باقی‌مانده", "Capacity left")}</p>
              <p className="mt-1 text-lg font-semibold text-ink">{durationLabel(proposal.summary.remainingCapacityMinutes)}</p>
            </div>
            <div className="rounded-xl border border-line bg-white px-3 py-3">
              <p className="text-xs text-muted">{t("مصرف ظرفیت روزانه", "Daily limit used")}</p>
              <p className="mt-1 text-lg font-semibold text-ink">{proposal.summary.utilizationPercent}%</p>
            </div>
          </div>
          <details className="rounded-xl border border-line px-4 py-3">
            <summary className="cursor-pointer text-sm font-semibold text-ink">{t(`نمای ظرفیت روزانه (${proposal.days.length} روز)`, `Daily capacity overview (${proposal.days.length} days)`)}</summary>
            <p className="mt-1 text-xs text-muted">{t("محدودیت روزانه هم تعهدهای موجود در تقویم و هم وظایف پیشنهادی تازه را در نظر می‌گیرد.", "The daily limit includes existing calendar commitments and newly proposed tasks.")}</p>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {proposal.days.filter((day) => day.availableMinutes > 0 || day.committedMinutes > 0 || day.scheduledMinutes > 0).map((day) => (
                <div key={day.date} className="min-w-0">
                  <div className="mb-1 flex items-center justify-between gap-2 text-xs">
                    <span className="truncate font-medium text-ink">{formatDateLabel(day.date, { weekday: "short", month: "short", day: "numeric" }, locale)}</span>
                    <span className="shrink-0 text-muted">{durationLabel(day.committedMinutes + day.scheduledMinutes)} / {durationLabel(day.maxDailyMinutes)}</span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-line">
                    <div className={cn("h-full rounded-full", day.utilizationPercent > 100 ? "bg-bad" : "bg-brand-600")} style={{ width: `${Math.min(100, day.utilizationPercent)}%` }} />
                  </div>
                  <p className="mt-1 text-[11px] text-muted">{durationLabel(day.availableMinutes)} {t("قابل برنامه‌ریزی", "free to plan")} · {durationLabel(day.remainingCapacityMinutes)} {t("ظرفیت باقی‌مانده", "capacity remaining")}</p>
                </div>
              ))}
            </div>
          </details>
          {proposal.blocks.length === 0 && <p className="py-6 text-center text-sm text-muted">{t("موردی برای زمان‌بندی وجود ندارد. همهٔ وظایف باز از قبل در تقویمت زمان دارند یا وظیفهٔ بازی ثبت نکرده‌ای.", "Nothing to schedule. Every open task already has time on your calendar, or you have no open tasks.")}</p>}
          {[...byDay.entries()].map(([day, items]) => (
            <section key={day}>
              <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted">{formatDateLabel(day, { weekday: "long", month: "short", day: "numeric" }, locale)}</h3>
              <ul className="divide-y divide-line rounded-xl border border-line">
                {items.map(({ index, block }) => {
                  const minutes = Math.round((new Date(block.endsAt).getTime() - new Date(block.startsAt).getTime()) / 60_000);
                  return (
                    <li key={index}>
                      <label className={cn("flex cursor-pointer items-center gap-3 px-4 py-2.5", !selected.has(index) && "opacity-50")}>
                        <input type="checkbox" checked={selected.has(index)} onChange={() => toggle(index)} className="h-4 w-4 accent-brand-600" />
                        <span className="min-w-0 flex-1 truncate text-sm font-medium">{block.title}</span>
                        <span className="shrink-0 text-xs text-muted">{localTime(block.startsAt, timezone)}–{localTime(block.endsAt, timezone)} · {durationLabel(minutes)}</span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
          {proposal.unscheduled.length > 0 && (
            <section>
              <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-bad">{t("در برنامه جا نشدند", "Could not fit")}</h3>
              <ul className="divide-y divide-line rounded-xl border border-bad/20 bg-bad-soft/40">
                {proposal.unscheduled.map((u) => (
                  <li key={u.taskId} className="px-4 py-2.5 text-sm"><span className="font-medium">{u.title}</span> <span className="text-xs text-muted">· {localizePlannerMessage(u.reason, t, locale)}</span></li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </Dialog>
  );
}

