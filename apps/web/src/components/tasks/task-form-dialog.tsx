"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  CalendarDays,
  Check,
  CheckSquare,
  ChevronDown,
  Clock3,
  FileText,
  ListChecks,
  LoaderCircle,
  RefreshCw,
  Plus,
  Sparkles,
  Tag,
  Users,
  X,
} from "lucide-react";
import { useLanguage } from "@/components/i18n/language-provider";
import { readFormError, type FormError } from "@/components/layout/auth-form-helpers";
import { Dialog } from "@/components/ui/dialog";
import { Select, Textarea } from "@/components/ui/form";
import { useToast } from "@/components/ui/toast";
import { useGoalMilestones, useGoals } from "@/features/goals/queries";
import { useCreateTask, useTasks, useUpdateTask } from "@/features/tasks/queries";
import type { Project, Task, TaskDemandLevel, TaskPriority, TaskStatus } from "@/lib/api/types";
import { api } from "@/lib/api/client";
import { useAuth } from "@/lib/auth/auth-context";
import { useWorkspace } from "@/components/workspace/workspace-provider";
import { endOfLocalDayIso, localDate } from "@/lib/tz";

type WorkspaceMemberOption = { id: string; name: string | null; email: string; role: string };
export type TaskDefaults = { projectId?: string | null; goalId?: string | null; milestoneId?: string | null };

type FormState = {
  title: string;
  description: string;
  priority: TaskPriority;
  status: TaskStatus;
  dueDate: string;
  estimatedMinutes: string;
  projectId: string;
  assigneeId: string;
  goalId: string;
  milestoneId: string;
  energyRequirement: TaskDemandLevel;
  focusRequirement: TaskDemandLevel;
  splitAllowed: boolean;
  dependencyIds: string[];
};

export function TaskFormDialog({ open, onClose, task, defaults }: { open: boolean; onClose: () => void; task?: Task | null; defaults?: TaskDefaults }) {
  const { t } = useLanguage();
  const { user } = useAuth();
  const { activeWorkspace } = useWorkspace();
  const timezone = user?.timezone ?? "UTC";
  const toast = useToast();
  const create = useCreateTask();
  const update = useUpdateTask();
  const goals = useGoals();
  const projects = useQuery({
    queryKey: ["projects", "task-form", activeWorkspace?.id],
    enabled: Boolean(activeWorkspace?.id),
    staleTime: 60_000,
    queryFn: async () => (await api.page<Project[]>("/projects?page=1&pageSize=100")).data,
  });
  const members = useQuery({
    queryKey: ["workspace-members", activeWorkspace?.id],
    enabled: Boolean(activeWorkspace?.id) && activeWorkspace?.type === "team",
    staleTime: 60_000,
    queryFn: () => api.get<WorkspaceMemberOption[]>(`/workspaces/${activeWorkspace!.id}/members`),
  });
  const todoTasks = useTasks({ page: 1, pageSize: 100, status: "todo", sort: "dueAt", order: "asc" });
  const activeTasks = useTasks({ page: 1, pageSize: 100, status: "in_progress", sort: "dueAt", order: "asc" });
  const prerequisiteOptions = (() => {
    const byId = new Map<string, { id: string; title: string; status: TaskStatus }>();
    for (const item of [
      ...(activeTasks.data?.items ?? []),
      ...(todoTasks.data?.items ?? []),
      ...(task?.dependencies?.map((dependency) => dependency.dependsOn) ?? []),
    ]) {
      byId.set(item.id, { id: item.id, title: item.title, status: item.status });
    }
    return [...byId.values()].filter((item) => item.id !== task?.id);
  })();

  const initial = (): FormState => ({
    title: task?.title ?? "",
    description: task?.description ?? "",
    priority: task?.priority ?? "medium",
    status: task?.status ?? "todo",
    dueDate: task?.dueAt ? localDate(task.dueAt, timezone) : "",
    estimatedMinutes: task?.estimatedMinutes ? String(task.estimatedMinutes) : "",
    projectId: task?.projectId ?? defaults?.projectId ?? "",
    assigneeId: task?.assigneeId ?? task?.assignee?.id ?? "",
    goalId: task?.goalId ?? defaults?.goalId ?? "",
    milestoneId: task?.milestoneId ?? defaults?.milestoneId ?? "",
    energyRequirement: task?.energyRequirement ?? "medium",
    focusRequirement: task?.focusRequirement ?? "medium",
    splitAllowed: task?.splitAllowed ?? true,
    dependencyIds: task?.dependencies?.map((dependency) => dependency.dependsOnId) ?? [],
  });

  const [form, setForm] = useState<FormState>(initial);
  const [error, setError] = useState<FormError | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const milestones = useGoalMilestones(form.goalId || null);

  useEffect(() => {
    if (open) {
      setForm(initial());
      setError(null);
      setAdvancedOpen(Boolean(task && (task.dependencies?.length || task.goalId || task.energyRequirement !== "medium" || task.focusRequirement !== "medium")));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, task?.id, activeWorkspace?.id]);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((current) => ({ ...current, [key]: value }));
  const pending = create.isPending || update.isPending;
  const priorities: Array<{ value: TaskPriority; label: string; tone: string }> = [
    { value: "low", label: t("کم", "Low"), tone: "low" },
    { value: "medium", label: t("متوسط", "Medium"), tone: "medium" },
    { value: "high", label: t("زیاد", "High"), tone: "high" },
    { value: "urgent", label: t("فوری", "Urgent"), tone: "urgent" },
  ];

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    const minutes = form.estimatedMinutes.trim() === "" ? null : Number(form.estimatedMinutes);
    if (minutes !== null && (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440)) {
      setError({ message: t("لطفاً فیلدهای مشخص‌شده را بررسی کن.", "Please check the highlighted fields."), fields: { estimatedMinutes: t("عددی بین ۱ تا ۱۴۴۰ دقیقه وارد کن.", "Enter minutes between 1 and 1440") } });
      return;
    }
    const dueAt = form.dueDate ? endOfLocalDayIso(form.dueDate, timezone) : null;

    try {
      if (task) {
        await update.mutateAsync({
          id: task.id,
          title: form.title,
          description: form.description.trim() === "" ? null : form.description,
          priority: form.priority,
          status: form.status,
          dueAt,
          estimatedMinutes: minutes,
          projectId: form.projectId || null,
          assigneeId: form.assigneeId || null,
          goalId: form.goalId || null,
          milestoneId: form.milestoneId || null,
          energyRequirement: form.energyRequirement,
          focusRequirement: form.focusRequirement,
          splitAllowed: form.splitAllowed,
          dependencyIds: form.dependencyIds,
        });
        toast.success(t("وظیفه به‌روزرسانی شد", "Task updated"));
      } else {
        await create.mutateAsync({
          title: form.title,
          priority: form.priority,
          ...(form.description.trim() ? { description: form.description } : {}),
          ...(dueAt ? { dueAt } : {}),
          ...(minutes !== null ? { estimatedMinutes: minutes } : {}),
          ...(form.projectId ? { projectId: form.projectId } : {}),
          ...(form.assigneeId ? { assigneeId: form.assigneeId } : {}),
          ...(form.goalId ? { goalId: form.goalId } : {}),
          ...(form.milestoneId ? { milestoneId: form.milestoneId } : {}),
          energyRequirement: form.energyRequirement,
          focusRequirement: form.focusRequirement,
          splitAllowed: form.splitAllowed,
          dependencyIds: form.dependencyIds,
        });
        toast.success(t("وظیفه ایجاد شد", "Task created"));
      }
      onClose();
    } catch (cause) {
      setError(readFormError(cause));
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="xl"
      className="task-dialog-panel"
      headerClassName="task-dialog-header"
      bodyClassName="task-dialog-body"
      footerClassName="task-dialog-footer"
      title={<span className="task-dialog-title"><span className="task-dialog-title-icon"><CheckSquare size={20} /></span><span>{task ? t("ویرایش وظیفه", "Edit task") : t("وظیفه جدید", "New task")}</span></span>}
      description={t("جزئیات را مشخص کن تا NEXORA بتواند کار را بهتر سازمان‌دهی کند.", "Add the details NEXORA needs to organize this work clearly.")}
      footer={
        <>
          <button type="button" className="product-btn" onClick={onClose}>{t("انصراف", "Cancel")}</button>
          <button type="submit" form="task-form" className="product-btn primary task-create-button" disabled={pending || !form.title.trim()}>
            {pending ? <span className="task-button-spinner" /> : <Plus size={16} />}
            {pending ? t("در حال ذخیره…", "Saving...") : task ? t("ذخیره تغییرات", "Save changes") : t("ایجاد وظیفه", "Create task")}
          </button>
        </>
      }
    >
      <form id="task-form" onSubmit={submit} className="task-form" noValidate>
        {error && <div role="alert" className="task-form-error"><X size={15} /><span>{error.message}</span></div>}

        <section className="task-form-section">
          <div className="task-form-section-heading">
            <span className="task-form-section-icon"><FileText size={17} /></span>
            <div><h3>{t("اطلاعات اصلی", "Basic info")}</h3><p>{t("عنوان و توضیح کوتاه وظیفه", "The essentials about your task")}</p></div>
          </div>
          <div className="task-form-fields">
            <label className="task-form-field">
              <span className="task-title-label-row"><span>{t("عنوان وظیفه", "Task title")} <i>*</i></span><small>{form.title.length}/120</small></span>
              <input autoFocus data-autofocus name="title" value={form.title} onChange={(event) => set("title", event.target.value)} maxLength={120} required placeholder={t("مثلاً: آماده‌سازی برنامه مطالعه سیگنال", "e.g. Prepare the signal processing study plan")} aria-invalid={Boolean(error?.fields.title)} />
              {error?.fields.title && <small>{error.fields.title}</small>}
            </label>
            <Textarea label={t("توضیحات", "Description")} name="description" value={form.description} onChange={(event) => set("description", event.target.value)} rows={3} className="task-description-input" placeholder={t("جزئیات، لینک‌ها یا نکاتی که به انجام این کار کمک می‌کنند…", "Add context, links or notes that will help get this done...")} error={error?.fields.description} />
          </div>
        </section>

        <section className="task-form-section">
          <div className="task-form-section-heading">
            <span className="task-form-section-icon"><Tag size={17} /></span>
            <div><h3>{t("جزئیات وظیفه", "Task details")}</h3><p>{t("اولویت، پروژه و مسئول انجام", "Organize and assign your task")}</p></div>
          </div>
          <div className="task-form-fields task-form-details-grid">
            <div className="task-form-field task-priority-field">
              <span>{t("اولویت", "Priority")}</span>
              <div className="task-priority-group" role="group" aria-label={t("اولویت وظیفه", "Task priority")}>
                {priorities.map((item) => <button key={item.value} type="button" className={`task-priority-option tone-${item.tone}`} aria-pressed={form.priority === item.value} onClick={() => set("priority", item.value)}><span className="task-priority-dot" />{item.label}{form.priority === item.value && <Check size={13} />}</button>)}
              </div>
            </div>
            <div className="task-form-select-wrap">
              <Select label={t("پروژه", "Project")} name="projectId" value={form.projectId} onChange={(event) => set("projectId", event.target.value)} className="task-form-select" disabled={projects.isPending || projects.isError}>
                <option value="">{projects.isPending ? t("در حال بارگذاری پروژه‌ها…", "Loading projects…") : projects.data?.length ? t("بدون پروژه", "No project") : t("هنوز پروژه‌ای وجود ندارد", "No projects yet")}</option>
                {(projects.data ?? []).map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
              </Select>
              {projects.isError && <div className="task-inline-query-state is-error" role="status"><span>{t("فهرست پروژه‌ها دریافت نشد.", "Projects could not be loaded.")}</span><button type="button" onClick={() => void projects.refetch()}><RefreshCw size={12} />{t("تلاش دوباره", "Retry")}</button></div>}
            </div>
            {activeWorkspace?.type === "team" ? (
              <div className="task-form-select-wrap">
                <Select label={t("مسئول", "Assignee")} name="assigneeId" value={form.assigneeId} onChange={(event) => set("assigneeId", event.target.value)} className="task-form-select" disabled={members.isPending || members.isError}>
                  <option value="">{members.isPending ? t("در حال بارگذاری اعضا…", "Loading members…") : members.data?.length ? t("بدون مسئول", "Unassigned") : t("عضوی در تیم وجود ندارد", "No team members found")}</option>
                  {(members.data ?? []).map((member) => <option key={member.id} value={member.id}>{member.name ?? member.email}</option>)}
                </Select>
                {members.isError && <div className="task-inline-query-state is-error" role="status"><span>{t("فهرست اعضای تیم دریافت نشد.", "Team members could not be loaded.")}</span><button type="button" onClick={() => void members.refetch()}><RefreshCw size={12} />{t("تلاش دوباره", "Retry")}</button></div>}
              </div>
            ) : (
              <div className="task-form-field task-assignee-hint"><span>{t("مسئول", "Assignee")}</span><div><Users size={15} /><span>{t("در فضای شخصی", "Personal workspace")}</span></div><small>{t("تخصیص وظیفه در فضای تیمی فعال است.", "Task assignment is available in team workspaces.")}</small></div>
            )}
            {task && <Select label={t("وضعیت", "Status")} name="status" value={form.status} onChange={(event) => set("status", event.target.value as TaskStatus)} className="task-form-select">
              <option value="todo">{t("برای انجام", "To do")}</option><option value="in_progress">{t("در حال انجام", "In progress")}</option><option value="done">{t("انجام‌شده", "Done")}</option><option value="cancelled">{t("لغوشده", "Cancelled")}</option>
            </Select>}
          </div>
        </section>

        <section className="task-form-section">
          <div className="task-form-section-heading">
            <span className="task-form-section-icon"><CalendarDays size={17} /></span>
            <div><h3>{t("زمان‌بندی", "Scheduling")}</h3><p>{t("موعد انجام و زمان موردنیاز", "Set timing and effort estimates")}</p></div>
          </div>
          <div className="task-form-fields task-form-scheduling-grid">
            <label className="task-form-field"><span>{t("موعد انجام", "Due date")}</span><span className="task-form-input-icon"><CalendarDays size={15} /><input name="dueDate" type="date" value={form.dueDate} onChange={(event) => set("dueDate", event.target.value)} aria-invalid={Boolean(error?.fields.dueAt)} /></span>{error?.fields.dueAt && <small>{error.fields.dueAt}</small>}</label>
            <label className="task-form-field"><span>{t("زمان تخمینی (دقیقه)", "Estimate (minutes)")}</span><span className="task-form-input-icon"><Clock3 size={15} /><input name="estimatedMinutes" type="number" min={1} max={1440} value={form.estimatedMinutes} onChange={(event) => set("estimatedMinutes", event.target.value)} placeholder="e.g. 60" /></span>{error?.fields.estimatedMinutes && <small>{error.fields.estimatedMinutes}</small>}</label>
          </div>
        </section>

        <div className="task-smart-note"><span><Sparkles size={17} /></span><div><strong>{t("برنامه‌ریزی هوشمند NEXORA", "NEXORA smart planning")}</strong><p>{t("با توجه به انرژی، تمرکز و پیش‌نیازها، زمان‌بندی وظیفه واقع‌بینانه‌تر می‌شود.", "Energy, focus and dependencies help NEXORA build a more realistic schedule for this task.")}</p></div></div>

        <details className="task-advanced-details" open={advancedOpen} onToggle={(event) => setAdvancedOpen(event.currentTarget.open)}>
          <summary><span className="task-advanced-summary-icon"><ListChecks size={16} /></span><span><strong>{t("تنظیمات پیشرفته برنامه‌ریزی", "Advanced planning settings")}</strong><small>{t("انرژی، تمرکز، پیش‌نیازها و اهداف", "Energy, focus, dependencies and goals")}</small></span><ChevronDown size={16} className="task-advanced-chevron" /></summary>
          <div className="task-form-fields task-form-advanced-grid">
            <Select label={t("انرژی موردنیاز", "Energy needed")} name="energyRequirement" value={form.energyRequirement} onChange={(event) => set("energyRequirement", event.target.value as TaskDemandLevel)}>
              <option value="low">{t("کم — کار سبک یا تکراری", "Low — light or routine work")}</option><option value="medium">{t("متوسط — تلاش معمول", "Medium — normal effort")}</option><option value="high">{t("زیاد — کار دشوار", "High — demanding work")}</option>
            </Select>
            <Select label={t("تمرکز موردنیاز", "Focus needed")} name="focusRequirement" value={form.focusRequirement} onChange={(event) => set("focusRequirement", event.target.value as TaskDemandLevel)}>
              <option value="low">{t("کم — قابل توقف و وقفه", "Low — can be interrupted")}</option><option value="medium">{t("متوسط — تمرکز معمول", "Medium — regular focus")}</option><option value="high">{t("زیاد — تمرکز عمیق", "High — deep focus")}</option>
            </Select>
            <div className="task-form-select-wrap">
              <Select label={t("هدف", "Goal")} name="goalId" value={form.goalId} onChange={(event) => setForm((current) => ({ ...current, goalId: event.target.value, milestoneId: "" }))} disabled={goals.isPending || goals.isError}>
                <option value="">{goals.isPending ? t("در حال بارگذاری هدف‌ها…", "Loading goals…") : goals.data?.length ? t("بدون هدف", "No goal") : t("هنوز هدفی ثبت نشده", "No goals yet")}</option>{goals.data?.map((goal) => <option key={goal.id} value={goal.id}>{goal.title}</option>)}
              </Select>
              {goals.isError && <div className="task-inline-query-state is-error" role="status"><span>{t("فهرست هدف‌ها دریافت نشد.", "Goals could not be loaded.")}</span><button type="button" onClick={() => void goals.refetch()}><RefreshCw size={12} />{t("تلاش دوباره", "Retry")}</button></div>}
            </div>
            {form.goalId && <div className="task-form-select-wrap">
              <Select label={t("مرحله هدف", "Milestone")} name="milestoneId" value={form.milestoneId} onChange={(event) => set("milestoneId", event.target.value)} disabled={milestones.isPending || milestones.isError}>
                <option value="">{milestones.isPending ? t("در حال بارگذاری مرحله‌ها…", "Loading milestones…") : milestones.data?.length ? t("بدون مرحله", "No milestone") : t("مرحله‌ای ثبت نشده", "No milestones")}</option>{milestones.data?.map((milestone) => <option key={milestone.id} value={milestone.id}>{milestone.title}</option>)}
              </Select>
              {milestones.isError && <div className="task-inline-query-state is-error" role="status"><span>{t("مرحله‌های هدف دریافت نشدند.", "Milestones could not be loaded.")}</span><button type="button" onClick={() => void milestones.refetch()}><RefreshCw size={12} />{t("تلاش دوباره", "Retry")}</button></div>}
            </div>}
            <label className="task-split-option"><input type="checkbox" checked={form.splitAllowed} onChange={(event) => set("splitAllowed", event.target.checked)} /><span><strong>{t("امکان تقسیم وظیفه به چند نشست", "Allow this task to be split into multiple sessions")}</strong><small>{t("برای کارهایی که باید بدون وقفه انجام شوند، این گزینه را غیرفعال کن.", "Turn this off for tasks that need one uninterrupted block.")}</small></span></label>
            <div className="task-dependency-field"><span>{t("پیش‌نیازها", "Prerequisites")}</span>{todoTasks.isPending || activeTasks.isPending ? <div className="task-inline-query-state"><LoaderCircle size={13} className="task-inline-spinner" />{t("در حال دریافت وظایف باز…", "Loading open tasks…")}</div> : todoTasks.isError || activeTasks.isError ? <div className="task-inline-query-state is-error"><span>{t("وظایف باز دریافت نشدند.", "Open tasks could not be loaded.")}</span><button type="button" onClick={() => void Promise.all([todoTasks.refetch(), activeTasks.refetch()])}><RefreshCw size={12} />{t("تلاش دوباره", "Retry")}</button></div> : prerequisiteOptions.length === 0 ? <p>{t("برای افزودن پیش‌نیاز، ابتدا یک وظیفه باز دیگر ایجاد کن.", "Create another open task first to add a prerequisite.")}</p> : <div className="task-dependency-list">{prerequisiteOptions.map((candidate) => <label key={candidate.id}><input type="checkbox" checked={form.dependencyIds.includes(candidate.id)} onChange={(event) => set("dependencyIds", event.target.checked ? [...form.dependencyIds, candidate.id] : form.dependencyIds.filter((id) => id !== candidate.id))} /><span>{candidate.title}</span><small>{candidate.status.replace("_", " ")}</small></label>)}</div>}<small>{t("تا تکمیل پیش‌نیازها، این وظیفه زمان‌بندی نمی‌شود.", "NEXORA will not schedule this task until its prerequisites are completed.")}</small></div>
          </div>
        </details>
      </form>
    </Dialog>
  );
}
