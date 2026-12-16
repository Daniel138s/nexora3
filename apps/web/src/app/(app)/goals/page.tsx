"use client";

import { CalendarDays, Flag, Plus, Sparkles, Target } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, type ReactNode } from "react";
import { GoalFormDialog } from "@/components/goals/goal-form-dialog";
import { ErrorState, LoadingBlock, PageHeader, Tabs } from "@/components/ui/feedback";
import { Badge, Button, Card, EmptyState, LinkButton, ProgressBar } from "@/components/ui/primitives";
import { useGoals } from "@/features/goals/queries";
import type { GoalLevel, GoalPeriod, GoalStatus } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/auth-context";
import { formatDue } from "@/lib/format";
import { useLanguage } from "@/components/i18n/language-provider";
import { useWorkspace } from "@/components/workspace/workspace-provider";

type View = GoalStatus | "all";
type LevelFilter = GoalLevel | "all";
type PeriodFilter = GoalPeriod | "all";

export default function GoalsPage() {
  const { user } = useAuth();
  const { activeWorkspace } = useWorkspace();
  const { t, locale } = useLanguage();
  const timezone = activeWorkspace?.timezone ?? user?.timezone ?? "UTC";
  const canCreate = activeWorkspace?.role !== "guest";
  const router = useRouter();
  const [view, setView] = useState<View>("active");
  const [level, setLevel] = useState<LevelFilter>("all");
  const [period, setPeriod] = useState<PeriodFilter>("all");
  const [creating, setCreating] = useState(false);
  const filters = useMemo(() => ({ ...(level !== "all" ? { level } : {}), ...(period !== "all" ? { period } : {}) }), [level, period]);
  const goals = useGoals(view === "all" ? undefined : view, filters);
  const allGoals = useGoals(undefined, filters);
  const labels: Record<View, string> = {
    active: t("فعال", "Active"), paused: t("متوقف", "Paused"), completed: t("تکمیل‌شده", "Completed"), abandoned: t("رهاشده", "Abandoned"), all: t("همه", "All"),
  };
  const levelLabels: Record<LevelFilter, string> = { all: t("همه سطوح", "All levels"), personal: t("شخصی", "Personal"), team: t("تیمی", "Team"), organization: t("سازمانی", "Organization") };
  const periodLabels: Record<PeriodFilter, string> = { all: t("همه دوره‌ها", "All periods"), weekly: t("هفتگی", "Weekly"), monthly: t("ماهانه", "Monthly"), quarterly: t("سه‌ماهه", "Quarterly"), yearly: t("سالانه", "Yearly"), custom: t("سفارشی", "Custom") };
  const summary = allGoals.data ?? [];
  const completedCount = summary.filter((goal) => goal.status === "completed").length;
  const overallProgress = summary.length ? Math.round(summary.reduce((total, goal) => total + (goal.progress?.percent ?? 0), 0) / summary.length) : 0;
  const nextDeadlineGoal = summary.filter((goal) => goal.deadline && goal.status !== "completed" && goal.status !== "abandoned").sort((a, b) => (a.deadline ?? "9999").localeCompare(b.deadline ?? "9999"))[0];

  return (
    <div className="workspace-page goal-v20-page mx-auto max-w-[1580px] space-y-5">
      <PageHeader title={t("هدف‌ها و نتایج کلیدی", "Goals & outcomes")} description={t("هدف‌ها را از سطح شخصی تا تیمی دنبال کن و پیشرفت را با نتایج قابل‌اندازه‌گیری بسنج.", "Manage personal and team objectives, and measure progress through real outcomes.")} actions={<>{canCreate && <LinkButton href="/planner" variant="secondary"><Sparkles size={16} /> {t("ساخت برنامه با AI", "Build an AI goal plan")}</LinkButton>}{canCreate && <Button onClick={() => setCreating(true)}><Plus size={16} /> {t("هدف جدید", "New goal")}</Button>}</>} />

      <div className="grid gap-3 sm:grid-cols-3 goal-v20-summary-grid">
        <SummaryCard icon={<Target size={17} />} label={t("پیشرفت کلی", "Overall progress")} value={allGoals.isPending ? "—" : `${overallProgress}%`} detail={t("میانگین پیشرفت هدف‌ها", "Average progress across goals")} tone="brand" />
        <SummaryCard icon={<Flag size={17} />} label={t("اهداف تکمیل‌شده", "Completed goals")} value={allGoals.isPending ? "—" : `${completedCount} / ${summary.length}`} detail={t("تعداد هدف‌های به‌پایان‌رسیده", "Goals successfully completed")} tone="ok" />
        <SummaryCard icon={<CalendarDays size={17} />} label={t("موعد بعدی", "Next deadline")} value={allGoals.isPending ? "—" : nextDeadlineGoal ? formatDue(nextDeadlineGoal.deadline, timezone, locale) : t("بدون موعد", "No deadline")} detail={nextDeadlineGoal?.title ?? t("موعدی برای هدف‌های فعال ثبت نشده", "No upcoming goal deadline")} tone="neutral" />
      </div>

      <Card className="goal-v20-toolbar space-y-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Tabs label={t("دوره هدف", "Goal period")} value={period} onChange={setPeriod} items={[{ value: "quarterly", label: t("این فصل", "This Quarter") }, { value: "yearly", label: t("امسال", "This Year") }, { value: "all", label: t("همه هدف‌ها", "All Goals") }]} />
          <div className="flex flex-wrap items-center gap-2">
            <label className="sr-only" htmlFor="goal-status-filter">{t("وضعیت هدف", "Goal status")}</label>
            <select id="goal-status-filter" value={view} onChange={(event) => setView(event.target.value as View)} className="form-control min-h-10 rounded-xl border border-line bg-surface px-3 text-xs">
              {Object.entries(labels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
            <label className="sr-only" htmlFor="goal-level-filter">{t("سطح هدف", "Goal level")}</label>
            <select id="goal-level-filter" value={level} onChange={(event) => setLevel(event.target.value as LevelFilter)} className="form-control min-h-10 rounded-xl border border-line bg-surface px-3 text-xs">
              {Object.entries(levelLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </div>
        </div>
      </Card>

      {goals.isPending ? <LoadingBlock /> : goals.isError ? <ErrorState error={goals.error} onRetry={() => void goals.refetch()} /> : goals.data.length === 0 ? (
        <Card className="border-dashed shadow-none"><EmptyState>{view === "active" && level === "all" && period === "all" ? t("هنوز هدف فعالی نداری. یک هدف بساز یا از برنامه‌ریز هوشمند برای تبدیل ایده به برنامه اجرایی کمک بگیر.", "No active goals yet. Create one or use the AI planner to turn an idea into an actionable plan.") : t("با این فیلترها هدفی پیدا نشد. فیلترها را تغییر بده یا یک هدف جدید بساز.", "No goals match these filters. Adjust the filters or create a new goal.")}</EmptyState><div className="flex justify-center gap-2 pb-6"><Button variant="secondary" onClick={() => { setView("all"); setLevel("all"); setPeriod("all"); }}>{t("پاک‌کردن فیلترها", "Clear filters")}</Button><Button onClick={() => setCreating(true)}><Plus size={15} /> {t("ساخت هدف", "Create goal")}</Button></div></Card>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
          {goals.data.map((goal) => {
            const progress = goal.progress;
            const done = goal.status === "completed";
            const health = progress?.health;
            const healthLabel = health === "on_track" ? t("طبق برنامه", "On track") : health === "at_risk" ? t("نیازمند توجه", "At risk") : health === "overdue" ? t("عقب‌افتاده", "Overdue") : health === "completed" ? t("تکمیل‌شده", "Completed") : t("بدون مهلت", "No deadline");
            const healthTone = health === "on_track" || done ? "ok" : health === "at_risk" || health === "overdue" ? "warn" : "neutral";
            return (
              <li key={goal.id}>
                <Link href={`/goals/${goal.id}`} className="goal-row group block px-5 py-5 transition hover:bg-surface-soft/70 sm:px-6">
                  <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="mb-2 flex flex-wrap items-center gap-2"><Badge>{t(goal.level === "personal" ? "شخصی" : goal.level === "team" ? "تیمی" : "سازمانی", goal.level)}</Badge><Badge>{periodLabels[goal.period]}</Badge>{health && <Badge tone={healthTone}>{healthLabel}</Badge>}</div>
                      <p className="truncate text-base font-semibold text-ink group-hover:text-brand-700">{goal.title}</p>
                      {goal.description && <p className="mt-1 line-clamp-1 text-xs text-muted">{goal.description}</p>}
                    </div>
                    <span className="shrink-0 text-lg font-bold tabular-nums text-ink">{progress?.percent ?? 0}%</span>
                  </div>
                  <ProgressBar value={progress?.percent ?? 0} className="mt-3 h-1.5" />
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                    <span>{done ? labels.completed : formatDue(goal.deadline, timezone, locale)}</span>
                    <span>{progress ? (progress.keyResultsTotal > 0 ? t(`${progress.keyResultsAchieved} از ${progress.keyResultsTotal} نتیجه کلیدی`, `${progress.keyResultsAchieved} of ${progress.keyResultsTotal} key results`) : t(`${progress.tasksDone} از ${progress.tasksTotal} وظیفه`, `${progress.tasksDone} of ${progress.tasksTotal} tasks`)) : t("بدون داده پیشرفت", "No progress data")}</span>
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      {canCreate && <GoalFormDialog open={creating} onClose={() => setCreating(false)} onCreated={(id) => router.push(`/goals/${id}`)} />}
    </div>
  );
}

function SummaryCard({ icon, label, value, tone }: { icon: ReactNode; label: string; value: string | number; tone: "brand" | "warn" | "ok" | "neutral" }) {
  const toneClass = tone === "warn" ? "text-warn bg-warn-soft" : tone === "ok" ? "text-ok bg-ok-soft" : tone === "brand" ? "text-brand-700 bg-brand-50" : "text-muted bg-surface-soft";
  return <Card className="flex items-center gap-3 p-4"><span className={`flex h-9 w-9 items-center justify-center rounded-xl ${toneClass}`}>{icon}</span><div><p className="text-xs text-muted">{label}</p><p className="mt-0.5 text-xl font-bold tabular-nums">{value}</p></div></Card>;
}
