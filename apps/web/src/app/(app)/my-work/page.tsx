"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  ArrowUpRight,
  CalendarDays,
  Check,
  CheckCircle2,
  Circle,
  Clock3,
  Compass,
  Layers3,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { useLanguage } from "@/components/i18n/language-provider";
import { useAuth } from "@/lib/auth/auth-context";
import {
  useMyWorkItems,
  useMyWorkOverview,
  useProposeMyWorkPlan,
  useProposeMyWorkReschedule,
  useCommitMyWorkPlan,
  useRejectMyWorkPlan,
  useScheduleReplans,
  useScheduleReplanMetrics,
  useRequestScheduleReplan,
  useApplyScheduleReplan,
  useRejectScheduleReplan,
  useUndoScheduleReplan,
  type MyWorkItem,
  type MyWorkScenario,
  type MyWorkPlan,
  type MyWorkItemsFilters,
} from "@/features/my-work/queries";
import { useUpdateTask } from "@/features/tasks/queries";
import { ErrorState } from "@/components/ui/feedback";
import { addDays, formatDateLabel, localDate, todayIn } from "@/lib/tz";
import { cn } from "@/lib/cn";

const scenarioLabels = {
  balanced: ["متعادل", "Balanced"],
  lighter_load: ["سبک‌تر", "Lighter load"],
  longer_focus: ["تمرکز عمیق", "Longer focus"],
} as const;

type WorkView = "all" | "today" | "upcoming" | "overdue";
type SourceFilter = "all" | "personal" | "team";
type WorkLayout = "list" | "board" | "timeline";

function minutesLabel(value: number, fa: boolean) {
  const safe = Math.max(0, Math.round(value));
  const hours = Math.floor(safe / 60);
  const minutes = safe % 60;
  if (fa) return `${hours ? `${hours} ساعت` : ""}${hours && minutes ? " و " : ""}${minutes ? `${minutes} دقیقه` : ""}` || "۰ دقیقه";
  return `${hours ? `${hours}h` : ""}${hours && minutes ? " " : ""}${minutes ? `${minutes}m` : ""}` || "0m";
}

function formatDate(value: string, locale: "fa" | "en", timezone: string) {
  return new Intl.DateTimeFormat(locale === "fa" ? "fa-IR-u-ca-persian" : "en-US", {
    timeZone: timezone,
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(value));
}

function formatTime(value: string, locale: "fa" | "en", timezone: string) {
  return new Intl.DateTimeFormat(locale === "fa" ? "fa-IR" : "en-US", {
    timeZone: timezone,
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

function formatDateTime(value: string, locale: "fa" | "en", timezone: string) {
  return new Intl.DateTimeFormat(locale === "fa" ? "fa-IR-u-ca-persian" : "en-US", {
    timeZone: timezone,
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

function getDueState(value: string | null, today: string, timezone: string): "none" | "overdue" | "today" | "upcoming" {
  if (!value) return "none";
  const dueDate = localDate(value, timezone);
  if (dueDate < today) return "overdue";
  return dueDate === today ? "today" : "upcoming";
}

function TaskRow({
  item,
  locale,
  timezone,
  today,
  onComplete,
  completing,
}: {
  item: MyWorkItem;
  locale: "fa" | "en";
  timezone: string;
  today: string;
  onComplete: (item: MyWorkItem) => void;
  completing: boolean;
}) {
  const { t } = useLanguage();
  const fa = locale === "fa";
  const dueState = getDueState(item.dueAt, today, timezone);
  const canComplete = item.permissions?.canComplete ?? item.workspace.role !== "guest";
  const priorityLabel = item.priority === "urgent"
    ? t("فوری", "Urgent")
    : item.priority === "high"
      ? t("زیاد", "High")
      : item.priority === "medium"
        ? t("متوسط", "Medium")
        : t("کم", "Low");

  const assigneeName = item.assignee?.name ?? null;
  const assigneeInitials = assigneeName?.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") ?? "";

  return (
    <article className="mw-task-row">
      <button
        type="button"
        className={cn("mw-task-complete", !canComplete && "is-readonly")}
        aria-label={t(`تکمیل ${item.title}`, `Complete ${item.title}`)}
        title={canComplete ? t("علامت‌گذاری به‌عنوان انجام‌شده", "Mark as complete") : t("دسترسی فقط خواندنی", "Read-only access")}
        disabled={!canComplete || completing}
        onClick={() => onComplete(item)}
      >
        {completing ? <Loader2 size={17} className="animate-spin" /> : <Circle size={19} strokeWidth={1.7} />}
      </button>

      <div className="mw-task-content">
        <div className="mw-task-title-line">
          <h3>{item.title}</h3>
          {item.dependencyState === "blocked" && <span className="mw-mini-badge is-blocked"><AlertCircle size={11} />{t("وابسته", "Blocked")}</span>}
          <span className={cn("mw-source-badge", item.source === "team" ? "is-team" : "is-personal")}>{item.source === "team" ? t("تیمی", "Team") : t("شخصی", "Personal")}</span>
        </div>
        <div className="mw-task-context">
          {item.assignee?.name && item.source === "team" && <><i aria-hidden="true">·</i><span>{t("مسئول:", "Assigned to:")} {item.assignee.name}</span></>}
          {item.estimatedMinutes != null && item.estimatedMinutes > 0 && <><i aria-hidden="true">·</i><span><Clock3 size={11} />{minutesLabel(item.estimatedMinutes, fa)}</span></>}
        </div>
      </div>

      <span className={cn("mw-priority-label", `is-${item.priority}`)}>{priorityLabel}</span>
      <span className={cn("mw-due-cell", dueState === "overdue" && "is-overdue", dueState === "today" && "is-today")}>
        {item.dueAt ? (dueState === "overdue" ? t("عقب‌افتاده", "Overdue") : dueState === "today" ? t("امروز", "Today") : formatDate(item.dueAt, locale, timezone)) : t("بدون موعد", "No due date")}
      </span>
      <span className="mw-task-project-cell" title={item.project?.name ?? item.workspace.name}>{item.project?.name ?? item.workspace.name}</span>
      <span className="mw-task-assignee" title={assigneeName ?? item.workspace.name}>{assigneeInitials || item.workspace.name.slice(0, 1).toUpperCase()}</span>
    </article>
  );
}

function PlanProposal({
  plan,
  selectedScenario,
  onSelectScenario,
  onClose,
  onCommit,
  onReject,
  locale,
  timezone,
  committing,
  rejecting,
}: {
  plan: MyWorkPlan;
  selectedScenario: MyWorkScenario["id"];
  onSelectScenario: (id: MyWorkScenario["id"]) => void;
  onClose: () => void;
  onCommit: (scenarioId: MyWorkScenario["id"]) => void;
  onReject: () => void;
  locale: "fa" | "en";
  timezone: string;
  committing: boolean;
  rejecting: boolean;
}) {
  const { t } = useLanguage();
  const fa = locale === "fa";
  const scenarios = plan.proposal.scenarios ?? [];
  const scenario = scenarios.find((item) => item.id === selectedScenario)
    ?? scenarios.find((item) => item.id === plan.proposal.recommendedScenarioId)
    ?? scenarios[0];
  const groupedBlocks = useMemo(() => {
    const groups = new Map<string, MyWorkScenario["proposal"]["blocks"]>();
    if (!scenario) return groups;
    const blocks = [...scenario.proposal.blocks].sort((a, b) => a.startsAt.localeCompare(b.startsAt));
    for (const block of blocks) {
      const key = localDate(block.startsAt, timezone);
      const group = groups.get(key) ?? [];
      group.push(block);
      groups.set(key, group);
    }
    return groups;
  }, [scenario, timezone]);
  const expired = new Date(plan.expiresAt).getTime() <= Date.now();
  const canApply = plan.status === "draft" && !expired && Boolean(scenario?.proposal.blocks.length);

  return (
    <section className="mw-proposal" aria-live="polite">
      <div className="mw-proposal-heading">
        <div>
          <div className="mw-section-eyebrow"><Sparkles size={13} />{t("پیشنهاد هوشمند آماده است", "AI proposal ready")}</div>
          <h2>{plan.proposal.rescheduling ? t("برنامه بازیابی کارهای عقب‌افتاده", "Your recovery plan") : t("برنامه پیشنهادی NEXORA", "Your NEXORA plan")}</h2>
          <p>{plan.proposal.rescheduling ? t("کارهای انجام‌نشده با توجه به ظرفیت جدید دوباره زمان‌بندی شده‌اند.", "Missed work has been replanned against your current capacity.") : t("قبل از اعمال، سناریوها و تغییرات را با هم مقایسه کن.", "Compare the scenarios and their trade-offs before applying anything.")}</p>
        </div>
        <button type="button" className="mw-icon-button" onClick={onClose} aria-label={t("بستن پیشنهاد", "Close proposal")}><X size={17} /></button>
      </div>

      <div className="mw-proposal-meta">
        <span><CalendarDays size={13} />{plan.proposal.horizonDays} {t("روز برنامه‌ریزی", "day horizon")}</span>
        <span><Clock3 size={13} />{t("اعتبار تا", "Expires")} {formatDateTime(plan.expiresAt, locale, timezone)}</span>
        <span className={cn("mw-plan-status", canApply ? "is-draft" : "is-inactive")}>{expired ? t("منقضی‌شده", "Expired") : plan.status !== "draft" ? plan.status : scenario && scenario.proposal.blocks.length === 0 ? t("بدون بازه قابل اعمال", "No blocks to apply") : t("پیش‌نویس قابل بررسی", "Draft · ready to review")}</span>
      </div>

      {plan.proposal.recommendationReason && (
        <div className="mw-recommendation"><Sparkles size={15} /><p>{plan.proposal.recommendationReason}</p></div>
      )}

      {plan.proposal.rescheduling && (
        <div className="mw-recovery-panel">
          <div className="mw-recovery-heading"><RefreshCw size={15} /><strong>{t("تحلیل بازبرنامه‌ریزی", "Rescheduling analysis")}</strong></div>
          <p>{plan.proposal.rescheduling.contextExplanation ?? t("پیشنهاد بر اساس زمان ازدست‌رفته، موعدها و ظرفیت ساخته شده است.", "The proposal is based on missed time blocks, deadlines and available capacity.")}</p>
          <div className="mw-recovery-metrics">
            <span><strong>{plan.proposal.rescheduling.tasksReviewed}</strong><small>{t("کار بررسی‌شده", "Reviewed")}</small></span>
            <span><strong>{plan.proposal.rescheduling.missedBlocks}</strong><small>{t("بلوک ازدست‌رفته", "Missed blocks")}</small></span>
            <span><strong>{plan.proposal.rescheduling.overdueTasks}</strong><small>{t("موعد گذشته", "Overdue")}</small></span>
            <span><strong>{scenario?.rescheduling?.tasksRecoverableInHorizon ?? plan.proposal.rescheduling.tasksRecoverableInHorizon}</strong><small>{t("قابل بازیابی", "Recoverable")}</small></span>
          </div>
          {scenario?.rescheduling?.taskActions?.length ? (
            <div className="mw-recovery-actions">
              {scenario.rescheduling.taskActions.map((action) => (
                <article key={action.taskId} className="mw-recovery-action">
                  <div><strong>{action.title}</strong><span className={`mw-recovery-action-type is-${action.action}`}>{action.action === "reschedule" ? t("زمان‌بندی مجدد", "Reschedule") : action.action === "resolve_dependency" ? t("رفع وابستگی", "Resolve dependency") : action.action === "shorten_or_split" ? t("کاهش یا تقسیم", "Shorten or split") : t("انتقال به بعد", "Defer")}</span></div>
                  <p>{action.explanation}</p>
                  {action.alternatives.length > 0 && <small>{action.alternatives[0]}</small>}
                </article>
              ))}
            </div>
          ) : null}
          <small className="mw-recovery-safety">{plan.proposal.rescheduling.elapsedBlocksMarkedMissed > 0 ? t(`${plan.proposal.rescheduling.elapsedBlocksMarkedMissed} بازه پایان‌یافته به‌عنوان ازدست‌رفته علامت‌گذاری شد.`, `${plan.proposal.rescheduling.elapsedBlocksMarkedMissed} elapsed blocks were marked missed.`) : null} {t("هیچ بلوک جدیدی بدون تأیید تو به تقویم اضافه نمی‌شود و هیچ وظیفه‌ای حذف یا واگذار نمی‌شود.", "No new calendar blocks are added without your approval, and no task is deleted or delegated.")}</small>
        </div>
      )}

      {scenarios.length > 0 ? (
        <div className="mw-scenario-grid">
          {scenarios.map((option) => {
            const selected = scenario?.id === option.id;
            const recommended = option.id === plan.proposal.recommendedScenarioId;
            return (
              <button
                key={option.id}
                type="button"
                aria-pressed={selected}
                onClick={() => onSelectScenario(option.id)}
                className={cn("mw-scenario-card", selected && "is-selected")}
              >
                <span className="mw-scenario-topline">
                  <strong>{t(scenarioLabels[option.id][0], scenarioLabels[option.id][1])}</strong>
                  {recommended && <span className="mw-recommended-label"><CheckCircle2 size={11} />{t("پیشنهاد NEXORA", "Recommended")}</span>}
                </span>
                <span className="mw-scenario-description">{option.description}</span>
                <span className="mw-scenario-metrics">
                  <span><strong>{option.metrics.tasksScheduled}</strong><small>{t("وظیفه", "Tasks")}</small></span>
                  <span><strong>{option.metrics.utilizationPercent}%</strong><small>{t("ظرفیت", "Capacity")}</small></span>
                  <span><strong>{minutesLabel(option.metrics.scheduledMinutes, fa)}</strong><small>{t("زمان برنامه‌ریزی‌شده", "Scheduled effort")}</small></span>
                </span>
              </button>
            );
          })}
        </div>
      ) : (
        <div className="mw-empty-inline">{t("این پیشنهاد سناریوی قابل نمایشی ندارد. یک پیشنهاد تازه بساز.", "This proposal has no displayable scenarios. Generate a new proposal.")}</div>
      )}

      {scenario && (
        <div className="mw-proposal-detail">
          <div className="mw-detail-heading">
            <div>
              <span className="mw-section-eyebrow">{t("جزئیات سناریوی انتخاب‌شده", "SELECTED SCENARIO")}</span>
              <h3>{t(scenarioLabels[scenario.id][0], scenarioLabels[scenario.id][1])}</h3>
            </div>
            <div className="mw-detail-summary">
              <span><strong>{scenario.metrics.blocksCreated}</strong>{t("بلوک", "blocks")}</span>
              <span><strong>{minutesLabel(scenario.metrics.scheduledMinutes, fa)}</strong>{t("زمان", "scheduled")}</span>
              <span><strong>{scenario.metrics.remainingCapacityMinutes < 0 ? `−${minutesLabel(Math.abs(scenario.metrics.remainingCapacityMinutes), fa)}` : minutesLabel(scenario.metrics.remainingCapacityMinutes, fa)}</strong>{t("ظرفیت باقی‌مانده", "capacity left")}</span>
            </div>
          </div>

          {scenario.tradeoffs.length > 0 && (
            <div className="mw-tradeoffs">
              {scenario.tradeoffs.map((item, index) => <p key={`${index}-${item}`}><ArrowUpRight size={13} />{item}</p>)}
            </div>
          )}

          {scenario.proposal.warnings.length > 0 && (
            <div className="mw-warning-list"><AlertCircle size={15} /><div>{scenario.proposal.warnings.map((warning, index) => <p key={`${index}-${warning}`}>{warning}</p>)}</div></div>
          )}

          {plan.proposal.personalization?.explanation && (
            <div className="mw-personalization"><Compass size={14} /><p>{plan.proposal.personalization.explanation}</p></div>
          )}

          <div className="mw-timeline-heading">
            <h4>{t("زمان‌بندی پیشنهادی", "Proposed timeline")}</h4>
            <span>{scenario.proposal.blocks.length} {t("بلوک زمانی", "time blocks")}</span>
          </div>
          {groupedBlocks.size > 0 ? (
            <div className="mw-timeline">
              {Array.from(groupedBlocks.entries()).map(([date, blocks]) => (
                <div className="mw-timeline-day" key={date}>
                  <div className="mw-timeline-date">{formatDateLabel(date, { weekday: "long", month: "long", day: "numeric" }, locale)}</div>
                  <div className="mw-timeline-items">
                    {blocks.map((block, index) => (
                      <div className="mw-timeline-item" key={`${block.taskId}-${block.startsAt}-${index}`}>
                        <div className="mw-timeline-time"><strong>{formatTime(block.startsAt, locale, timezone)}</strong><span>{formatTime(block.endsAt, locale, timezone)}</span></div>
                        <div className="mw-timeline-mark" />
                        <div className="mw-timeline-copy"><strong>{block.title}</strong><span>{[block.projectName, block.workspaceName].filter(Boolean).join(" · ") || t("بدون پروژه", "No project")}</span></div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="mw-empty-inline">{t("برای این سناریو بلوک زمانی پیشنهاد نشده است.", "No time blocks were proposed for this scenario.")}</div>
          )}

          {scenario.proposal.unscheduled.length > 0 && (
            <div className="mw-unscheduled">
              <h4><AlertCircle size={14} />{t("وظایف زمان‌بندی‌نشده", "Unscheduled tasks")} <span>{scenario.proposal.unscheduled.length}</span></h4>
              {scenario.proposal.unscheduled.map((item) => (
                <div key={item.taskId} className="mw-unscheduled-item"><strong>{item.title}</strong><span>{item.reason}</span></div>
              ))}
            </div>
          )}

          {(plan.proposal.limitations?.length ?? 0) > 0 && (
            <div className="mw-limitations"><strong>{t("محدودیت‌های این پیشنهاد", "Proposal limitations")}</strong>{plan.proposal.limitations?.map((item, index) => <p key={`${index}-${item}`}>{item}</p>)}</div>
          )}

          <div className="mw-proposal-footer">
            <p>{t("هیچ تغییری تا زمان تأیید تو در برنامه ثبت نمی‌شود.", "Nothing is written to your schedule until you approve it.")}</p>
            <div>
              <button type="button" className="mw-btn mw-btn-secondary" onClick={onReject} disabled={!canApply || rejecting || committing}>
                {rejecting ? <Loader2 size={15} className="animate-spin" /> : <X size={15} />}{t("رد پیشنهاد", "Reject")}
              </button>
              <button type="button" className="mw-btn mw-btn-primary" onClick={() => onCommit(scenario.id)} disabled={!canApply || committing || rejecting}>
                {committing ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />}{t("تأیید و اعمال", "Approve & apply")}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

export default function MyWorkPage() {
  const { t, locale } = useLanguage();
  const { user } = useAuth();
  const fa = locale === "fa";
  const typedLocale = locale as "fa" | "en";
  const timezone = user?.timezone ?? "UTC";
  const today = todayIn(timezone);

  const [horizon, setHorizon] = useState(7);
  const [source, setSource] = useState<SourceFilter>("all");
  const [view, setView] = useState<WorkView>("all");
  const [layoutMode, setLayoutMode] = useState<WorkLayout>("list");
  const [draggedTaskId, setDraggedTaskId] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [selectedScenarioId, setSelectedScenario] = useState<MyWorkScenario["id"]>("balanced");
  const [plan, setPlan] = useState<MyWorkPlan | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    setPage(1);
  }, [source, debouncedSearch, view]);

  const filters = useMemo<MyWorkItemsFilters>(() => {
    const result: MyWorkItemsFilters = {};
    if (source !== "all") result.source = source;
    if (debouncedSearch) result.q = debouncedSearch;
    result.page = page;
    result.pageSize = 100;
    return result;
  }, [source, debouncedSearch, page]);

  const items = useMyWorkItems(filters);
  const boardItems = useMyWorkItems({ ...filters, status: "all" });
  const overview = useMyWorkOverview();
  const propose = useProposeMyWorkPlan();
  const proposeReschedule = useProposeMyWorkReschedule();
  const commit = useCommitMyWorkPlan();
  const reject = useRejectMyWorkPlan();
  const scheduleReplans = useScheduleReplans();
  const replanMetrics = useScheduleReplanMetrics();
  const requestScheduleReplan = useRequestScheduleReplan();
  const applyScheduleReplan = useApplyScheduleReplan();
  const rejectScheduleReplan = useRejectScheduleReplan();
  const undoScheduleReplan = useUndoScheduleReplan();
  const updateTask = useUpdateTask();

  const stats = overview.data?.tasks;
  const allItems = items.data?.items ?? [];
  const visibleItems = useMemo(() => allItems.filter((item) => {
    if (view === "all") return true;
    if (view === "overdue") return Boolean(item.dueAt && localDate(item.dueAt, timezone) < today);
    const dueDate = item.dueAt ? localDate(item.dueAt, timezone) : null;
    const scheduledDates = (item.upcomingBlocks ?? []).map((block) => localDate(block.startsAt, timezone));
    if (view === "today") return dueDate === today || scheduledDates.includes(today);
    return Boolean((dueDate && dueDate > today) || scheduledDates.some((date) => date > today));
  }), [allItems, view, today, timezone]);
  const resultCount = view === "all" ? items.data?.meta?.total ?? visibleItems.length : visibleItems.length;
  const activeScenarioId = plan?.proposal.scenarios.some((item) => item.id === selectedScenarioId)
    ? selectedScenarioId
    : plan?.proposal.recommendedScenarioId ?? "balanced";
  const loadError = items.error ?? overview.error;

  function createPlan() {
    propose.mutate({ horizonDays: horizon }, {
      onSuccess: (result) => {
        setPlan(result);
        setSelectedScenario(result.proposal.recommendedScenarioId);
      },
    });
  }

  function createRecoveryPlan() {
    proposeReschedule.mutate({ horizonDays: horizon }, {
      onSuccess: (result) => {
        setPlan(result);
        setSelectedScenario(result.proposal.recommendedScenarioId);
      },
    });
  }

  function completeTask(item: MyWorkItem) {
    updateTask.mutate({ id: item.id, status: "done" });
  }

  function applyPlan(scenarioId: MyWorkScenario["id"]) {
    if (!plan) return;
    commit.mutate({ id: plan.id, scenarioId }, { onSuccess: () => setPlan(null) });
  }

  function rejectPlan() {
    if (!plan) return;
    reject.mutate(plan.id, { onSuccess: () => setPlan(null) });
  }

  const sourceOptions: { value: SourceFilter; label: string; count?: number }[] = [
    { value: "all", label: t("همه", "All"), count: stats?.open },
    { value: "personal", label: t("شخصی", "Personal"), count: stats?.personalOpen },
    { value: "team", label: t("تیمی", "Team"), count: stats?.teamOpen },
  ];
  const viewOptions: { value: WorkView; label: string; icon: typeof CalendarDays }[] = [
    { value: "all", label: t("همه", "All"), icon: Layers3 },
    { value: "today", label: t("امروز", "Today"), icon: CalendarDays },
    { value: "upcoming", label: t("پیش‌رو", "Upcoming"), icon: ArrowUpRight },
    { value: "overdue", label: t("عقب‌افتاده", "Overdue"), icon: AlertCircle },
  ];
  const layoutOptions: { value: WorkLayout; label: string }[] = [
    { value: "list", label: t("فهرست", "List") },
    { value: "board", label: t("برد", "Board") },
    { value: "timeline", label: t("خط زمانی", "Timeline") },
  ];
  const boardColumns = [
    { status: "todo" as const, label: t("برای انجام", "To do") },
    { status: "in_progress" as const, label: t("در حال انجام", "In progress") },
    { status: "done" as const, label: t("انجام‌شده", "Done") },
  ];
  const visibleBoardItems = useMemo(() => (boardItems.data?.items ?? []).filter((item) => {
    if (item.status === "cancelled") return false;
    if (view === "all") return true;
    if (view === "overdue") return Boolean(item.dueAt && localDate(item.dueAt, timezone) < today && item.status !== "done");
    const dueDate = item.dueAt ? localDate(item.dueAt, timezone) : null;
    const scheduledDates = (item.upcomingBlocks ?? []).map((block) => localDate(block.startsAt, timezone));
    if (view === "today") return dueDate === today || scheduledDates.includes(today);
    return Boolean((dueDate && dueDate > today) || scheduledDates.some((date) => date > today));
  }), [boardItems.data?.items, view, today, timezone]);
  const timelineGroups = useMemo(() => {
    const groups = new Map<string, MyWorkItem[]>();
    for (const item of visibleItems) {
      const date = item.upcomingBlocks?.[0]?.startsAt
        ? localDate(item.upcomingBlocks[0].startsAt, timezone)
        : item.dueAt ? localDate(item.dueAt, timezone) : "unscheduled";
      groups.set(date, [...(groups.get(date) ?? []), item]);
    }
    return [...groups.entries()].sort(([a], [b]) => a === "unscheduled" ? 1 : b === "unscheduled" ? -1 : a.localeCompare(b));
  }, [visibleItems, timezone]);
  const upcomingItems = useMemo(() => allItems
    .filter((item) => item.status !== "done" && item.status !== "cancelled" && (
      (item.dueAt && localDate(item.dueAt, timezone) >= today)
      || (item.upcomingBlocks ?? []).some((block) => localDate(block.startsAt, timezone) >= today)
    ))
    .sort((a, b) => {
      const aDate = a.dueAt ?? a.upcomingBlocks?.[0]?.startsAt ?? "9999";
      const bDate = b.dueAt ?? b.upcomingBlocks?.[0]?.startsAt ?? "9999";
      return aDate.localeCompare(bDate);
    }).slice(0, 5), [allItems, today, timezone]);
  const upcomingTodayCount = allItems.filter((item) => item.status !== "done" && item.status !== "cancelled" && (
    (item.dueAt ? localDate(item.dueAt, timezone) === today : false)
    || (item.upcomingBlocks ?? []).some((block) => localDate(block.startsAt, timezone) === today)
  )).length;
  const upcomingWeekCount = allItems.filter((item) => item.status !== "done" && item.status !== "cancelled" && (
    (item.dueAt ? localDate(item.dueAt, timezone) >= today && localDate(item.dueAt, timezone) <= addDays(today, 7) : false)
    || (item.upcomingBlocks ?? []).some((block) => localDate(block.startsAt, timezone) >= today && localDate(block.startsAt, timezone) <= addDays(today, 7))
  )).length;

  return (
    <div className="my-work-page mw-v18-page">
      <header className="mw-page-header">
        <div className="mw-page-heading">
          <div className="mw-eyebrow"><span className="mw-eyebrow-mark"><Layers3 size={12} /></span>{t("فضای کاری یکپارچه", "WORKSPACE")}</div>
          <h1>{t("کارهای من", "My Work")}</h1>
          <p>{t("وظایف شخصی و تیمی را در یک نمای واحد مدیریت کن.", "Manage your personal and team tasks in one place.")}</p>
        </div>
        <div className="mw-header-actions">
          <Link href="/tasks?new=1" className="mw-btn mw-btn-primary"><Plus size={15} />{t("وظیفه جدید", "Add task")}</Link>
        </div>
      </header>

      {loadError && <ErrorState error={loadError} onRetry={() => { void items.refetch(); void overview.refetch(); }} />}
      {propose.isError && <div className="mw-action-error" role="alert">{propose.error.message || t("ساخت پیشنهاد ناموفق بود.", "Could not create a planning proposal.")}</div>}
      {proposeReschedule.isError && <div className="mw-action-error" role="alert">{proposeReschedule.error.message || t("بازبرنامه‌ریزی انجام نشد.", "Could not create a recovery proposal.")}</div>}

      <section className="mw-work-panel space-y-4 p-4" aria-labelledby="schedule-replans-title">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 id="schedule-replans-title" className="text-base font-semibold">{t("بازچینی برنامه", "Schedule replanning")}</h2>
            <p className="mt-1 text-sm text-muted">{t("تغییرهای مهم برنامه را مرور کن؛ پیشنهادها تا زمان تأیید هیچ بلوکی را تغییر نمی‌دهند.", "Review schedule changes. Proposals do not change any blocks until you approve them.")}</p>
            {replanMetrics.data && <p className="mt-1 text-xs text-muted">
              {t(
                `${replanMetrics.data.replans} بازچینی در ۳۰ روز · میانگین ${replanMetrics.data.averageMovedBlocks} بلوک جابه‌جا · ${replanMetrics.data.tasksWithoutSlotPercent}% بدون زمان`,
                `${replanMetrics.data.replans} replans in 30 days · ${replanMetrics.data.averageMovedBlocks} average blocks moved · ${replanMetrics.data.tasksWithoutSlotPercent}% without a slot`,
              )}
            </p>}
          </div>
          <button
            type="button"
            className="mw-btn mw-btn-secondary"
            disabled={requestScheduleReplan.isPending}
            onClick={() => requestScheduleReplan.mutate()}
          >
            {requestScheduleReplan.isPending ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />}
            {t("بازچینی اکنون", "Replan now")}
          </button>
        </div>
        {requestScheduleReplan.isError && <p className="mw-action-error" role="alert">{requestScheduleReplan.error.message}</p>}
        {scheduleReplans.isError && <p className="mw-action-error" role="alert">{scheduleReplans.error.message}</p>}
        {scheduleReplans.isPending ? <p className="text-sm text-muted">{t("در حال بارگذاری پیشنهادها…", "Loading proposals…")}</p> : (scheduleReplans.data ?? []).filter((item) => item.status === "proposed" || item.status === "applied").slice(0, 5).length === 0 ? (
          <p className="rounded-lg border border-line p-3 text-sm text-muted">{t("هنوز بازچینی تازه‌ای وجود ندارد.", "No recent replans yet.")}</p>
        ) : (
          <div className="space-y-3">
            {(scheduleReplans.data ?? []).filter((item) => item.status === "proposed" || item.status === "applied").slice(0, 5).map((item) => {
              const isProposal = item.status === "proposed";
              const added = item.changeSet.added ?? [];
              const moved = item.changeSet.moved ?? [];
              const removed = item.changeSet.removed ?? [];
              const overflow = item.changeSet.overflow ?? [];
              return (
                <article key={item.id} className="rounded-xl border border-line p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-sm font-medium">
                      {isProposal ? <Clock3 size={15} className="text-warning" /> : <CheckCircle2 size={15} className="text-success" />}
                      <span>{isProposal ? t("پیشنهاد برای بررسی", "Proposal to review") : item.automatic ? t("اعمال خودکار", "Automatically applied") : t("اعمال‌شده", "Applied")}</span>
                      <span className="text-xs text-muted">{formatDateTime(item.createdAt, typedLocale, timezone)}</span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {isProposal && <>
                        {(added.length + moved.length + removed.length) > 0 && <button type="button" className="mw-btn mw-btn-primary" disabled={applyScheduleReplan.isPending} onClick={() => applyScheduleReplan.mutate(item.id)}><Check size={14} />{t("اعمال پیشنهاد", "Apply proposal")}</button>}
                        <button type="button" className="mw-btn mw-btn-secondary" disabled={rejectScheduleReplan.isPending} onClick={() => rejectScheduleReplan.mutate(item.id)}><X size={14} />{t("رد", "Reject")}</button>
                      </>}
                      {item.status === "applied" && <button type="button" className="mw-btn mw-btn-secondary" disabled={undoScheduleReplan.isPending} onClick={() => undoScheduleReplan.mutate(item.id)}><RefreshCw size={14} />{t("برگرداندن", "Undo")}</button>}
                    </div>
                  </div>
                  <p className="mt-2 text-sm text-muted">{t(`${added.length} بلوک جدید، ${moved.length} جابه‌جایی، ${removed.length} حذف`, `${added.length} added, ${moved.length} moved, ${removed.length} removed`)}</p>
                  {(added.length + moved.length + removed.length) > 0 && <ul className="mt-2 space-y-1 text-sm">
                    {added.map((change, index) => <li key={`added-${change.taskId}-${index}`}><span className="text-success">+ </span><strong>{change.title}</strong> · {formatDateTime(change.startsAt, typedLocale, timezone)}</li>)}
                    {moved.map((change) => <li key={`moved-${change.blockId}`}><span className="text-warning">↔ </span><strong>{change.title}</strong> · {formatDateTime(change.fromStart, typedLocale, timezone)} → {formatDateTime(change.toStart, typedLocale, timezone)}</li>)}
                    {removed.map((change) => <li key={`removed-${change.blockId}`}><span className="text-danger">− </span><strong>{change.title}</strong> · {formatDateTime(change.startsAt, typedLocale, timezone)}</li>)}
                  </ul>}
                  {item.changeSet.directApplyBlockedReason && isProposal && <p className="mt-1 text-xs text-muted">{item.changeSet.directApplyBlockedReason}</p>}
                  {overflow.length > 0 && <ul className="mt-2 space-y-1 rounded-lg bg-surface p-3 text-sm">
                    {overflow.map((task) => <li key={task.taskId}><strong>{task.title}:</strong> {typedLocale === "fa" ? task.reasonFa : task.reason}<div className="mt-1 text-xs text-muted">{(typedLocale === "fa" ? task.options.fa : task.options.en).join(" · ")}</div></li>)}
                  </ul>}
                </article>
              );
            })}
          </div>
        )}
        {(applyScheduleReplan.isError || rejectScheduleReplan.isError || undoScheduleReplan.isError) && <p className="mw-action-error" role="alert">{(applyScheduleReplan.error ?? rejectScheduleReplan.error ?? undoScheduleReplan.error)?.message}</p>}
      </section>

      <section className="mw-v18-workspace">
        <div className="mw-work-panel mw-v18-list-panel">
          <div className="mw-v18-toolbar">
            <div className="mw-v18-view-tabs" role="tablist" aria-label={t("نمای کارها", "Work view")}>
              {layoutOptions.map((option) => <button key={option.value} type="button" role="tab" aria-selected={layoutMode === option.value} onClick={() => setLayoutMode(option.value)}>{option.label}</button>)}
            </div>
            <div className="mw-v18-toolbar-actions">
              <label className="mw-search"><Search size={15} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t("جست‌وجوی کارها…", "Search tasks...")} aria-label={t("جست‌وجو در کارها", "Search work items")} />{search && <button type="button" onClick={() => setSearch("")} aria-label={t("پاک کردن", "Clear search")}><X size={13} /></button>}</label>
              <span className="mw-result-count">{items.isPending ? "—" : resultCount} {t("کار", "tasks")}</span>
            </div>
          </div>

          <div className="mw-v18-filter-row">
            <div className="mw-view-tabs" role="tablist" aria-label={t("فیلتر موعد", "Due date filter")}>
              {viewOptions.map((option) => <button key={option.value} type="button" role="tab" aria-selected={view === option.value} onClick={() => setView(option.value)}>{option.label}</button>)}
            </div>
            <div className="mw-source-tabs" role="tablist" aria-label={t("منبع وظایف", "Task source")}>
              {sourceOptions.map((option) => <button key={option.value} type="button" role="tab" aria-selected={source === option.value} onClick={() => setSource(option.value)}>{option.label}<span>{option.count ?? "—"}</span></button>)}
            </div>
          </div>

          {items.isPending ? <div className="mw-loading-list" role="status" aria-label={t("در حال بارگذاری کارها", "Loading work items")}>{Array.from({ length: 6 }, (_, index) => <div className="mw-task-skeleton" key={index}><span /><div><i /><i /><i /></div></div>)}</div> : items.isError ? <div className="mw-empty-inline">{t("فهرست کارها بارگذاری نشد. دوباره تلاش کن.", "Your work list could not be loaded. Please retry.")}</div> : visibleItems.length === 0 ? <div className="mw-empty-state"><span className="mw-empty-icon"><CheckCircle2 size={24} /></span><h3>{t("کاری برای نمایش نیست", "Nothing to show here")}</h3><p>{search ? t("عبارت جست‌وجو را تغییر بده یا فیلترها را پاک کن.", "Try another search or clear the filters.") : t("می‌توانی یک وظیفه جدید بسازی یا نمای دیگری را انتخاب کنی.", "Create a task or switch to another view.")}</p><div className="mw-empty-actions"><Link href="/tasks?new=1" className="mw-btn mw-btn-primary"><Plus size={14} />{t("وظیفه جدید", "New task")}</Link></div></div> : (
            <>
              {layoutMode === "list" && <div className="mw-v18-table-wrap">
                <div className="mw-v18-table-head"><span>{t("وظیفه", "Task")}</span><span>{t("اولویت", "Priority")}</span><span>{t("موعد", "Due date")}</span><span>{t("پروژه", "Project")}</span><span>{t("مسئول", "Assignee")}</span></div>
                <div className="mw-task-list" aria-live="polite">{visibleItems.map((item) => <TaskRow key={item.id} item={item} locale={typedLocale} timezone={timezone} today={today} onComplete={completeTask} completing={updateTask.isPending} />)}</div>
              </div>}

              {layoutMode === "board" && (boardItems.isPending ? <div className="mw-empty-inline">{t("در حال دریافت برد…", "Loading board…")}</div> : boardItems.isError ? <div className="mw-empty-inline">{t("برد وظایف بارگذاری نشد.", "The task board could not be loaded.")}</div> : <div className="mw-v18-board" aria-label={t("برد وظایف", "Task board")}>
                {boardColumns.map((column) => {
                  const columnItems = visibleBoardItems.filter((item) => item.status === column.status);
                  return <section key={column.status} className="mw-v18-board-column" onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); const id = draggedTaskId || event.dataTransfer.getData("text/plain"); const task = visibleBoardItems.find((item) => item.id === id); setDraggedTaskId(null); if (task && task.status !== column.status) updateTask.mutate({ id: task.id, status: column.status }); }}>
                    <header><span className={`mw-v18-board-dot ${column.status}`} /><strong>{column.label}</strong><small>{columnItems.length}</small></header>
                    {columnItems.map((item) => <article key={item.id} className="mw-v18-board-card" draggable={!updateTask.isPending} onDragStart={(event) => { setDraggedTaskId(item.id); event.dataTransfer.setData("text/plain", item.id); event.dataTransfer.effectAllowed = "move"; }} onDragEnd={() => setDraggedTaskId(null)}><strong>{item.title}</strong><small>{item.project?.name ?? item.workspace.name}</small><div><span className={`mw-priority-label is-${item.priority}`}>{item.priority}</span><span>{item.dueAt ? formatDate(item.dueAt, typedLocale, timezone) : t("بدون موعد", "No due date")}</span></div></article>)}
                    {columnItems.length === 0 && <p className="mw-v18-board-empty">{t("وظیفه‌ای نیست", "No tasks")}</p>}
                  </section>;
                })}
              </div>)}

              {layoutMode === "timeline" && <div className="mw-v18-timeline">{timelineGroups.map(([date, group]) => <section key={date} className="mw-v18-timeline-group"><header><span className="mw-v18-timeline-marker" /><strong>{date === "unscheduled" ? t("زمان‌بندی‌نشده", "Unscheduled") : date === today ? t("امروز", "Today") : formatDateLabel(date, { weekday: "short", month: "short", day: "numeric" }, typedLocale)}</strong><small>{group.length} {t("وظیفه", "tasks")}</small></header>{group.map((item) => <TaskRow key={item.id} item={item} locale={typedLocale} timezone={timezone} today={today} onComplete={completeTask} completing={updateTask.isPending} />)}</section>)}</div>}
            </>
          )}

          {!items.isPending && visibleItems.length > 0 && <div className="mw-list-footer"><span>{items.data?.meta && items.data.meta.total > visibleItems.length && view === "all" ? t(`نمایش ${visibleItems.length} مورد از ${items.data.meta.total} وظیفه`, `Showing ${visibleItems.length} of ${items.data.meta.total} tasks`) : t("نمایش وظایف باز در محدوده دسترسی تو", "Showing open tasks within your access scope")}</span><Link href="/tasks">{t("مدیریت همه وظایف", "Manage all tasks")}<ArrowUpRight size={13} /></Link></div>}
          {(items.data?.meta?.totalPages ?? 1) > 1 && <div className="mw-pagination"><span>{t(`صفحه ${page} از ${items.data?.meta?.totalPages ?? 1}`, `Page ${page} of ${items.data?.meta?.totalPages ?? 1}`)}</span><div><button type="button" disabled={page <= 1 || items.isFetching} onClick={() => setPage((value) => Math.max(1, value - 1))}>{t("قبلی", "Previous")}</button><button type="button" disabled={page >= (items.data?.meta?.totalPages ?? 1) || items.isFetching} onClick={() => setPage((value) => value + 1)}>{t("بعدی", "Next")}</button></div></div>}
          {updateTask.isError && <div className="mw-action-error" role="alert">{updateTask.error.message || t("تغییر وضعیت وظیفه انجام نشد.", "Could not update the task.")}</div>}
        </div>

        <div className="mw-v20-bottom-grid">
        <aside className="mw-planner-panel mw-v18-planner-panel">
          <div className="mw-v18-planner-heading"><span className="mw-planner-icon"><Sparkles size={18} /></span><div><h2>{t("AI Planner", "AI Planner")}</h2><p>{t("برنامه‌ریزی با توجه به ظرفیت واقعی.", "Plan around your real capacity.")}</p></div></div>
          <div className="mw-v18-planner-message"><strong>{t("برنامه‌ای بساز که واقعاً قابل اجرا باشد.", "Build a plan you can actually follow.")}</strong><p>{t("NEXORA موعدها، زمان تخمینی، ظرفیت و بلوک‌های موجود را بررسی می‌کند.", "NEXORA considers deadlines, estimates, availability and existing time blocks.")}</p></div>
          <div className="mw-planner-facts"><div><span><Clock3 size={13} />{t("زمان تخمینی کارهای باز", "Estimated open work")}</span><strong>{stats ? minutesLabel(stats.estimatedMinutes, fa) : "—"}</strong></div><div><span><CalendarDays size={13} />{t("موعدهای ۷ روز آینده", "Due in next 7 days")}</span><strong>{stats?.dueNext7Days ?? "—"}</strong></div><div><span><Layers3 size={13} />{t("فضاهای کاری", "Workspaces")}</span><strong>{overview.data?.workspaces.total ?? "—"}</strong></div></div>
          <div className="mw-planner-footnote"><CheckCircle2 size={13} />{t("هیچ تغییری بدون تأیید تو اعمال نمی‌شود.", "Nothing changes until you approve it.")}</div>
          <label className="mw-horizon-select mw-v20-horizon-select"><span>{t("بازه برنامه‌ریزی", "Planning horizon")}</span><select value={horizon} onChange={(event) => setHorizon(Number(event.target.value))}><option value={7}>7 {t("روز", "days")}</option><option value={14}>14 {t("روز", "days")}</option><option value={30}>30 {t("روز", "days")}</option></select></label>
          <button type="button" className="mw-planner-refresh" onClick={createPlan} disabled={propose.isPending || proposeReschedule.isPending}>{propose.isPending ? <Loader2 size={15} className="animate-spin" /> : <Sparkles size={15} />}{t("ساخت برنامه هوشمند", "Generate smart plan")}</button>
          <button type="button" className="mw-planner-refresh" onClick={createRecoveryPlan} disabled={propose.isPending || proposeReschedule.isPending}>{proposeReschedule.isPending ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />}{t("بازیابی کارهای عقب‌افتاده", "Recover missed work")}</button>
          <Link href="/calendar" className="mw-v18-calendar-link"><CalendarDays size={14} />{t("مشاهده تقویم", "Open calendar")}<ArrowUpRight size={13} /></Link>
        </aside>
        <section className="mw-v20-upcoming-panel">
          <div className="mw-v20-upcoming-heading"><div><h2>{t("کارهای پیش‌رو", "Upcoming")}</h2><p>{t("موعدهای نزدیک و برنامه‌های بعدی", "Your next deadlines and scheduled work")}</p></div><Link href="/calendar">{t("تقویم", "Calendar")} <ArrowUpRight size={13} /></Link></div>
          <div className="mw-v20-upcoming-summary"><div><strong>{upcomingTodayCount}</strong><span>{t("امروز", "today")}</span></div><div><strong>{upcomingWeekCount}</strong><span>{t("این هفته", "this week")}</span></div></div>
          <div className="mw-v20-upcoming-list">
            {upcomingItems.length ? upcomingItems.map((item) => {
              const date = item.dueAt ?? item.upcomingBlocks?.[0]?.startsAt ?? null;
              return <Link key={item.id} href={`/tasks?q=${encodeURIComponent(item.title)}`} className="mw-v20-upcoming-row"><span className={`mw-v20-upcoming-dot is-${item.priority}`} /><span><strong>{item.title}</strong><small>{date ? formatDate(date, typedLocale, timezone) : t("زمان‌بندی شده", "Scheduled")}</small></span><em>{item.priority}</em></Link>;
            }) : <p className="mw-v20-upcoming-empty">{t("کار پیش‌رویی برای نمایش وجود ندارد.", "No upcoming work to show.")}</p>}
          </div>
        </section>
        </div>
      </section>

      {plan && <PlanProposal plan={plan} selectedScenario={activeScenarioId} onSelectScenario={setSelectedScenario} onClose={() => setPlan(null)} onCommit={applyPlan} onReject={rejectPlan} locale={typedLocale} timezone={timezone} committing={commit.isPending} rejecting={reject.isPending} />}
      {(commit.isError || reject.isError) && <div className="mw-action-error" role="alert">{commit.error?.message ?? reject.error?.message ?? t("عملیات انجام نشد. یک پیشنهاد تازه بساز.", "The action failed. Generate a fresh proposal and try again.")}</div>}
    </div>
  );
}
