"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, Check, CheckCircle2, Circle, Clock3, MessageCircle, Plus, Repeat2, Tag, Trash2 } from "lucide-react";
import { Dialog } from "@/components/ui/dialog";
import { api } from "@/lib/api/client";
import type { Task, TaskStatus } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/auth-context";
import { useLanguage } from "@/components/i18n/language-provider";
import { useWorkspace } from "@/components/workspace/workspace-provider";
import { Avatar, ProductBadge, ProgressTrack, formatProductDate } from "@/components/product/shared";

type TaskLabel = { id: string; name: string; color: string };
type TaskDetail = Task & {
  parentTask?: { id: string; title: string } | null;
  subtasks?: Array<{ id: string; title: string; status: TaskStatus; priority: Task["priority"]; dueAt: string | null; position: number }>;
  labels?: Array<{ label: TaskLabel }>;
  recurrenceDefinition?: { id: string; isActive: boolean; frequency: "daily" | "weekly" | "monthly"; interval: number; nextRunAt: string; localTime: string; timezone: string; generatedCount: number } | null;
  _count?: { comments: number; subtasks: number };
};
type TaskComment = { id: string; body: string; authorId: string | null; author: { id: string; name: string | null; email: string } | null; createdAt: string; editedAt: string | null };
type Recurrence = { id: string; isActive: boolean; frequency: "daily" | "weekly" | "monthly"; interval: number; weekdays: number[]; dayOfMonth: number | null; startDate: string; endDate: string | null; localTime: string; timezone: string; nextRunAt: string; generatedCount: number; _count?: { occurrences: number } };
type Label = { id: string; name: string; color: string };

const labelColor: Record<string, string> = {
  slate: "#64748b", red: "#dc6262", orange: "#e28a45", amber: "#c58a27", green: "#27966c",
  teal: "#269c9b", blue: "#438bd7", indigo: "#625cf5", violet: "#8b65d8", pink: "#d66e9d",
};

export function TaskDetailDialog({ task, open, onClose, onEdit }: { task: Task | null; open: boolean; onClose: () => void; onEdit: (task: Task) => void }) {
  const { t, locale } = useLanguage();
  const { user } = useAuth();
  const { activeWorkspace } = useWorkspace();
  const canWrite = Boolean(activeWorkspace && activeWorkspace.role !== "guest");
  const queryClient = useQueryClient();
  const [comment, setComment] = useState("");
  const [subtaskTitle, setSubtaskTitle] = useState("");
  const [repeatOpen, setRepeatOpen] = useState(false);
  const [frequency, setFrequency] = useState<"daily" | "weekly" | "monthly">("weekly");
  const [interval, setInterval] = useState("1");
  const [weekdays, setWeekdays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [startDate, setStartDate] = useState("");
  const [localTime, setLocalTime] = useState("09:00");
  const [activeTab, setActiveTab] = useState<"overview" | "subtasks" | "discussion">("overview");

  const detail = useQuery({
    queryKey: ["task-detail", task?.id],
    queryFn: () => api.get<TaskDetail>(`/tasks/${task!.id}`),
    enabled: open && Boolean(task?.id),
  });
  const current = detail.data;
  const comments = useQuery({
    queryKey: ["task-comments", task?.id],
    queryFn: async () => (await api.page<TaskComment[]>(`/tasks/${task!.id}/comments?page=1&pageSize=50`)).data,
    enabled: open && Boolean(task?.id),
  });
  const recurrence = useQuery({
    queryKey: ["task-recurrence", task?.id],
    queryFn: () => api.get<Recurrence | null>(`/tasks/${task!.id}/recurrence`),
    enabled: open && Boolean(task?.id),
  });
  const labels = useQuery({
    queryKey: ["workspace-labels", activeWorkspace?.id],
    queryFn: () => api.get<Label[]>(`/workspaces/${activeWorkspace!.id}/labels`),
    enabled: open && Boolean(activeWorkspace?.id),
  });

  useEffect(() => {
    if (!open) return;
    setComment("");
    setSubtaskTitle("");
    setRepeatOpen(false);
    setActiveTab("overview");
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: user?.timezone ?? "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    setStartDate(today);
  }, [open, task?.id, user?.timezone]);

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["task-detail", task?.id] }),
      queryClient.invalidateQueries({ queryKey: ["task-comments", task?.id] }),
      queryClient.invalidateQueries({ queryKey: ["task-recurrence", task?.id] }),
      queryClient.invalidateQueries({ queryKey: ["tasks"] }),
    ]);
  };

  const addComment = useMutation({
    mutationFn: () => api.post<TaskComment>(`/tasks/${task!.id}/comments`, { body: comment.trim() }),
    onSuccess: async () => { setComment(""); await refresh(); },
  });
  const removeComment = useMutation({
    mutationFn: (id: string) => api.delete(`/tasks/${task!.id}/comments/${id}`),
    onSuccess: refresh,
  });
  const addSubtask = useMutation({
    mutationFn: () => api.post<TaskDetail>("/tasks", {
      title: subtaskTitle.trim(),
      parentTaskId: task!.id,
      projectId: current?.projectId ?? undefined,
      priority: current?.priority ?? "medium",
    }),
    onSuccess: async () => { setSubtaskTitle(""); await refresh(); },
  });
  const updateSubtask = useMutation({
    mutationFn: ({ id, status }: { id: string; status: TaskStatus }) => api.patch(`/tasks/${id}`, { status }),
    onSuccess: refresh,
  });
  const updateLabels = useMutation({
    mutationFn: (labelIds: string[]) => api.patch(`/tasks/${task!.id}`, { labelIds }),
    onSuccess: refresh,
  });
  const createRecurrence = useMutation({
    mutationFn: () => api.post<Recurrence>(`/tasks/${task!.id}/recurrence`, {
      frequency,
      interval: Math.max(1, Math.min(30, Number(interval) || 1)),
      weekdays: frequency === "weekly" ? weekdays : [],
      dayOfMonth: null,
      startDate,
      localTime,
      timezone: user?.timezone ?? "UTC",
    }),
    onSuccess: async () => { setRepeatOpen(false); await refresh(); },
  });
  const updateRecurrence = useMutation({
    mutationFn: (isActive: boolean) => api.patch(`/tasks/${task!.id}/recurrence`, { isActive }),
    onSuccess: refresh,
  });
  const deleteRecurrence = useMutation({
    mutationFn: () => api.delete(`/tasks/${task!.id}/recurrence`),
    onSuccess: refresh,
  });

  const selectedLabelIds = useMemo(() => (current?.labels ?? []).map((item) => item.label.id), [current?.labels]);
  const subtaskCount = current?.subtasks?.length ?? current?._count?.subtasks ?? 0;
  const completedSubtasks = current?.subtasks?.filter((item) => item.status === "done").length ?? 0;
  const weekdaysLabels = locale === "fa" ? ["ی", "د", "س", "چ", "پ", "ج", "ش"] : ["S", "M", "T", "W", "T", "F", "S"];

  function submitComment(event: FormEvent) {
    event.preventDefault();
    if (comment.trim()) addComment.mutate();
  }
  function submitSubtask(event: FormEvent) {
    event.preventDefault();
    if (subtaskTitle.trim()) addSubtask.mutate();
  }
  function toggleLabel(id: string) {
    const next = selectedLabelIds.includes(id) ? selectedLabelIds.filter((value) => value !== id) : [...selectedLabelIds, id];
    updateLabels.mutate(next);
  }
  function toggleWeekday(day: number) {
    setWeekdays((currentDays) => currentDays.includes(day) ? currentDays.filter((value) => value !== day) : [...currentDays, day].sort());
  }

  return (
    <Dialog
      open={open && Boolean(task)}
      onClose={onClose}
      title={current?.title ?? task?.title ?? t("جزئیات وظیفه", "Task details")}
      description={t("جزئیات، همکاری و برنامه‌ریزی این وظیفه", "Details, collaboration and planning for this task")}
      size="xl"
      className="task-detail-dialog"
      bodyClassName="task-detail-body"
      footer={<><button type="button" className="product-btn" onClick={onClose}>{t("بستن", "Close")}</button><button type="button" className="product-btn primary" onClick={() => current && onEdit(current)}>{t("ویرایش وظیفه", "Edit task")}</button></>}
    >
      {detail.isPending ? <div className="py-16 text-center text-sm product-muted">{t("در حال دریافت جزئیات…", "Loading task details…")}</div> : detail.isError || !current ? <div className="py-12 text-center"><p className="text-sm font-semibold">{t("جزئیات وظیفه دریافت نشد", "Could not load task details")}</p><button className="product-btn mt-3" onClick={() => void detail.refetch()}>{t("تلاش دوباره", "Try again")}</button></div> : <div className="space-y-5">
        <div className="flex flex-wrap items-center gap-2">
          <ProductBadge tone={current.status === "done" ? "green" : current.status === "in_progress" ? "blue" : current.status === "cancelled" ? "red" : "neutral"}>{current.status.replace("_", " ")}</ProductBadge>
          <ProductBadge tone={current.priority === "urgent" || current.priority === "high" ? "red" : current.priority === "medium" ? "amber" : "neutral"}>{current.priority}</ProductBadge>
          {current.project && <ProductBadge tone="violet">{current.project.name}</ProductBadge>}
          {current.dueAt && <span className="flex items-center gap-1 text-xs product-muted"><CalendarClock size={13}/>{formatProductDate(current.dueAt, locale, user?.timezone)}</span>}
          {current.estimatedMinutes && <span className="flex items-center gap-1 text-xs product-muted"><Clock3 size={13}/>{current.estimatedMinutes} {t("دقیقه", "min")}</span>}
        </div>
        <div className="flex flex-wrap gap-2 border-b pb-3" style={{ borderColor: "var(--nexora-line)" }}>
          {([ ["overview", t("نمای کلی", "Overview")], ["subtasks", t("زیر‌وظایف", "Subtasks")], ["discussion", t("گفتگو", "Discussion")] ] as const).map(([key, label]) => <button key={key} type="button" onClick={() => setActiveTab(key)} className={`rounded-lg px-3 py-2 text-xs font-semibold transition ${activeTab === key ? "bg-[#efedff] text-[#625cf5]" : "product-muted hover:bg-[var(--nexora-surface-soft)]"}`}>{label}{key === "subtasks" ? ` · ${subtaskCount}` : key === "discussion" ? ` · ${current._count?.comments ?? comments.data?.length ?? 0}` : ""}</button>)}
        </div>

        {activeTab === "overview" && <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_280px]">
          <div className="space-y-5">
            <section><h3 className="mb-2 text-sm font-semibold">{t("توضیحات", "Description")}</h3><p className="whitespace-pre-wrap text-sm leading-7 product-muted">{current.description || t("توضیحی برای این وظیفه ثبت نشده است.", "No description has been added yet.")}</p></section>
            <section className="rounded-xl border p-4" style={{ borderColor: "var(--nexora-line)" }}>
              <div className="mb-3 flex items-center justify-between"><h3 className="flex items-center gap-2 text-sm font-semibold"><CheckCircle2 size={16} className="text-[#625cf5]"/>{t("پیشرفت زیر‌وظایف", "Subtask progress")}</h3><span className="text-xs product-muted">{completedSubtasks}/{subtaskCount}</span></div>
              <ProgressTrack value={subtaskCount ? completedSubtasks / subtaskCount * 100 : 0}/>
              {current.subtasks?.length ? <div className="mt-3 space-y-2">{current.subtasks.slice(0, 4).map((subtask) => <div key={subtask.id} className="flex items-center gap-2 text-xs"><span className={subtask.status === "done" ? "text-emerald-600" : "product-muted"}>{subtask.status === "done" ? <CheckCircle2 size={14}/> : <Circle size={14}/>}</span><span className={subtask.status === "done" ? "line-through product-muted" : ""}>{subtask.title}</span></div>)}</div> : <p className="mt-3 text-xs product-muted">{t("هنوز زیر‌وظیفه‌ای وجود ندارد.", "No subtasks yet.")}</p>}
              <button type="button" className="mt-3 text-xs font-semibold text-[#625cf5]" onClick={() => setActiveTab("subtasks")}>{t("مدیریت زیر‌وظایف", "Manage subtasks")} →</button>
            </section>
            <section><h3 className="mb-2 flex items-center gap-2 text-sm font-semibold"><Tag size={15}/>{t("برچسب‌ها", "Labels")}</h3>{labels.isPending ? <p className="text-xs product-muted">{t("در حال بارگذاری…", "Loading…")}</p> : labels.isError ? <p className="text-xs text-red-600">{t("برچسب‌ها دریافت نشدند.", "Labels could not be loaded.")}</p> : <div className="flex flex-wrap gap-2">{(labels.data ?? []).length ? labels.data!.map((label) => { const selected = selectedLabelIds.includes(label.id); return <button key={label.id} type="button" onClick={() => toggleLabel(label.id)} disabled={!canWrite || updateLabels.isPending} className={`rounded-full border px-3 py-1.5 text-[11px] font-semibold ${selected ? "border-transparent text-white" : "border-[var(--nexora-line)] product-muted"}`} style={selected ? { background: labelColor[label.color] ?? "#64748b" } : undefined}>{selected ? "✓ " : "+ "}{label.name}</button>; }) : <p className="text-xs product-muted">{t("برای این فضای کاری برچسبی تعریف نشده است.", "No workspace labels have been created yet.")}</p>}</div>}</section>
          </div>
          <aside className="space-y-4 rounded-xl bg-[var(--nexora-surface-soft)] p-4">
            <div><p className="text-[10px] font-semibold uppercase tracking-wide product-muted">{t("مسئول", "Assignee")}</p><div className="mt-2 flex items-center gap-2"><Avatar name={current.assignee?.name} email={current.assignee?.email}/><div className="min-w-0"><p className="truncate text-xs font-semibold">{current.assignee?.name ?? current.assignee?.email ?? t("تخصیص‌نیافته", "Unassigned")}</p><p className="text-[10px] product-muted">{current.assignee?.email ?? ""}</p></div></div></div>
            <div className="border-t pt-3" style={{ borderColor: "var(--nexora-line)" }}><p className="text-[10px] font-semibold uppercase tracking-wide product-muted">{t("پیش‌نیازها", "Prerequisites")}</p>{current.dependencies?.length ? <div className="mt-2 space-y-2">{current.dependencies.map((dependency) => <div key={dependency.dependsOnId} className="flex items-start gap-2 text-xs"><span className={dependency.dependsOn.status === "done" ? "text-emerald-600" : "text-amber-600"}>{dependency.dependsOn.status === "done" ? <CheckCircle2 size={14}/> : <Circle size={14}/>}</span><span>{dependency.dependsOn.title}</span></div>)}</div> : <p className="mt-2 text-xs product-muted">{t("پیش‌نیازی ثبت نشده است.", "No prerequisites set.")}</p>}</div>
            <div className="border-t pt-3" style={{ borderColor: "var(--nexora-line)" }}><div className="flex items-center gap-2"><Repeat2 size={15}/><p className="text-xs font-semibold">{t("تکرار وظیفه", "Recurring task")}</p></div>{recurrence.isPending ? <p className="mt-2 text-xs product-muted">{t("در حال بررسی…", "Checking…")}</p> : recurrence.data ? <><p className="mt-2 text-xs product-muted">{t(recurrence.data.frequency === "daily" ? "روزانه" : recurrence.data.frequency === "weekly" ? "هفتگی" : "ماهانه", recurrence.data.frequency)} · {t("هر", "Every")} {recurrence.data.interval} · {recurrence.data.generatedCount} {t("نمونه ساخته‌شده", "generated")}</p><p className="mt-1 text-[10px] product-muted">{t("اجرای بعدی:", "Next run:")} {formatProductDate(recurrence.data.nextRunAt, locale, user?.timezone)} · {recurrence.data.localTime}</p><div className="mt-3 flex gap-2"><button className="product-btn" type="button" disabled={!canWrite || updateRecurrence.isPending} onClick={() => updateRecurrence.mutate(!recurrence.data!.isActive)}>{recurrence.data.isActive ? t("مکث", "Pause") : t("فعال‌سازی", "Resume")}</button><button className="product-btn" type="button" disabled={!canWrite || deleteRecurrence.isPending} onClick={() => { if (window.confirm(t("قانون تکرار حذف شود؟ وظایف ساخته‌شده باقی می‌مانند.", "Delete this recurrence? Generated tasks will remain."))) deleteRecurrence.mutate(); }}><Trash2 size={13}/></button></div></> : <><p className="mt-2 text-xs product-muted">{t("برای کارهای منظم، زمان‌بندی تکرارشونده بساز.", "Create a schedule for work that repeats regularly.")}</p><button type="button" className="product-btn mt-3" disabled={!canWrite} onClick={() => setRepeatOpen((value) => !value)}><Plus size={13}/>{t("تنظیم تکرار", "Set recurrence")}</button>{repeatOpen && <form className="mt-3 space-y-2" onSubmit={(event) => { event.preventDefault(); createRecurrence.mutate(); }}><select className="product-input" value={frequency} onChange={(event) => setFrequency(event.target.value as typeof frequency)}><option value="daily">{t("روزانه", "Daily")}</option><option value="weekly">{t("هفتگی", "Weekly")}</option><option value="monthly">{t("ماهانه", "Monthly")}</option></select><label className="block text-[10px] product-muted">{t("هر چند دوره؟", "Repeat every")}</label><input className="product-input" type="number" min="1" max="30" value={interval} onChange={(event) => setInterval(event.target.value)}/>{frequency === "weekly" && <div className="flex flex-wrap gap-1">{weekdaysLabels.map((label, index) => <button key={index} type="button" onClick={() => toggleWeekday(index)} className={`h-7 w-7 rounded-full text-[10px] font-semibold ${weekdays.includes(index) ? "bg-[#625cf5] text-white" : "border product-muted"}`}>{label}</button>)}</div>}<input className="product-input" type="date" value={startDate} onChange={(event) => setStartDate(event.target.value)} required/><input className="product-input" type="time" value={localTime} onChange={(event) => setLocalTime(event.target.value)} required/><button className="product-btn primary w-full" type="submit" disabled={createRecurrence.isPending || (frequency === "weekly" && weekdays.length === 0)}>{createRecurrence.isPending ? t("در حال ذخیره…", "Saving…") : t("ذخیره تکرار", "Save recurrence")}</button>{createRecurrence.isError && <p className="text-[10px] text-red-600">{createRecurrence.error.message}</p>}</form>}</>}</div>
          </aside>
        </div>}

        {activeTab === "subtasks" && <section className="space-y-4">
          <div className="flex items-center justify-between"><div><h3 className="text-sm font-semibold">{t("زیر‌وظایف", "Subtasks")}</h3><p className="mt-1 text-xs product-muted">{t("کار بزرگ را به قدم‌های کوچک و قابل پیگیری تقسیم کن.", "Break larger work into small, trackable steps.")}</p></div><span className="text-xs product-muted">{completedSubtasks}/{subtaskCount}</span></div>
          <ProgressTrack value={subtaskCount ? completedSubtasks / subtaskCount * 100 : 0}/>
          {canWrite && <form onSubmit={submitSubtask} className="flex gap-2"><input className="product-input min-w-0 flex-1" value={subtaskTitle} onChange={(event) => setSubtaskTitle(event.target.value)} placeholder={t("عنوان زیر‌وظیفه جدید…", "Add a subtask…")}/><button type="submit" className="product-btn primary" disabled={!subtaskTitle.trim() || addSubtask.isPending}><Plus size={14}/>{t("افزودن", "Add")}</button></form>}
          {addSubtask.isError && <p className="text-xs text-red-600">{addSubtask.error.message}</p>}
          {current.subtasks?.length ? <div className="divide-y rounded-xl border" style={{ borderColor: "var(--nexora-line)" }}>{current.subtasks.map((subtask) => <div key={subtask.id} className="flex items-center gap-3 p-3"><button type="button" aria-label={t("تغییر وضعیت", "Toggle status")} disabled={!canWrite || updateSubtask.isPending} onClick={() => updateSubtask.mutate({ id: subtask.id, status: subtask.status === "done" ? "todo" : "done" })} className={subtask.status === "done" ? "text-emerald-600" : "product-muted"}>{subtask.status === "done" ? <CheckCircle2 size={18}/> : <Circle size={18}/>}</button><span className={`min-w-0 flex-1 text-sm ${subtask.status === "done" ? "line-through product-muted" : ""}`}>{subtask.title}</span><ProductBadge tone={subtask.status === "done" ? "green" : subtask.status === "in_progress" ? "blue" : "neutral"}>{subtask.status.replace("_", " ")}</ProductBadge></div>)}</div> : <div className="rounded-xl border border-dashed p-10 text-center text-xs product-muted" style={{ borderColor: "var(--nexora-line)" }}>{t("هنوز زیر‌وظیفه‌ای اضافه نشده است.", "No subtasks have been added yet.")}</div>}
        </section>}

        {activeTab === "discussion" && <section className="space-y-4">
          <div><h3 className="text-sm font-semibold">{t("گفتگوی وظیفه", "Task discussion")}</h3><p className="mt-1 text-xs product-muted">{t("تصمیم‌ها، سؤال‌ها و به‌روزرسانی‌ها را همین‌جا ثبت کن.", "Keep decisions, questions and updates close to the work.")}</p></div>
          {comments.isPending ? <p className="py-6 text-center text-xs product-muted">{t("در حال بارگذاری گفتگو…", "Loading discussion…")}</p> : comments.isError ? <div className="rounded-xl bg-red-50 p-4 text-xs text-red-700">{t("گفتگو بارگذاری نشد.", "Discussion could not be loaded.")} <button type="button" className="ml-2 underline" onClick={() => void comments.refetch()}>{t("تلاش دوباره", "Retry")}</button></div> : comments.data?.length ? <div className="space-y-3">{comments.data.map((item) => <article key={item.id} className="flex gap-3 rounded-xl border p-3" style={{ borderColor: "var(--nexora-line)" }}><Avatar name={item.author?.name} email={item.author?.email}/><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center justify-between gap-2"><strong className="text-xs">{item.author?.name ?? item.author?.email ?? t("عضو سابق", "Former member")}</strong><span className="text-[10px] product-muted">{new Intl.DateTimeFormat(locale === "fa" ? "fa-IR" : "en-US", { dateStyle: "medium", timeStyle: "short" }).format(new Date(item.createdAt))}{item.editedAt ? ` · ${t("ویرایش‌شده", "edited")}` : ""}</span></div><p className="mt-2 whitespace-pre-wrap text-xs leading-6">{item.body}</p>{item.authorId === user?.id && <button type="button" className="mt-2 text-[10px] text-red-600" onClick={() => removeComment.mutate(item.id)} disabled={removeComment.isPending}>{t("حذف دیدگاه", "Delete comment")}</button>}</div></article>)}</div> : <div className="rounded-xl border border-dashed p-8 text-center text-xs product-muted" style={{ borderColor: "var(--nexora-line)" }}><MessageCircle size={22} className="mx-auto mb-2 opacity-60"/>{t("هنوز گفتگویی ثبت نشده. اولین دیدگاه را بنویس.", "No discussion yet. Start the conversation.")}</div>}
          {canWrite && <form onSubmit={submitComment} className="space-y-2">
            <textarea className="product-input min-h-24 w-full resize-y p-3 text-sm" value={comment} onChange={(event) => setComment(event.target.value)} placeholder={t("پیام خود را بنویس…", "Write a comment…")}/>
            <div className="flex items-center justify-between"><span className="text-[10px] product-muted">{t("حداکثر ۵۰۰۰ نویسه", "Up to 5,000 characters")}</span><button type="submit" className="product-btn primary" disabled={!comment.trim() || addComment.isPending}><MessageCircle size={14}/>{addComment.isPending ? t("در حال ارسال…", "Sending…") : t("ارسال دیدگاه", "Post comment")}</button></div>
          </form>}
          {addComment.isError && <p className="text-xs text-red-600">{addComment.error.message}</p>}
        </section>}
      </div>}
    </Dialog>
  );
}
