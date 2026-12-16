"use client";

import { Check, Clock, Flag } from "lucide-react";
import { useState } from "react";
import { ActionMenu } from "@/components/ui/menu";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Badge, type Tone } from "@/components/ui/primitives";
import { useToast } from "@/components/ui/toast";
import { useDeleteTask, useUpdateTask } from "@/features/tasks/queries";
import type { Task, TaskPriority, TaskStatus } from "@/lib/api/types";
import { cn } from "@/lib/cn";
import { formatDuration, formatShortDate } from "@/lib/format";
import { useLanguage } from "@/components/i18n/language-provider";

const PRIORITY: Record<TaskPriority, { label: string; tone: Tone }> = {
  urgent: { label: "Urgent", tone: "bad" },
  high: { label: "High", tone: "bad" },
  medium: { label: "Medium", tone: "warn" },
  low: { label: "Low", tone: "neutral" },
};

export type TaskItemProps = {
  task: Task;
  timezone: string;
  onEdit: (task: Task) => void;
  /** Optional chips such as the project or goal name. */
  context?: string[];
};

export function TaskItem({ task, timezone, onEdit, context = [] }: TaskItemProps) {
  const toast = useToast();
  const { t, locale } = useLanguage();
  const update = useUpdateTask();
  const remove = useDeleteTask();
  const [confirmDelete, setConfirmDelete] = useState(false);

  const finished = task.status === "done" || task.status === "cancelled";
  const overdue = !finished && task.dueAt !== null && new Date(task.dueAt) < new Date();
  const pendingPrerequisites = task.dependencies?.filter((dependency) => dependency.dependsOn.status !== "done") ?? [];

  function setStatus(status: TaskStatus, message?: string) {
    update.mutate(
      { id: task.id, status },
      { onSuccess: () => message && toast.success(message), onError: (e) => toast.error(e) },
    );
  }

  return (
    <li className="flex items-center gap-3 py-3">
      <button
        role="checkbox"
        aria-checked={task.status === "done"}
        aria-label={task.status === "done" ? t(`بازگشایی «${task.title}»`, `Reopen "${task.title}"`) : t(`تکمیل «${task.title}»`, `Complete "${task.title}"`)}
        disabled={update.isPending}
        onClick={() => setStatus(task.status === "done" || task.status === "cancelled" ? "todo" : "done")}
        className={cn(
          "flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 transition",
          task.status === "done" ? "border-brand-600 bg-brand-600 text-white" : "border-brand-200 hover:border-brand-500",
        )}
      >
        {task.status === "done" && <Check size={12} strokeWidth={3} />}
      </button>

      <button onClick={() => onEdit(task)} className="min-w-0 flex-1 text-start">
        <p className={cn("truncate text-sm font-medium", finished && "text-muted line-through")}>{task.title}</p>
        <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-muted">
          {task.status === "in_progress" && <Badge tone="brand">{t("در حال انجام", "In progress")}</Badge>}
          {task.status === "cancelled" && <Badge>{t("لغوشده", "Cancelled")}</Badge>}
          {pendingPrerequisites.length > 0 && <Badge tone="warn">{t(`در انتظار ${pendingPrerequisites.length} پیش‌نیاز`, `Waiting for ${pendingPrerequisites.length} prerequisite${pendingPrerequisites.length === 1 ? "" : "s"}`)}</Badge>}
          {task.dueAt && (
            <span className={cn("inline-flex items-center gap-1", overdue && "font-semibold text-bad")}>
              <Flag size={11} /> {overdue ? t("عقب‌افتاده · ", "Overdue · ") : ""}{formatShortDate(task.dueAt, timezone, locale)}
            </span>
          )}
          {task.estimatedMinutes && (
            <span className="inline-flex items-center gap-1"><Clock size={11} /> {formatDuration(task.estimatedMinutes, locale)}</span>
          )}
          {context.map((c) => <span key={c} className="rounded bg-canvas px-1.5 py-0.5">{c}</span>)}
        </div>
      </button>

      <span className="hidden sm:block"><Badge tone={PRIORITY[task.priority].tone}>{t(task.priority === "urgent" ? "فوری" : task.priority === "high" ? "زیاد" : task.priority === "medium" ? "متوسط" : "کم", PRIORITY[task.priority].label)}</Badge></span>

      <ActionMenu
        items={[
          { label: t("ویرایش", "Edit"), onSelect: () => onEdit(task) },
          { label: t("شروع کار", "Start working"), onSelect: () => setStatus("in_progress", t("وظیفه به حالت در حال انجام رفت", "Marked in progress")), hidden: task.status !== "todo" },
          { label: t("بازگرداندن به کارها", "Move back to to-do"), onSelect: () => setStatus("todo"), hidden: task.status !== "in_progress" },
          { label: t("لغو وظیفه", "Cancel task"), onSelect: () => setStatus("cancelled", t("وظیفه لغو شد", "Task cancelled")), hidden: finished },
          { label: t("حذف", "Delete"), danger: true, onSelect: () => setConfirmDelete(true) },
        ]}
      />

      <ConfirmDialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title={t("این وظیفه حذف شود؟", "Delete this task?")}
        message={t(`«${task.title}» و بازه‌های برنامه‌ریزی‌شدهٔ آن حذف می‌شوند. ابتدا باید وظایف وابسته را به‌روزرسانی کنی. این کار برگشت‌پذیر نیست.`, `"${task.title}" and its planned calendar blocks will be removed. Tasks that depend on it must be updated first. This cannot be undone.`)}
        pending={remove.isPending}
        onConfirm={() =>
          remove.mutate(task.id, {
            onSuccess: () => {
              setConfirmDelete(false);
              toast.success(t("وظیفه حذف شد", "Task deleted"));
            },
            onError: (e) => toast.error(e),
          })
        }
      />
    </li>
  );
}
