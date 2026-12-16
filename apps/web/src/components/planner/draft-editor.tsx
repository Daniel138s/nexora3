"use client";

import { AlertTriangle, Plus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ConfirmDialog } from "@/components/ui/dialog";
import { BareInput } from "@/components/ui/form";
import { Badge, Button, Card, Input } from "@/components/ui/primitives";
import { useToast } from "@/components/ui/toast";
import { useApplyDraft, useRejectDraft, useSaveDraft } from "@/features/ai/queries";
import { ApiError } from "@/lib/api/client";
import type { Draft, GoalPlan, PlanKeyResult, PlanMilestone, PlanTask } from "@/lib/api/types";
import { formatDuration } from "@/lib/format";
import { useLanguage } from "@/components/i18n/language-provider";

/**
 * Review screen for an AI plan. The user can edit or delete anything; the plan is re-validated by the
 * API on save, and only "Create goal" turns it into real data.
 */
export function DraftEditor({ draft, onClosed }: { draft: Draft; onClosed: () => void }) {
  const router = useRouter();
  const { t } = useLanguage();
  const toast = useToast();
  const save = useSaveDraft();
  const apply = useApplyDraft();
  const reject = useRejectDraft();
  const [plan, setPlan] = useState<GoalPlan>(() => { const value = structuredClone(draft.plan as GoalPlan); return { ...value, keyResults: value.keyResults ?? [] }; });
  const [warnings, setWarnings] = useState<string[]>(draft.warnings);
  const [problems, setProblems] = useState<string[]>([]);
  const [dirty, setDirty] = useState(false);
  const [confirmReject, setConfirmReject] = useState(false);

  const edit = (fn: (p: GoalPlan) => void) => {
    setPlan((current) => {
      const next = structuredClone(current);
      fn(next);
      return next;
    });
    setDirty(true);
  };
  const editMilestone = (mi: number, fn: (m: PlanMilestone) => void) => edit((p) => fn(p.milestones[mi]!));
  const editTask = (mi: number, ti: number, fn: (t: PlanTask) => void) => edit((p) => fn(p.milestones[mi]!.tasks[ti]!));

  const totalTasks = plan.milestones.reduce((n, m) => n + m.tasks.length, 0);
  const totalMinutes = plan.milestones.reduce((n, m) => n + m.tasks.reduce((s, t) => s + (t.estimatedMinutes || 0), 0), 0);
  const keyResults = plan.keyResults ?? [];

  async function persist(): Promise<boolean> {
    setProblems([]);
    try {
      const saved = await save.mutateAsync({ id: draft.id, plan });
      setWarnings(saved.warnings);
      setDirty(false);
      return true;
    } catch (e) {
      setProblems(e instanceof ApiError && e.details?.length ? e.details.map((d) => d.message) : [e instanceof ApiError ? e.message : t("ذخیرهٔ تغییرات انجام نشد.", "Could not save your changes.")]);
      return false;
    }
  }

  async function createGoal() {
    if (dirty && !(await persist())) return;
    try {
      const result = await apply.mutateAsync(draft.id);
      if (result.kind === "goal_plan") {
        toast.success(t(`هدف با ${result.keyResults} نتیجه کلیدی، ${result.milestones} مرحله و ${result.tasks} وظیفه ساخته شد`, `Goal created with ${result.keyResults} Key Results, ${result.milestones} milestones and ${result.tasks} tasks`));
        router.push(`/goals/${result.goalId}`);
      }
    } catch (e) {
      toast.error(e);
    }
  }

  async function discard() {
    try {
      await reject.mutateAsync(draft.id);
      setConfirmReject(false);
      toast.success(t("پیش‌نویس حذف شد", "Draft discarded"));
      onClosed();
    } catch (e) {
      toast.error(e);
    }
  }

  return (
    <div className="space-y-5">
      <Card className="space-y-4 p-5">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="brand">{t("پیش‌نویس؛ هنوز چیزی ذخیره نشده است", "Draft: nothing is saved yet")}</Badge>
          <span className="text-xs text-muted">{keyResults.length} {t("نتیجه کلیدی", "Key Results")} · {plan.milestones.length} {t("مرحله", "milestones")} · {totalTasks} {t("وظیفه", "tasks")} · {formatDuration(totalMinutes)} {t("مجموع زمان", "total")}</span>
        </div>
        <Input label={t("عنوان هدف", "Goal title")} value={plan.title} maxLength={160} onChange={(e) => edit((p) => { p.title = e.target.value; })} />
        <Input label={t("معیار موفقیت", "Success looks like")} value={plan.successCriteria} maxLength={1000} onChange={(e) => edit((p) => { p.successCriteria = e.target.value; })} />
        <div className="max-w-48">
          <Input label={t("مهلت نهایی", "Deadline")} type="date" value={plan.deadline} onChange={(e) => edit((p) => { p.deadline = e.target.value; })} />
        </div>
      </Card>

      {(warnings.length > 0 || problems.length > 0) && (
        <div role="alert" className="space-y-1 rounded-2xl border border-warn/30 bg-warn-soft px-5 py-4 text-sm text-warn">
          {[...problems, ...warnings].map((w) => (
            <p key={w} className="flex items-start gap-2"><AlertTriangle size={15} className="mt-0.5 shrink-0" /> {w}</p>
          ))}
        </div>
      )}

      {(plan.assumptions.length > 0 || plan.uncertainties.length > 0) && (
        <Card className="grid gap-4 p-5 text-sm sm:grid-cols-2">
          {plan.assumptions.length > 0 && (
            <div><p className="text-xs font-semibold text-muted">{t("فرض‌های در نظر گرفته‌شده توسط هوش مصنوعی", "Assumptions the AI made")}</p><ul className="mt-1.5 list-disc space-y-1 pl-4">{plan.assumptions.map((a) => <li key={a}>{a}</li>)}</ul></div>
          )}
          {plan.uncertainties.length > 0 && (
            <div><p className="text-xs font-semibold text-muted">{t("موارد نامطمئن", "Things it was unsure about")}</p><ul className="mt-1.5 list-disc space-y-1 pl-4">{plan.uncertainties.map((a) => <li key={a}>{a}</li>)}</ul></div>
          )}
        </Card>
      )}

      <Card className="space-y-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="text-sm font-bold">{t("نتایج کلیدی و معیارهای موفقیت", "Key Results and success metrics")}</h2><p className="mt-1 text-xs text-muted">{t("پیشرفت هدف با وزن‌دهی به این نتایج محاسبه می‌شود.", "Goal progress is weighted across these measurable outcomes.")}</p></div><Button variant="secondary" onClick={() => edit((p) => { p.keyResults ??= []; p.keyResults.push({ title: t("نتیجه کلیدی جدید", "New Key Result"), unit: "%", direction: "increase", startValue: 0, currentValue: 0, targetValue: 100, weight: 1 }); })}><Plus size={14} /> {t("افزودن نتیجه", "Add Key Result")}</Button></div>
        {keyResults.length === 0 ? <p className="text-sm text-muted">{t("هنوز نتیجه کلیدی تعریف نشده است. برای سنجش خروجی واقعی، حداقل یک مورد اضافه کن.", "No Key Results yet. Add at least one measurable outcome to track actual results.")}</p> : keyResults.map((kr, ki) => (
          <div key={ki} className="grid gap-2 border-t border-line pt-3 sm:grid-cols-[minmax(0,1fr)_6rem_6rem_6rem_6rem_5rem_2rem]">
            <BareInput aria-label={t("عنوان نتیجه کلیدی", "Key Result title")} value={kr.title} onChange={(e) => edit((p) => { p.keyResults![ki]!.title = e.target.value; })} />
            <BareInput aria-label={t("مقدار مبنا", "Baseline value")} type="number" step="any" value={kr.startValue} onChange={(e) => edit((p) => { p.keyResults![ki]!.startValue = Number(e.target.value); })} />
            <BareInput aria-label={t("مقدار فعلی", "Current value")} type="number" step="any" value={kr.currentValue} onChange={(e) => edit((p) => { p.keyResults![ki]!.currentValue = Number(e.target.value); })} />
            <BareInput aria-label={t("مقدار هدف", "Target value")} type="number" step="any" value={kr.targetValue} onChange={(e) => edit((p) => { p.keyResults![ki]!.targetValue = Number(e.target.value); })} />
            <BareInput aria-label={t("واحد", "Unit")} value={kr.unit} onChange={(e) => edit((p) => { p.keyResults![ki]!.unit = e.target.value; })} />
            <BareInput aria-label={t("وزن", "Weight")} type="number" min={0.01} step="any" value={kr.weight} onChange={(e) => edit((p) => { p.keyResults![ki]!.weight = Number(e.target.value); })} />
            <button type="button" aria-label={t("حذف نتیجه کلیدی", "Remove Key Result")} onClick={() => edit((p) => { p.keyResults!.splice(ki, 1); })} className="rounded-lg p-1.5 text-muted hover:bg-bad-soft hover:text-bad"><Trash2 size={15} /></button>
            <div className="sm:col-span-6"><select aria-label={t("جهت نتیجه", "Key Result direction")} value={kr.direction} onChange={(e) => edit((p) => { p.keyResults![ki]!.direction = e.target.value as PlanKeyResult["direction"]; })} className="rounded-xl border border-line bg-white px-2.5 py-2 text-sm"><option value="increase">{t("افزایشی", "Increase")}</option><option value="decrease">{t("کاهشی", "Decrease")}</option><option value="maintain">{t("حفظ مقدار", "Maintain")}</option></select></div>
          </div>
        ))}
      </Card>

      {plan.milestones.map((milestone, mi) => (
        <Card key={mi} className="p-5">
          <div className="flex items-start gap-3">
            <span className="mt-2 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-100 text-xs font-bold text-brand-700">{mi + 1}</span>
            <div className="grid min-w-0 flex-1 gap-3 sm:grid-cols-[1fr_9.5rem]">
              <BareInput aria-label={t(`عنوان مرحله ${mi + 1}`, `Milestone ${mi + 1} title`)} value={milestone.title} maxLength={160} onChange={(e) => editMilestone(mi, (m) => { m.title = e.target.value; })} className="font-semibold" />
              <BareInput aria-label={t(`تاریخ مرحله ${mi + 1}`, `Milestone ${mi + 1} due date`)} type="date" value={milestone.dueDate} onChange={(e) => editMilestone(mi, (m) => { m.dueDate = e.target.value; })} />
            </div>
            <button
              aria-label={t(`حذف مرحله ${mi + 1}`, `Remove milestone ${mi + 1}`)}
              disabled={plan.milestones.length <= 1}
              onClick={() => edit((p) => { p.milestones.splice(mi, 1); })}
              className="mt-1.5 rounded-lg p-1.5 text-muted hover:bg-bad-soft hover:text-bad disabled:opacity-30"
            >
              <Trash2 size={16} />
            </button>
          </div>

          <ul className="mt-3 space-y-2 pl-10">
            {milestone.tasks.map((task, ti) => (
              <li key={ti} className="grid items-center gap-2 sm:grid-cols-[1fr_5.5rem_6.5rem_9rem_2rem]">
                <BareInput aria-label={t("عنوان وظیفه", "Task title")} value={task.title} maxLength={120} onChange={(e) => editTask(mi, ti, (t) => { t.title = e.target.value; })} />
                <BareInput aria-label={t("دقیقه", "Minutes")} type="number" min={5} max={600} value={task.estimatedMinutes} onChange={(e) => editTask(mi, ti, (t) => { t.estimatedMinutes = Number(e.target.value); })} />
                <select aria-label={t("اولویت", "Priority")} value={task.priority} onChange={(e) => editTask(mi, ti, (t) => { t.priority = e.target.value as PlanTask["priority"]; })} className="rounded-xl border border-line bg-white px-2.5 py-2 text-sm">
                  <option value="low">{t("کم", "Low")}</option>
                  <option value="medium">{t("متوسط", "Medium")}</option>
                  <option value="high">{t("زیاد", "High")}</option>
                </select>
                <BareInput aria-label={t("مهلت وظیفه", "Task due date")} type="date" value={task.dueDate ?? milestone.dueDate} onChange={(e) => editTask(mi, ti, (t) => { t.dueDate = e.target.value; })} />
                <button
                  aria-label={t("حذف وظیفه", "Remove task")}
                  disabled={milestone.tasks.length <= 1}
                  onClick={() => editMilestone(mi, (m) => { m.tasks.splice(ti, 1); })}
                  className="rounded-lg p-1.5 text-muted hover:bg-bad-soft hover:text-bad disabled:opacity-30"
                >
                  <Trash2 size={15} />
                </button>
              </li>
            ))}
          </ul>
          <div className="mt-3 pl-10">
            <Button
              variant="ghost"
              className="px-2 py-1.5 text-xs"
              disabled={milestone.tasks.length >= 15}
              onClick={() => editMilestone(mi, (m) => { m.tasks.push({ title: t("وظیفهٔ جدید", "New task"), estimatedMinutes: 30, priority: "medium", dueDate: m.dueDate }); })}
            >
              <Plus size={14} /> {t("افزودن وظیفه", "Add task")}
            </Button>
          </div>
        </Card>
      ))}

      <div className="sticky bottom-20 z-10 flex flex-wrap items-center justify-end gap-2 rounded-2xl border border-line bg-white/95 p-3 shadow-card backdrop-blur lg:bottom-4">
        <Button variant="ghost" className="me-auto text-bad hover:bg-bad-soft" onClick={() => setConfirmReject(true)}>{t("لغو پیش‌نویس", "Discard")}</Button>
        <Button variant="secondary" onClick={() => void persist()} disabled={!dirty || save.isPending}>{save.isPending ? t("در حال ذخیره...", "Saving...") : t("ذخیره تغییرات", "Save edits")}</Button>
        <Button onClick={() => void createGoal()} disabled={apply.isPending || save.isPending}>{apply.isPending ? t("در حال ایجاد...", "Creating...") : t("ایجاد هدف و وظایف", "Create goal and tasks")}</Button>
      </div>

      <ConfirmDialog open={confirmReject} onClose={() => setConfirmReject(false)} title={t("این برنامه حذف شود؟", "Discard this plan?")} message={t("این پیش‌نویس حذف می‌شود و هنوز چیزی در حساب تو ایجاد نشده است.", "The draft will be thrown away. Nothing has been created in your account.")} confirmLabel={t("حذف پیش‌نویس", "Discard")} pending={reject.isPending} onConfirm={() => void discard()} />
    </div>
  );
}
