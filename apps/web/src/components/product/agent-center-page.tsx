"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  Activity,
  Bot,
  CalendarClock,
  Check,
  CheckCircle2,
  CircleAlert,
  Clock3,
  LoaderCircle,
  ListChecks,
  MessageSquareText,
  Play,
  Send,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  StopCircle,
  X,
} from "lucide-react";
import {
  useAgentRun,
  useAgentRuns,
  useApproveAction,
  useCancelAgentRun,
  useCreateAgentRun,
  useRejectAction,
  useReplyAgentRun,
} from "@/features/ai/queries";
import type { AgentRun, AgentRunStatus, AgentRunStep, PendingAction } from "@/lib/api/types";
import { useLanguage } from "@/components/i18n/language-provider";
import { useWorkspace } from "@/components/workspace/workspace-provider";
import { useAuth } from "@/lib/auth/auth-context";
import { Badge, Button, Card, EmptyState } from "@/components/ui/primitives";
import { ErrorState, LoadingBlock, PageHeader } from "@/components/ui/feedback";

function statusTone(status: AgentRunStatus): "ok" | "warn" | "bad" | "brand" | "neutral" {
  if (status === "completed") return "ok";
  if (status === "waiting_approval" || status === "waiting_input") return "warn";
  if (status === "failed") return "bad";
  if (status === "running") return "brand";
  return "neutral";
}

function stepTone(step: AgentRunStep): "ok" | "warn" | "bad" | "brand" | "neutral" {
  if (step.status === "failed") return "bad";
  if (step.status === "waiting_approval" || step.status === "waiting_input") return "warn";
  if (step.status === "completed") return "ok";
  return "neutral";
}

function actionRows(args: unknown, preview?: PendingAction["preview"], localeTag = "en-US", timezone = "UTC"): Array<[string, string]> {
  const rows: Array<[string, string]> = [];
  const formatTime = (value: unknown) => typeof value === "string"
    ? new Intl.DateTimeFormat(localeTag, { dateStyle: "medium", timeStyle: "short", timeZone: timezone }).format(new Date(value))
    : "Time not set";
  if (preview?.kind === "my_work_schedule") {
    rows.push(["Scenario", preview.scenarioTitle ?? preview.scenarioId]);
    if (!preview.available) rows.push(["Schedule preview", "Unavailable — generate a fresh proposal"]);
    rows.push(["Schedule blocks", String(preview.totalBlocks ?? preview.blocks?.length ?? 0)]);
    if (preview.taskSummary) rows.push(["Personal / team tasks", `${preview.taskSummary.personal ?? 0} / ${preview.taskSummary.team ?? 0}`]);
    if (preview.rescheduling) {
      rows.push(["Recovery analysis", `${preview.rescheduling.missedBlocks ?? 0} missed blocks · ${preview.rescheduling.overdueTasks ?? 0} overdue tasks · ${preview.rescheduling.tasksRecoverableInHorizon ?? 0} recoverable · ${preview.rescheduling.elapsedBlocksMarkedMissed ?? 0} newly marked missed`]);
      const firstRecovery = preview.rescheduling.taskActions?.[0];
      if (firstRecovery) rows.push(["Recovery action", `${firstRecovery.title}: ${firstRecovery.explanation}`]);
    }
    (preview.blocks ?? []).slice(0, 4).forEach((block, index) => {
      const workspace = block.workspaceName ? ` · ${block.workspaceName}` : "";
      rows.push([`Block ${index + 1}`, `${block.title} · ${formatTime(block.startsAt)} – ${formatTime(block.endsAt)}${workspace}`]);
    });
    if ((preview.totalBlocks ?? 0) > 4) rows.push(["Additional blocks", String((preview.totalBlocks ?? 0) - 4)]);
    if ((preview.totalUnscheduled ?? 0) > 0) {
      const first = preview.unscheduled?.[0];
      rows.push(["Unscheduled", `${preview.totalUnscheduled}${first ? ` · ${first.title}: ${first.reason}` : " task(s)"}`]);
    }
  }
  if (args && typeof args === "object" && !Array.isArray(args)) {
    const record = args as Record<string, unknown>;
    if (!preview && Array.isArray(record.blocks)) {
      record.blocks.slice(0, 4).forEach((block, index) => {
        if (!block || typeof block !== "object" || Array.isArray(block)) return;
        const item = block as Record<string, unknown>;
        const title = typeof item.title === "string" ? item.title : typeof item.taskId === "string" ? `Task ${item.taskId}` : "Calendar block";
        rows.push([`Block ${index + 1}`, `${title} · ${formatTime(item.startsAt)} – ${formatTime(item.endsAt)}`]);
      });
      if (record.blocks.length > 4) rows.push(["Additional blocks", String(record.blocks.length - 4)]);
    }
    for (const [key, value] of Object.entries(record)) {
      if (key === "blocks" || (preview?.kind === "my_work_schedule" && (key === "proposalId" || key === "scenarioId"))) continue;
      const label = key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]/g, " ");
      let rendered = typeof value === "string" ? value : value === null ? "—" : typeof value === "object" ? JSON.stringify(value) : String(value);
      if (rendered.length > 180) rendered = `${rendered.slice(0, 177)}…`;
      rows.push([label, rendered]);
    }
  }
  return rows.slice(0, 8);
}

export function AgentCenterPage() {
  const { t, locale } = useLanguage();
  const { user } = useAuth();
  const { activeWorkspace } = useWorkspace();
  const timezone = user?.timezone ?? "UTC";
  const previousWorkspaceId = useRef(activeWorkspace?.id ?? null);
  const [objective, setObjective] = useState("");
  const [clarification, setClarification] = useState("");
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<{ kind: "success" | "error" | "info"; message: string } | null>(null);
  const runs = useAgentRuns();
  const runQuery = useAgentRun(selectedRunId);
  const createRun = useCreateAgentRun();
  const cancelRun = useCancelAgentRun();
  const approveAction = useApproveAction();
  const rejectAction = useRejectAction();
  const replyAgentRun = useReplyAgentRun();

  useEffect(() => {
    const nextWorkspaceId = activeWorkspace?.id ?? null;
    if (previousWorkspaceId.current !== nextWorkspaceId) {
      previousWorkspaceId.current = nextWorkspaceId;
      setSelectedRunId(null);
    }
  }, [activeWorkspace?.id]);

  useEffect(() => {
    if (!selectedRunId && runs.data?.[0]) setSelectedRunId(runs.data[0].id);
  }, [selectedRunId, runs.data]);

  useEffect(() => {
    setClarification("");
  }, [selectedRunId]);

  const selectedRun = runQuery.data ?? runs.data?.find((run) => run.id === selectedRunId) ?? null;
  const activeRuns = useMemo(() => (runs.data ?? []).filter((run) => run.status === "queued" || run.status === "running" || run.status === "waiting_approval" || run.status === "waiting_input"), [runs.data]);
  const localeTag = locale === "fa" ? "fa-IR" : "en-US";

  const statusLabel = (status: AgentRunStatus) => {
    const labels: Record<AgentRunStatus, [string, string]> = {
      queued: ["در صف اجرا", "Queued"],
      running: ["در حال اجرا", "Running"],
      waiting_approval: ["منتظر تأیید", "Waiting for approval"],
      waiting_input: ["منتظر پاسخ شما", "Waiting for your input"],
      completed: ["تکمیل‌شده", "Completed"],
      failed: ["ناموفق", "Failed"],
      cancelled: ["لغوشده", "Cancelled"],
    };
    const pair = labels[status];
    return t(pair[0], pair[1]);
  };

  const formatDate = (value: string) => new Intl.DateTimeFormat(localeTag, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value));

  async function submitMission(event: FormEvent) {
    event.preventDefault();
    const value = objective.trim();
    if (!value) return;
    setActionFeedback(null);
    try {
      const run = await createRun.mutateAsync(value);
      setSelectedRunId(run.id);
      setObjective("");
    } catch (error) {
      setActionFeedback({ kind: "error", message: error instanceof Error ? error.message : t("ساخت مأموریت انجام نشد.", "Could not start this mission.") });
    }
  }

  async function resolveAction(action: PendingAction, mode: "approve" | "reject") {
    setActionFeedback(null);
    try {
      if (mode === "approve") {
        const result = await approveAction.mutateAsync(action.id);
        await runQuery.refetch();
        if (result.status === "executed") {
          setActionFeedback({ kind: "success", message: t("تغییر با موفقیت اجرا شد؛ مأموریت ادامه پیدا می‌کند.", "The change was applied successfully; the mission will continue.") });
        } else if (result.status === "failed") {
          setActionFeedback({ kind: "error", message: t("تغییر اجرا نشد؛ عامل نتیجه ناموفق را دریافت می‌کند و ادامه می‌دهد.", "The change failed; the agent will continue with the failed result.") });
        } else {
          setActionFeedback({ kind: "info", message: t("تأیید دریافت شد؛ وضعیت اجرای تغییر هنوز نهایی نیست.", "Approval was received; execution has not reached a final status yet.") });
        }
      } else {
        await rejectAction.mutateAsync(action.id);
        await runQuery.refetch();
        setActionFeedback({ kind: "info", message: t("تغییر پیشنهادی رد شد و اعمال نشد.", "The proposed change was rejected and was not applied.") });
      }
    } catch (error) {
      setActionFeedback({ kind: "error", message: error instanceof Error ? error.message : t("عملیات انجام نشد.", "The action could not be completed.") });
    }
  }

  async function submitClarification(event: FormEvent) {
    event.preventDefault();
    const message = clarification.trim();
    if (!message || !selectedRunId) return;
    setActionFeedback(null);
    try {
      await replyAgentRun.mutateAsync({ id: selectedRunId, message });
      setClarification("");
      await Promise.all([runQuery.refetch(), runs.refetch()]);
      setActionFeedback({ kind: "info", message: t("پاسخ دریافت شد؛ مأموریت از همان مرحله ادامه پیدا می‌کند.", "Your answer was received; the mission is resuming from the same checkpoint.") });
    } catch (error) {
      setActionFeedback({ kind: "error", message: error instanceof Error ? error.message : t("ارسال پاسخ انجام نشد.", "Could not submit your response.") });
    }
  }

  async function stopRun(run: AgentRun) {
    try {
      await cancelRun.mutateAsync(run.id);
      await runQuery.refetch();
    } catch (error) {
      setActionFeedback({ kind: "error", message: error instanceof Error ? error.message : t("لغو مأموریت انجام نشد.", "Could not cancel this mission.") });
    }
  }

  const pendingActions = (selectedRun?.actions ?? []).filter((action) => action.status === "pending" || action.status === "executing");
  const steps = selectedRun?.steps ?? [];
  const latestPlanStep = [...steps].reverse().find((step) => step.kind === "plan") ?? null;
  const planPayload = latestPlanStep?.payload && typeof latestPlanStep.payload === "object" && !Array.isArray(latestPlanStep.payload)
    ? latestPlanStep.payload as { summary?: unknown; steps?: unknown; version?: unknown }
    : null;
  const planItems = Array.isArray(planPayload?.steps) ? planPayload.steps.flatMap((value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return [];
    const item = value as Record<string, unknown>;
    if (typeof item.id !== "string" || typeof item.title !== "string" || typeof item.kind !== "string") return [];
    return [{
      id: item.id,
      title: item.title,
      kind: item.kind,
      ...(typeof item.description === "string" ? { description: item.description } : {}),
      ...(Array.isArray(item.dependsOn) ? { dependsOn: item.dependsOn.filter((dependency): dependency is string => typeof dependency === "string") } : {}),
    }];
  }) : [];
  const latestIntentStep = steps.find((step) => step.kind === "intent") ?? null;
  const intentPayload = latestIntentStep?.payload && typeof latestIntentStep.payload === "object" && !Array.isArray(latestIntentStep.payload)
    ? latestIntentStep.payload as { domain?: unknown; action?: unknown; operation?: unknown; confidence?: unknown; domains?: unknown; evidence?: unknown; requiresClarification?: unknown }
    : null;
  const intentDomainLabel = (value: unknown) => {
    const labels: Record<string, [string, string]> = {
      task: ["تسک‌ها", "Tasks"], calendar: ["تقویم", "Calendar"], goal: ["اهداف", "Goals"], project: ["پروژه", "Project"],
      team: ["تیم", "Team"], document: ["اسناد", "Documents"], routine: ["روتین", "Routine"], focus: ["تمرکز", "Focus"], mixed: ["چندبخشی", "Multi-domain"], general: ["عمومی", "General"],
    };
    const pair = labels[String(value)] ?? labels.general!;
    return t(pair[0], pair[1]);
  };
  const intentActionLabel = (value: unknown) => {
    const labels: Record<string, [string, string]> = {
      create: ["ایجاد", "Create"], update: ["ویرایش", "Update"], delete: ["حذف", "Delete"], complete: ["تکمیل", "Complete"],
      assign: ["واگذاری", "Assign"], schedule: ["زمان‌بندی", "Schedule"], reschedule: ["بازبرنامه‌ریزی", "Reschedule"], plan: ["برنامه‌ریزی", "Plan"],
      analyze: ["تحلیل", "Analyze"], inspect: ["بررسی", "Inspect"], explain: ["توضیح", "Explain"], unknown: ["نامشخص", "Unclear"],
    };
    const pair = labels[String(value)] ?? labels.unknown!;
    return t(pair[0], pair[1]);
  };
  const latestInputStep = [...steps].reverse().find((step) => step.kind === "input" && step.status === "waiting_input") ?? null;
  const inputPayload = latestInputStep?.payload && typeof latestInputStep.payload === "object" && !Array.isArray(latestInputStep.payload)
    ? latestInputStep.payload as { question?: unknown; why?: unknown }
    : null;
  const inputQuestion = typeof inputPayload?.question === "string" ? inputPayload.question : latestInputStep?.detail ?? "";

  return (
    <div className="agent-v20-page mx-auto max-w-[1580px] space-y-5">
      <PageHeader
        title="Agent Center"
        description={t("یک هدف تعریف کن؛ NEXORA اطلاعات مرتبط را بررسی می‌کند، برنامه مرحله‌ای می‌سازد، در صورت نیاز سؤال می‌پرسد و تغییرات را پس از تأیید اجرا می‌کند.", "Give NEXORA an objective. It inspects relevant data, creates a step-by-step plan, asks when essential information is missing and executes changes after approval.")}
        actions={<Button variant="secondary" onClick={() => document.getElementById("agent-objective")?.focus()}><Bot size={14} />{t("مأموریت جدید", "New mission")}</Button>}
      />

      <Card className="overflow-hidden">
        <div className="grid gap-5 p-5 lg:grid-cols-[minmax(0,1fr)_300px] lg:p-6">
          <form onSubmit={(event) => void submitMission(event)} className="space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-ink"><Sparkles size={17} className="text-brand-600" />{t("یک مأموریت تعریف کن", "Define a mission")}</div>
            <label htmlFor="agent-objective" className="sr-only">{t("هدف مأموریت", "Mission objective")}</label>
            <textarea
              id="agent-objective"
              value={objective}
              onChange={(event) => setObjective(event.target.value)}
              rows={4}
              minLength={8}
              maxLength={2000}
              placeholder={t(
                "مثلاً: وظایف باز من را بررسی کن، کارهای عقب‌افتاده را اولویت‌بندی کن و یک برنامه واقع‌بینانه برای هفته آینده آماده کن.",
                "Example: Review my open tasks, prioritize overdue work, build a realistic plan for next week and prepare the schedule changes for my approval.",
              )}
              className="form-control min-h-28 w-full resize-y rounded-xl border border-line bg-surface px-4 py-3 text-sm leading-6 placeholder:text-faint"
              disabled={createRun.isPending}
            />
            <div className="flex flex-wrap gap-2">
              <button type="button" className="rounded-full border border-line bg-surface px-3 py-1.5 text-[11px] font-medium text-muted transition hover:border-brand-300 hover:text-brand-700" onClick={() => setObjective(t("وظایف باز و موعدهای من را بررسی کن، برنامه واقع‌بینانه هفت روز آینده را بساز و تغییرات تقویم را برای تأیید آماده کن.", "Review my open tasks and deadlines, build a realistic plan for the next seven days and prepare calendar changes for approval."))}>{t("برنامه‌ریزی هفته", "Plan my week")}</button>
              <button type="button" className="rounded-full border border-line bg-surface px-3 py-1.5 text-[11px] font-medium text-muted transition hover:border-brand-300 hover:text-brand-700" onClick={() => setObjective(t("کارهای عقب‌افتاده و مسدودشده را پیدا کن، اولویت‌ها و بده‌بستان‌ها را توضیح بده و پیشنهاد اصلاح برنامه را آماده کن.", "Find overdue and blocked work, explain the priorities and trade-offs, and prepare a revised schedule proposal."))}>{t("بازبرنامه‌ریزی", "Replan overdue work")}</button>
              <button type="button" className="rounded-full border border-line bg-surface px-3 py-1.5 text-[11px] font-medium text-muted transition hover:border-brand-300 hover:text-brand-700" onClick={() => setObjective(t("پروژه فعال من را از نظر موعدها، وابستگی‌ها، موانع و ریسک تحویل بررسی کن و قدم بعدی را مشخص کن.", "Review my active project for deadlines, dependencies, blockers and delivery risks, then identify the next best action."))}>{t("بررسی پروژه", "Review project")}</button>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-muted">{t("مأموریت می‌تواند چند ابزار و چند مرحله داشته باشد. تغییرات فقط پس از تأیید اجرا می‌شوند.", "Missions can use multiple tools and steps. Write actions still require your approval.")}</p>
              <Button type="submit" disabled={objective.trim().length < 8 || createRun.isPending}>
                {createRun.isPending ? <LoaderCircle size={15} className="animate-spin" /> : <Play size={15} />}
                {t("شروع مأموریت", "Start mission")}
              </Button>
            </div>
          </form>
          <div className="rounded-2xl border border-line bg-surface-soft p-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-ink"><ShieldCheck size={17} className="text-ok" />{t("اجرای کنترل‌شده", "Controlled execution")}</div>
            <ul className="mt-3 space-y-2.5 text-xs leading-5 text-muted">
              <li className="flex gap-2"><CheckCircle2 size={14} className="mt-0.5 shrink-0 text-ok" />{t("داده‌ها را از Workspace واقعی می‌خواند.", "Reads live data from your workspace.")}</li>
              <li className="flex gap-2"><CheckCircle2 size={14} className="mt-0.5 shrink-0 text-ok" />{t("برای تصمیم‌های چندمرحله‌ای ابزارها را زنجیره می‌کند.", "Chains tools for multi-step decisions.")}</li>
              <li className="flex gap-2"><CheckCircle2 size={14} className="mt-0.5 shrink-0 text-ok" />{t("نقشه اجرا و سؤال‌های ضروری را در همین صفحه نشان می‌دهد.", "Shows the mission plan and essential clarification in this view.")}</li>
              <li className="flex gap-2"><CheckCircle2 size={14} className="mt-0.5 shrink-0 text-ok" />{t("قبل از هر تغییر، جزئیات را برای تأیید نشان می‌دهد.", "Shows every proposed change for approval.")}</li>
              <li className="flex gap-2"><CheckCircle2 size={14} className="mt-0.5 shrink-0 text-ok" />{t("بعد از تأیید، اجرای مأموریت را ادامه می‌دهد.", "Resumes the mission after approval.")}</li>
            </ul>
            <div className="mt-4 flex items-center justify-between border-t border-line pt-3 text-xs">
              <span className="text-muted">{t("مأموریت‌های فعال", "Active missions")}</span>
              <strong className="tabular-nums text-ink">{activeRuns.length}</strong>
            </div>
          </div>
        </div>
      </Card>

      {actionFeedback && <div role={actionFeedback.kind === "error" ? "alert" : "status"} className={`rounded-xl border px-4 py-3 text-sm ${actionFeedback.kind === "success" ? "border-ok/30 bg-ok/5 text-ok" : actionFeedback.kind === "error" ? "border-bad/30 bg-bad/5 text-bad" : "border-line bg-surface text-muted"}`}>{actionFeedback.message}</div>}
      {runs.isError && <ErrorState error={runs.error} onRetry={() => void runs.refetch()} />}

      <div className="grid items-start gap-5 xl:grid-cols-[340px_minmax(0,1fr)]">
        <Card className="overflow-hidden">
          <div className="flex items-center justify-between border-b border-line px-4 py-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-ink"><Activity size={16} />{t("تاریخچه مأموریت‌ها", "Mission history")}</div>
            <button type="button" onClick={() => void runs.refetch()} className="rounded-lg p-2 text-muted hover:bg-surface-soft hover:text-ink" aria-label={t("به‌روزرسانی", "Refresh missions")}><RefreshCw size={14} /></button>
          </div>
          {runs.isPending ? <LoadingBlock /> : (runs.data ?? []).length === 0 ? <EmptyState>{t("هنوز مأموریتی اجرا نشده است. اولین هدف چندمرحله‌ای را از کادر بالا تعریف کن.", "No missions yet. Start your first multi-step objective above.")}</EmptyState> : (
            <div className="divide-y divide-line">
              {(runs.data ?? []).map((run) => (
                <button key={run.id} type="button" onClick={() => setSelectedRunId(run.id)} className={`block w-full px-4 py-4 text-left transition hover:bg-surface-soft ${run.id === selectedRunId ? "bg-brand-50/60" : "bg-transparent"}`}>
                  <div className="flex items-start justify-between gap-2">
                    <p className="line-clamp-2 text-sm font-semibold leading-5 text-ink">{run.objective}</p>
                    <Badge tone={statusTone(run.status)}>{statusLabel(run.status)}</Badge>
                  </div>
                  <div className="mt-2 flex items-center gap-3 text-[11px] text-muted">
                    <span>{formatDate(run.createdAt)}</span>
                    <span>{run.stepsCount} {t("مرحله", "steps")}</span>
                    {run.actionsCount > 0 && <span>{run.actionsCount} {t("تغییر", "actions")}</span>}
                  </div>
                </button>
              ))}
            </div>
          )}
        </Card>

        <Card className="min-h-[520px] overflow-hidden">
          {!selectedRunId ? <EmptyState>{t("یک مأموریت را شروع کن یا از تاریخچه انتخاب کن تا روند اجرای آن را ببینی.", "Start a mission or select one from history to inspect its execution.")}</EmptyState> : runQuery.isPending && !runQuery.data ? <LoadingBlock label={t("در حال دریافت روند مأموریت…", "Loading mission details…")} /> : runQuery.isError ? <ErrorState error={runQuery.error} onRetry={() => void runQuery.refetch()} /> : selectedRun ? (
            <>
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-5">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2"><Badge tone={statusTone(selectedRun.status)}>{statusLabel(selectedRun.status)}</Badge><span className="text-xs text-muted">{formatDate(selectedRun.createdAt)}</span></div>
                  <h2 className="mt-2 text-base font-semibold leading-6 tracking-tight text-ink">{selectedRun.objective}</h2>
                </div>
                {(selectedRun.status === "queued" || selectedRun.status === "running" || selectedRun.status === "waiting_approval" || selectedRun.status === "waiting_input") && <Button variant="secondary" disabled={cancelRun.isPending} onClick={() => void stopRun(selectedRun)}><StopCircle size={14} />{t("توقف مأموریت", "Cancel mission")}</Button>}
              </div>

              {selectedRun.summary && <div className="border-b border-line bg-surface-soft px-5 py-4"><p className="text-xs font-semibold text-muted">{t("نتیجه فعلی", "Current result")}</p><p className="mt-1 whitespace-pre-wrap text-sm leading-6 text-ink">{selectedRun.summary}</p></div>}
              {selectedRun.error && <div role="alert" className="border-b border-bad/20 bg-bad-soft px-5 py-4 text-sm text-bad">{selectedRun.error}</div>}

              {intentPayload && <section className="border-b border-line px-5 py-4">
                <div className="flex flex-wrap items-center gap-2"><Sparkles size={15} className="text-brand-600" /><h3 className="text-sm font-semibold text-ink">{t("برداشت اولیه از درخواست", "Initial request interpretation")}</h3><Badge tone="neutral">{t("راهنمایی؛ نه مجوز اجرا", "Advisory, not authorization")}</Badge></div>
                <div className="mt-3 flex flex-wrap gap-2"><Badge tone="brand">{intentDomainLabel(intentPayload.domain)}</Badge><Badge tone="neutral">{intentActionLabel(intentPayload.action)}</Badge>{typeof intentPayload.operation === "string" && <Badge tone={intentPayload.operation === "write" || intentPayload.operation === "mixed" ? "warn" : "neutral"}>{intentPayload.operation}</Badge>}</div>
                {Array.isArray(intentPayload.evidence) && intentPayload.evidence.length > 0 && <p className="mt-2 text-[11px] leading-5 text-muted">{t("نشانه‌های تشخیص:", "Signals:")} {intentPayload.evidence.slice(0, 6).filter((value): value is string => typeof value === "string").join(" · ")}</p>}
                {intentPayload.requiresClarification === true && <p className="mt-2 text-xs text-warn">{t("برای اجرای امن این درخواست، یک جزئیات ضروری باید از کاربر پرسیده شود.", "A required detail must be clarified before this request can be safely executed.")}</p>}
              </section>}

              {latestPlanStep && planPayload && <section className="space-y-3 border-b border-line px-5 py-5">
                <div className="flex items-center justify-between gap-3"><h3 className="flex items-center gap-2 text-sm font-semibold text-ink"><ListChecks size={16} />{t("نقشه اجرای مأموریت", "Mission execution plan")}</h3><Badge tone="brand">{t("نسخه", "Version")} {String(planPayload.version ?? 1)}</Badge></div>
                {typeof planPayload.summary === "string" && <p className="text-xs leading-5 text-muted">{planPayload.summary}</p>}
                {planItems.length > 0 && <ol className="space-y-2">
                  {planItems.map((item, index) => <li key={item.id} className="flex gap-3 rounded-xl border border-line bg-surface-soft p-3">
                    <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-surface text-xs font-semibold text-brand-700">{index + 1}</span>
                    <div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><strong className="text-xs text-ink">{item.title}</strong><Badge tone="neutral">{item.kind}</Badge></div>{item.description && <p className="mt-1 text-xs leading-5 text-muted">{item.description}</p>}{item.dependsOn?.length ? <p className="mt-1 text-[10px] text-muted">{t("وابسته به", "Depends on")}: {item.dependsOn.join(", ")}</p> : null}</div>
                  </li>)}
                </ol>}
              </section>}

              {selectedRun.status === "waiting_input" && <section className="space-y-3 border-b border-line bg-warn-soft px-5 py-5">
                <div className="flex items-center gap-2 text-sm font-semibold text-ink"><MessageSquareText size={16} className="text-warn" />{t("برای ادامه به پاسخ تو نیاز دارم", "One clarification is needed")}</div>
                {inputQuestion && <p className="text-sm leading-6 text-ink">{inputQuestion}</p>}
                {typeof inputPayload?.why === "string" && <p className="text-xs leading-5 text-muted">{inputPayload.why}</p>}
                <form onSubmit={(event) => void submitClarification(event)} className="space-y-2">
                  <label htmlFor="agent-clarification" className="sr-only">{t("پاسخ شما", "Your answer")}</label>
                  <textarea id="agent-clarification" value={clarification} onChange={(event) => setClarification(event.target.value)} maxLength={2000} rows={3} placeholder={t("پاسخت را بنویس…", "Write your answer…")} className="form-control min-h-20 w-full resize-y rounded-xl border border-line bg-surface px-4 py-3 text-sm leading-6 placeholder:text-faint" disabled={replyAgentRun.isPending} />
                  <div className="flex justify-end"><Button type="submit" disabled={!clarification.trim() || replyAgentRun.isPending}>{replyAgentRun.isPending ? <LoaderCircle size={14} className="animate-spin" /> : <Send size={14} />}{t("ارسال پاسخ و ادامه", "Send answer & continue")}</Button></div>
                </form>
              </section>}

              {pendingActions.length > 0 && <section className="space-y-3 border-b border-line px-5 py-5">
                <div className="flex items-center gap-2 text-sm font-semibold text-ink"><ShieldCheck size={16} className="text-warn" />{t("تغییرات منتظر تأیید", "Changes awaiting approval")}</div>
                {pendingActions.map((action) => (
                  <article key={action.id} className="rounded-xl border border-line bg-surface-soft p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2"><strong className="text-sm text-ink">{action.summary}</strong><Badge tone={action.status === "executing" ? "brand" : "warn"}>{action.status === "executing" ? t("در حال اجرا", "Executing") : t("نیازمند تأیید", "Needs approval")}</Badge></div>
                    <div className="mt-3 grid gap-2 sm:grid-cols-2">{actionRows(action.args, action.preview, localeTag, timezone).map(([key, value]) => <div key={key} className="min-w-0 rounded-lg bg-surface px-3 py-2"><p className="text-[10px] font-semibold uppercase tracking-wide text-muted">{key}</p><p dir="auto" className="mt-1 break-words text-xs text-ink">{value}</p></div>)}</div>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <Button disabled={approveAction.isPending || rejectAction.isPending || action.status !== "pending"} onClick={() => void resolveAction(action, "approve")}><Check size={14} />{t("تأیید و ادامه", "Approve & continue")}</Button>
                      <Button variant="secondary" disabled={approveAction.isPending || rejectAction.isPending || action.status !== "pending"} onClick={() => void resolveAction(action, "reject")}><X size={14} />{t("رد تغییر", "Reject change")}</Button>
                    </div>
                  </article>
                ))}
              </section>}

              <section className="px-5 py-5">
                <div className="mb-4 flex items-center justify-between gap-3"><h3 className="flex items-center gap-2 text-sm font-semibold text-ink"><Activity size={15} />{t("روند اجرا", "Execution timeline")}</h3><span className="text-xs tabular-nums text-muted">{steps.length} {t("مرحله", "steps")}</span></div>
                {steps.length === 0 ? <EmptyState>{t("هنوز مرحله‌ای ثبت نشده است.", "No execution steps have been recorded yet.")}</EmptyState> : (
                  <ol className="space-y-0">
                    {steps.map((step, index) => (
                      <li key={step.id} className="relative flex gap-3 pb-5 last:pb-0">
                        <div className="relative flex w-7 shrink-0 justify-center"><span className="z-10 mt-0.5 flex h-7 w-7 items-center justify-center rounded-full border border-line bg-surface text-muted">{step.status === "completed" ? <CheckCircle2 size={14} className="text-ok" /> : step.status === "failed" ? <CircleAlert size={14} className="text-bad" /> : step.status === "waiting_approval" ? <ShieldCheck size={14} className="text-warn" /> : step.status === "waiting_input" ? <MessageSquareText size={14} className="text-warn" /> : <Clock3 size={14} />}</span>{index < steps.length - 1 && <span className="absolute top-7 bottom-0 w-px bg-line" />}</div>
                        <div className="min-w-0 flex-1 rounded-xl border border-line bg-surface px-4 py-3">
                          <div className="flex flex-wrap items-center justify-between gap-2"><strong className="text-sm text-ink">{step.title}</strong><Badge tone={stepTone(step)}>{step.status.replace(/_/g, " ")}</Badge></div>
                          {step.detail && <p className="mt-1 whitespace-pre-wrap text-xs leading-5 text-muted">{step.detail}</p>}
                          <p className="mt-2 text-[10px] text-faint">{formatDate(step.createdAt)}</p>
                        </div>
                      </li>
                    ))}
                  </ol>
                )}
              </section>
            </>
          ) : <EmptyState>{t("جزئیات این مأموریت در دسترس نیست.", "Mission details are unavailable.")}</EmptyState>}
        </Card>
      </div>

      <p className="flex items-center gap-2 text-xs leading-5 text-muted"><CalendarClock size={14} />{t("برای اجرای مأموریت‌های صف‌شده، پردازشگر Agent Worker باید در بک‌اند فعال باشد. کلیدهای API فقط در محیط بک‌اند نگهداری می‌شوند.", "Queued missions require the backend Agent Worker to be running. Provider API keys stay on the backend.")}</p>
    </div>
  );
}
