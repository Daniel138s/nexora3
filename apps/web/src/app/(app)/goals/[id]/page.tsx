"use client";

import { ArrowLeft, Flag, Pencil, Plus, Sparkles } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { GoalFormDialog } from "@/components/goals/goal-form-dialog";
import { KeyResultFormDialog } from "@/components/goals/key-result-form-dialog";
import { GOAL_STATUS_LABEL, HEALTH } from "@/components/goals/goal-health";
import { MilestoneFormDialog } from "@/components/goals/milestone-form-dialog";
import { KeyResultProgressDialog } from "@/components/goals/key-result-progress-dialog";
import { ReplanDialog } from "@/components/goals/replan-dialog";
import { QuickAdd } from "@/components/tasks/quick-add";
import { TaskFormDialog, type TaskDefaults } from "@/components/tasks/task-form-dialog";
import { TaskItem } from "@/components/tasks/task-item";
import { ConfirmDialog } from "@/components/ui/dialog";
import { ErrorState, LoadingBlock } from "@/components/ui/feedback";
import { ActionMenu } from "@/components/ui/menu";
import { Badge, Button, Card, ProgressBar } from "@/components/ui/primitives";
import { useToast } from "@/components/ui/toast";
import { useDeleteGoal, useDeleteKeyResult, useDeleteMilestone, useGoal, useUpdateGoal, useUpdateMilestone } from "@/features/goals/queries";
import { useTasks } from "@/features/tasks/queries";
import type { KeyResult, Milestone, Task } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/auth-context";
import { useWorkspace } from "@/components/workspace/workspace-provider";
import { formatDue, formatShortDate } from "@/lib/format";
import { useLanguage } from "@/components/i18n/language-provider";

const MILESTONE_TONE = { pending: "neutral", in_progress: "brand", done: "ok" } as const;
const MILESTONE_LABEL = { pending: "Not started", in_progress: "In progress", done: "Done" } as const;

export default function GoalDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { user } = useAuth();
  const { t, locale } = useLanguage();
  const timezone = user?.timezone ?? "UTC";
  const toast = useToast();

  const goal = useGoal(id);
  const tasks = useTasks({ goalId: id, pageSize: 100, sort: "dueAt", order: "asc" });
  const updateGoal = useUpdateGoal();
  const deleteGoal = useDeleteGoal();
  const updateMilestone = useUpdateMilestone(id);
  const deleteMilestone = useDeleteMilestone(id);
  const deleteKeyResult = useDeleteKeyResult(id);

  const [editingGoal, setEditingGoal] = useState(false);
  const [confirmDeleteGoal, setConfirmDeleteGoal] = useState(false);
  const [replanOpen, setReplanOpen] = useState(false);
  const [milestoneDialog, setMilestoneDialog] = useState<{ open: boolean; milestone: Milestone | null }>({ open: false, milestone: null });
  const [deletingMilestone, setDeletingMilestone] = useState<Milestone | null>(null);
  const [keyResultDialog, setKeyResultDialog] = useState<{ open: boolean; keyResult: KeyResult | null }>({ open: false, keyResult: null });
  const [deletingKeyResult, setDeletingKeyResult] = useState<KeyResult | null>(null);
  const [updatingKeyResult, setUpdatingKeyResult] = useState<KeyResult | null>(null);
  const [taskDialog, setTaskDialog] = useState<{ open: boolean; task: Task | null; defaults?: TaskDefaults }>({ open: false, task: null });

  const grouped = useMemo(() => {
    const map = new Map<string | null, Task[]>();
    for (const task of tasks.data?.items ?? []) {
      const key = task.milestoneId;
      map.set(key, [...(map.get(key) ?? []), task]);
    }
    return map;
  }, [tasks.data]);

  if (goal.isPending) return <LoadingBlock />;
  if (goal.isError) return <ErrorState error={goal.error} onRetry={() => void goal.refetch()} />;

  const g = goal.data;
  const p = g.progress;
  const health = HEALTH[p?.health ?? "no_deadline"];
  const openTasks = (tasks.data?.items ?? []).filter((t) => t.status === "todo" || t.status === "in_progress");
  const canEditGoal = g.permissions.canEdit;
  const canReplan = canEditGoal && g.status === "active" && g.deadline !== null && openTasks.length > 0;

  const setStatus = (status: "active" | "paused" | "completed" | "abandoned", message: string) =>
    updateGoal.mutate({ id, status }, { onSuccess: () => toast.success(message), onError: (e) => toast.error(e) });

  const setMilestoneStatus = (m: Milestone, status: Milestone["status"]) =>
    updateMilestone.mutate({ id: m.id, status }, { onError: (e) => toast.error(e) });

  const unassigned = grouped.get(null) ?? [];

  return (
    <div className="goal-detail-page mx-auto max-w-4xl space-y-5">
      <Link href="/goals" className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-ink"><ArrowLeft size={14} />{t("هدف‌ها", "Goals")}</Link>

      <Card className="p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              {g.status === "active" ? <Badge tone={health.tone}>{t(health.label === "On track" ? "طبق برنامه" : health.label === "At risk" ? "در معرض خطر" : health.label === "Overdue" ? "عقب‌افتاده" : health.label === "Completed" ? "تکمیل‌شده" : "بدون مهلت", health.label)}</Badge> : <Badge>{t(GOAL_STATUS_LABEL[g.status] === "Active" ? "فعال" : GOAL_STATUS_LABEL[g.status] === "Paused" ? "متوقف" : GOAL_STATUS_LABEL[g.status] === "Completed" ? "تکمیل‌شده" : "رهاشده", GOAL_STATUS_LABEL[g.status])}</Badge>}
              <Badge>{t(g.level === "personal" ? "شخصی" : g.level === "team" ? "تیمی" : "سازمانی", g.level)}</Badge>
              <Badge>{t(({ weekly: "هفتگی", monthly: "ماهانه", quarterly: "سه‌ماهه", yearly: "سالانه", custom: "سفارشی" } as const)[g.period], g.period)}</Badge>
              <span className="text-xs text-muted">{formatDue(g.deadline, timezone, locale)}</span>
            </div>
            <h1 className="mt-2 text-2xl font-bold">{g.title}</h1>
            {g.description && <p className="mt-2 text-sm text-muted">{g.description}</p>}
          </div>
          <div className="flex items-center gap-2">
            {canReplan && <Button variant="secondary" onClick={() => setReplanOpen(true)}><Sparkles size={16} /> {t("برنامه‌ریزی دوباره", "Re-plan")}</Button>}
            {canEditGoal && <Button variant="secondary" onClick={() => setEditingGoal(true)}><Pencil size={15} /> {t("ویرایش", "Edit")}</Button>}
            {canEditGoal && <ActionMenu
              items={[
                { label: t("علامت‌گذاری به‌عنوان تکمیل‌شده", "Mark as completed"), onSelect: () => setStatus("completed", t("هدف با موفقیت تکمیل شد.", "Goal completed. Well done!")), hidden: g.status === "completed" },
                { label: t("توقف هدف", "Pause goal"), onSelect: () => setStatus("paused", t("هدف متوقف شد", "Goal paused")), hidden: g.status !== "active" },
                { label: t("فعال‌سازی دوباره", "Resume goal"), onSelect: () => setStatus("active", t("هدف دوباره فعال شد", "Goal is active again")), hidden: g.status === "active" },
                { label: t("رها کردن هدف", "Abandon goal"), onSelect: () => setStatus("abandoned", t("هدف رها شد", "Goal abandoned")), hidden: g.status === "abandoned" || g.status === "completed" },
                { label: t("حذف", "Delete"), danger: true, onSelect: () => setConfirmDeleteGoal(true) },
              ]}
            />}
          </div>
        </div>

        <div className="mt-5 flex items-center gap-3">
          <ProgressBar value={p?.percent ?? 0} className="flex-1" />
          <span className="text-sm font-bold">{p?.percent ?? 0}%</span>
        </div>
        <dl className="mt-4 grid grid-cols-2 gap-4 text-sm sm:grid-cols-5">
          <Stat label={t("وظایف انجام‌شده", "Tasks done")} value={p ? `${p.tasksDone}/${p.tasksTotal}` : "0/0"} />
          <Stat label={t("نتایج محقق‌شده", "Key Results achieved")} value={p ? `${p.keyResultsAchieved}/${p.keyResultsTotal}` : "0/0"} />
          <Stat label={t("نقاط عطف", "Milestones")} value={p ? `${p.milestonesDone}/${p.milestonesTotal}` : "0/0"} />
          <Stat label={t("وظایف عقب‌افتاده", "Overdue tasks")} value={String(p?.overdueTasks ?? 0)} tone={p && p.overdueTasks > 0 ? "bad" : undefined} />
          <Stat label={t("مهلت نهایی", "Deadline")} value={g.deadline ? formatShortDate(g.deadline, timezone, locale) : t("بدون مهلت", "None")} />
        </dl>
        {(g.successCriteria || g.blockers) && (
          <div className="mt-5 grid gap-4 border-t border-line pt-4 text-sm sm:grid-cols-2">
            {g.successCriteria && <div><p className="text-xs font-semibold text-muted">{t("معیار موفقیت", "Success looks like")}</p><p className="mt-1">{g.successCriteria}</p></div>}
            {g.blockers && <div><p className="text-xs font-semibold text-muted">{t("موانع احتمالی", "Possible blockers")}</p><p className="mt-1">{g.blockers}</p></div>}
          </div>
        )}
      </Card>

      <section className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div><h2 className="text-base font-bold">{t("نتایج کلیدی (OKR)", "Key Results (OKR)")}</h2><p className="mt-1 text-xs text-muted">{t("پیشرفت هدف از معیارهای قابل‌اندازه‌گیری و وزن هر نتیجه محاسبه می‌شود.", "Goal progress is based on measurable outcomes and their relative weights.")}</p></div>
          {canEditGoal && <Button variant="secondary" onClick={() => setKeyResultDialog({ open: true, keyResult: null })}><Plus size={16} /> {t("افزودن نتیجه", "Add Key Result")}</Button>}
        </div>
        {g.keyResults.length === 0 ? (
          <Card className="border-dashed p-5 text-sm text-muted">{t("برای اندازه‌گیری واقعی پیشرفت، حداقل یک نتیجه کلیدی تعریف کن. تا آن زمان پیشرفت از وظایف و نقاط عطف محاسبه می‌شود.", "Define at least one measurable Key Result to track outcome-based progress. Until then, progress falls back to tasks and milestones.")}</Card>
        ) : g.keyResults.map((kr) => (
          <Card key={kr.id} className="p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><h3 className="text-sm font-semibold">{kr.title}</h3><Badge tone={kr.progressPercent >= 100 ? "ok" : kr.progressPercent >= 60 ? "brand" : "warn"}>{kr.progressPercent}%</Badge></div>{kr.description && <p className="mt-1 text-xs text-muted">{kr.description}</p>}</div>
              {canEditGoal && <div className="flex items-center gap-2"><Button variant="secondary" className="min-h-8 px-2.5 py-1.5 text-xs" onClick={() => setUpdatingKeyResult(kr)}>{t("ثبت پیشرفت", "Update progress")}</Button><ActionMenu items={[{ label: t("ویرایش جزئیات", "Edit details"), onSelect: () => setKeyResultDialog({ open: true, keyResult: kr }) }, { label: t("حذف", "Delete"), danger: true, onSelect: () => setDeletingKeyResult(kr) }]} /></div>}
            </div>
            <ProgressBar value={kr.progressPercent} className="mt-3 h-1.5" />
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted"><span>{t("مقدار فعلی", "Current")}: <strong className="text-ink">{kr.currentValue} {kr.unit}</strong></span><span>{t("هدف", "Target")}: <strong className="text-ink">{kr.targetValue} {kr.unit}</strong></span><span>{t("وزن", "Weight")}: {kr.weight}</span></div>
            {kr.history && kr.history.length > 0 && <div className="mt-3 border-t border-line pt-2"><p className="text-[11px] font-semibold text-muted">{t("تاریخچه اندازه‌گیری", "Measurement history")}</p><ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1">{kr.history.slice(0, 4).map((entry) => <li key={entry.id} className="text-[11px] text-muted">{formatShortDate(entry.createdAt, timezone, locale)} · {entry.value} {kr.unit} ({entry.progressPercent}%)</li>)}</ul></div>}
          </Card>
        ))}
      </section>

      {g.progressHistory.length > 0 && <Card className="p-5"><h2 className="text-sm font-semibold">{t("روند پیشرفت هدف", "Goal progress history")}</h2><ul className="mt-3 space-y-2">{g.progressHistory.slice(0, 8).map((entry) => <li key={entry.id} className="flex items-center justify-between gap-3 text-xs"><span className="text-muted">{formatShortDate(entry.createdAt, timezone, locale)} · {entry.note ?? entry.source}</span><strong>{entry.progressPercent}%</strong></li>)}</ul></Card>}
      {g.projectLinks.length > 0 && <Card className="p-5"><h2 className="text-sm font-semibold">{t("پروژه‌های مرتبط", "Related projects")}</h2><ul className="mt-3 space-y-2">{g.projectLinks.map(({ project }) => <li key={project.id} className="flex items-center justify-between text-sm"><span>{project.name}</span><Badge>{project.status}</Badge></li>)}</ul></Card>}
      {g.children.length > 0 && <Card className="p-5"><h2 className="text-sm font-semibold">{t("اهداف زیرمجموعه", "Child goals")}</h2><ul className="mt-3 space-y-2">{g.children.map((child) => <li key={child.id} className="flex items-center justify-between gap-3 text-sm"><Link href={`/goals/${child.id}`} className="text-brand-700 hover:underline">{child.title}</Link><span className="text-xs text-muted">{child.period} · {child.status}</span></li>)}</ul></Card>}

      <div className="flex items-center justify-between">
        <h2 className="text-base font-bold">{t("نقاط عطف", "Milestones")}</h2>
        {canEditGoal && <Button variant="secondary" onClick={() => setMilestoneDialog({ open: true, milestone: null })}><Plus size={16} /> {t("افزودن نقطهٔ عطف", "Add milestone")}</Button>}
      </div>

      {tasks.isError && <ErrorState error={tasks.error} onRetry={() => void tasks.refetch()} />}

      {g.milestones.length === 0 && (
        <Card className="border-dashed px-6 py-8 text-center text-sm text-muted">{t("هنوز نقطهٔ عطفی تعریف نشده است. هدف را به چند مرحله تقسیم کن تا پیشرفت قابل‌مشاهده شود.", "No milestones yet. Break this goal into stages to make progress visible.")}</Card>
      )}

      {g.milestones.map((m, index) => {
        const list = grouped.get(m.id) ?? [];
        const done = list.filter((t) => t.status === "done").length;
        const counted = list.filter((t) => t.status !== "cancelled").length;
        return (
          <Card key={m.id} className="p-5">
            <div className="flex items-start gap-3">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-100 text-xs font-bold text-brand-700">{index + 1}</span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-semibold">{m.title}</h3>
                  <Badge tone={MILESTONE_TONE[m.status]}>{t(MILESTONE_LABEL[m.status] === "Not started" ? "شروع‌نشده" : MILESTONE_LABEL[m.status] === "In progress" ? "در حال انجام" : "انجام‌شده", MILESTONE_LABEL[m.status])}</Badge>
                </div>
                <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted">
                  {m.dueDate && <><Flag size={11} /> {formatShortDate(m.dueDate, timezone, locale)} · </>}{t(`${done} از ${counted} وظیفه انجام شده`, `${done} of ${counted} tasks done`)}
                </p>
                {m.description && <p className="mt-1 text-xs text-muted">{m.description}</p>}
              </div>
              {canEditGoal && <ActionMenu
                items={[
                  { label: t("ویرایش", "Edit"), onSelect: () => setMilestoneDialog({ open: true, milestone: m }) },
                  { label: t("شروع اجرا", "Mark in progress"), onSelect: () => setMilestoneStatus(m, "in_progress"), hidden: m.status === "in_progress" },
                  { label: t("انجام‌شده", "Mark done"), onSelect: () => setMilestoneStatus(m, "done"), hidden: m.status === "done" },
                  { label: t("بازنشانی به شروع‌نشده", "Reset to not started"), onSelect: () => setMilestoneStatus(m, "pending"), hidden: m.status === "pending" },
                  { label: t("حذف", "Delete"), danger: true, onSelect: () => setDeletingMilestone(m) },
                ]}
              />}
            </div>
            {list.length > 0 && (
              <ul className="mt-3 divide-y divide-line border-t border-line">
                {list.map((task) => <TaskItem key={task.id} task={task} timezone={timezone} onEdit={(t) => setTaskDialog({ open: true, task: t })} />)}
              </ul>
            )}
            <div className="mt-3"><QuickAdd defaults={{ goalId: id, milestoneId: m.id }} placeholder={t("افزودن وظیفه به این مرحله…", "Add a task to this milestone")} /></div>
          </Card>
        );
      })}

      <Card className="p-5">
        <h3 className="text-sm font-semibold">{t("سایر وظایف این هدف", "Other tasks for this goal")}</h3>
        {unassigned.length > 0 && (
          <ul className="mt-2 divide-y divide-line">
            {unassigned.map((task) => <TaskItem key={task.id} task={task} timezone={timezone} onEdit={(t) => setTaskDialog({ open: true, task: t })} />)}
          </ul>
        )}
        <div className="mt-3"><QuickAdd defaults={{ goalId: id }} placeholder={t("افزودن وظیفه به این هدف…", "Add a task to this goal")} /></div>
      </Card>

      {canEditGoal && <GoalFormDialog open={editingGoal} onClose={() => setEditingGoal(false)} goal={g} />}
      {canEditGoal && <KeyResultFormDialog goalId={id} open={keyResultDialog.open} keyResult={keyResultDialog.keyResult} onClose={() => setKeyResultDialog({ open: false, keyResult: null })} />}
      {canEditGoal && <KeyResultProgressDialog goalId={id} keyResult={updatingKeyResult} open={updatingKeyResult !== null} onClose={() => setUpdatingKeyResult(null)} />}
      {canEditGoal && <MilestoneFormDialog goalId={id} open={milestoneDialog.open} milestone={milestoneDialog.milestone} onClose={() => setMilestoneDialog({ open: false, milestone: null })} />}
      <TaskFormDialog open={taskDialog.open} task={taskDialog.task} {...(taskDialog.defaults ? { defaults: taskDialog.defaults } : {})} onClose={() => setTaskDialog({ open: false, task: null })} />
      <ReplanDialog goalId={id} open={replanOpen} onClose={() => setReplanOpen(false)} tasks={tasks.data?.items ?? []} />

      <ConfirmDialog
        open={confirmDeleteGoal}
        onClose={() => setConfirmDeleteGoal(false)}
        title={t("این هدف حذف شود؟", "Delete this goal?")}
        message={t("هدف و نقاط عطف آن حذف می‌شوند. وظایف باقی می‌مانند و فقط ارتباطشان با هدف برداشته می‌شود.", "The goal and its milestones will be deleted. Its tasks are kept and simply lose the goal link.")}
        pending={deleteGoal.isPending}
        onConfirm={() =>
          deleteGoal.mutate(id, {
            onSuccess: () => {
              toast.success(t("هدف حذف شد", "Goal deleted"));
              router.replace("/goals");
            },
            onError: (e) => toast.error(e),
          })
        }
      />
      <ConfirmDialog
        open={deletingMilestone !== null}
        onClose={() => setDeletingMilestone(null)}
        title={t("این نقطهٔ عطف حذف شود؟", "Delete this milestone?")}
        message={t(`نقطهٔ عطف «${deletingMilestone?.title ?? ""}» حذف می‌شود و وظایف آن باقی می‌مانند.`, `"${deletingMilestone?.title ?? ""}" will be deleted. Its tasks are kept.`)}
        pending={deleteMilestone.isPending}
        onConfirm={() =>
          deletingMilestone &&
          deleteMilestone.mutate(deletingMilestone.id, {
            onSuccess: () => {
              setDeletingMilestone(null);
              toast.success(t("نقطهٔ عطف حذف شد", "Milestone deleted"));
            },
            onError: (e) => toast.error(e),
          })
        }
      />
      <ConfirmDialog
        open={deletingKeyResult !== null}
        onClose={() => setDeletingKeyResult(null)}
        title={t("این نتیجه کلیدی حذف شود؟", "Delete this Key Result?")}
        message={t(`نتیجه «${deletingKeyResult?.title ?? ""}» و تاریخچه اندازه‌گیری آن حذف می‌شود.`, `"${deletingKeyResult?.title ?? ""}" and its measurement history will be deleted.`)}
        pending={deleteKeyResult.isPending}
        onConfirm={() => deletingKeyResult && deleteKeyResult.mutate(deletingKeyResult.id, { onSuccess: () => { setDeletingKeyResult(null); toast.success(t("نتیجه کلیدی حذف شد", "Key Result deleted")); }, onError: (e) => toast.error(e) })}
      />
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: "bad" }) {
  return (
    <div>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className={tone === "bad" ? "text-lg font-bold text-bad" : "text-lg font-bold"}>{value}</dd>
    </div>
  );
}
