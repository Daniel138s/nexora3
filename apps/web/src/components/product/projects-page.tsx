"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, CalendarDays, ChevronDown, FolderKanban, Plus, Settings2 } from "lucide-react";
import { TaskFormDialog } from "@/components/tasks/task-form-dialog";
import { useUpdateTask } from "@/features/tasks/queries";
import { Dialog } from "@/components/ui/dialog";
import { api } from "@/lib/api/client";
import { useToast } from "@/components/ui/toast";
import type { Project, Task, TaskStatus } from "@/lib/api/types";
import { useLanguage } from "@/components/i18n/language-provider";
import { useWorkspace } from "@/components/workspace/workspace-provider";
import { EmptyPanel, formatProductDate, ProductBadge, ProductHeader, ProgressTrack } from "./shared";

type ProjectBoardTask = {
  id: string;
  title: string;
  status: TaskStatus;
  priority: "low" | "medium" | "high" | "urgent";
  dueAt: string | null;
  assignee?: { id: string; name: string | null; email: string } | null;
};
type ProjectTimeline = {
  project: { id: string; name: string; description: string | null; status: string; dueAt?: string | null; priority?: string };
  tasks: ProjectBoardTask[];
  summary: { totalTasks: number; completedTasks: number; progressPercent: number; tasksByStatus: Record<string, number> };
  milestones: Array<{ id: string; name: string; dueAt: string | null; status: string }>;
};

const COLUMNS: Array<{ status: TaskStatus; label: [string, string]; tone: string }> = [
  { status: "todo", label: ["برای انجام", "To do"], tone: "neutral" },
  { status: "in_progress", label: ["در حال انجام", "In progress"], tone: "violet" },
  { status: "cancelled", label: ["لغوشده", "Cancelled"], tone: "red" },
  { status: "done", label: ["انجام‌شده", "Done"], tone: "green" },
];

export function ProjectsProductPage() {
  const { locale, t } = useLanguage();
  const { activeWorkspace } = useWorkspace();
  const timezone = activeWorkspace?.timezone ?? "UTC";
  const toast = useToast();
  const queryClient = useQueryClient();
  const projects = useQuery({ queryKey: ["projects", "board"], queryFn: async () => (await api.page<Project[]>("/projects?page=1&pageSize=100")).data });
  const [selectedProjectId, setSelectedProjectId] = useState("");
  const [viewMode, setViewMode] = useState<"list" | "board">("list");
  const [projectDialogOpen, setProjectDialogOpen] = useState(false);
  const [taskDialogOpen, setTaskDialogOpen] = useState(false);
  const [taskDefaults, setTaskDefaults] = useState<{ projectId: string } | undefined>(undefined);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [draggedTaskId, setDraggedTaskId] = useState<string | null>(null);
  const [dropTargetStatus, setDropTargetStatus] = useState<TaskStatus | null>(null);
  const updateTask = useUpdateTask();
  const selectedProject = projects.data?.find((project) => project.id === selectedProjectId) ?? projects.data?.find((project) => project.status === "active") ?? projects.data?.[0] ?? null;
  const timeline = useQuery({ queryKey: ["project-timeline", selectedProject?.id], enabled: Boolean(selectedProject?.id), queryFn: () => api.get<ProjectTimeline>(`/projects/${selectedProject!.id}/timeline`) });
  const projectTimelines = useQueries({ queries: (projects.data ?? []).slice(0, 20).map((project) => ({ queryKey: ["project-timeline", project.id], queryFn: () => api.get<ProjectTimeline>(`/projects/${project.id}/timeline`) })) });

  useEffect(() => {
    if (!selectedProjectId && projects.data?.length) setSelectedProjectId(projects.data.find((project) => project.status === "active")?.id ?? projects.data[0]!.id);
  }, [projects.data, selectedProjectId]);

  const createProject = async (input: { name: string; description: string; priority: "low" | "medium" | "high" }) => {
    const created = await api.post<Project>("/projects", { name: input.name, description: input.description || undefined, priority: input.priority });
    await queryClient.invalidateQueries({ queryKey: ["projects"] });
    setSelectedProjectId(created.id);
    toast.success(t("پروژه ساخته شد", "Project created"));
    setProjectDialogOpen(false);
  };

  const openNewTask = (projectId?: string) => {
    setEditingTask(null);
    setTaskDefaults(projectId ? { projectId } : undefined);
    setTaskDialogOpen(true);
  };
  const openEditTask = async (taskId: string) => {
    try {
      const task = await api.get<Task>(`/tasks/${taskId}`);
      setEditingTask(task);
      setTaskDialogOpen(true);
    } catch (error) {
      toast.error(error);
    }
  };

  const groupedTasks = useMemo(() => {
    const result = new Map<TaskStatus, ProjectBoardTask[]>();
    for (const column of COLUMNS) result.set(column.status, []);
    for (const task of timeline.data?.tasks ?? []) result.get(task.status)?.push(task);
    for (const [, tasks] of result) tasks.sort((a, b) => (a.dueAt ?? "9999").localeCompare(b.dueAt ?? "9999"));
    return result;
  }, [timeline.data?.tasks]);

  return (
    <div className="product-page projects-page">
      <ProductHeader title={t("پروژه‌ها", "Projects")} subtitle={t("کارها را برنامه‌ریزی کن، تحویل را دنبال کن و تیم را هم‌راستا نگه دار.", "Track every project, milestone and delivery in one place.")} action={<><Link href="/settings" className="product-btn"><Settings2 size={14} />{t("تنظیمات", "Settings")}</Link><button type="button" className="product-btn primary" onClick={() => setProjectDialogOpen(true)}><Plus size={15} />{t("پروژه جدید", "New project")}</button></>} />

      <div className="projects-v18-toolbar"><div className="projects-v18-tabs" role="tablist" aria-label={t("نمای پروژه‌ها", "Project view") }><button type="button" role="tab" aria-selected={viewMode === "list"} onClick={() => setViewMode("list")}>{t("فهرست", "List")}</button><button type="button" role="tab" aria-selected={viewMode === "board"} onClick={() => setViewMode("board")}>{t("برد", "Board")}</button></div><span className="projects-v18-count">{projects.data?.length ?? 0} {t("پروژه", "projects")}</span></div>

      {projects.isPending ? <div className="product-panel p-8 text-sm product-muted">{t("در حال دریافت پروژه‌ها…", "Loading projects…")}</div> : projects.isError ? <div className="product-panel p-8"><p className="text-sm font-semibold">{t("پروژه‌ها بارگذاری نشدند", "Projects could not be loaded")}</p><p className="mt-1 text-xs product-muted">{projects.error.message}</p><button className="product-btn mt-4" onClick={() => void projects.refetch()}>{t("تلاش دوباره", "Try again")}</button></div> : !projects.data?.length ? <div className="product-panel"><EmptyPanel title={t("اولین پروژه‌ات را بساز", "Create your first project")} description={t("پروژه‌ها کمک می‌کنند وظایف، نقاط عطف و تحویل تیم را در یک جا دنبال کنی.", "Projects bring tasks, milestones and delivery into one shared space.")} action={<button className="product-btn primary" onClick={() => setProjectDialogOpen(true)}><Plus size={14} />{t("ساخت پروژه", "Create project")}</button>} /></div> : selectedProject && <>
        {viewMode === "list" ? <section className="projects-v18-table-panel">
          <div className="projects-v18-table-scroll"><table className="projects-v18-table"><thead><tr><th>{t("پروژه", "Project")}</th><th>{t("پیشرفت", "Progress")}</th><th>{t("وضعیت", "Status")}</th><th>{t("موعد", "Due date")}</th><th aria-label={t("عملیات", "Actions")} /></tr></thead><tbody>
            {projects.data?.slice(0, 20).map((project, index) => {
              const projectTimeline = projectTimelines[index]?.data;
              const progress = projectTimeline?.summary.progressPercent ?? 0;
              const dueAt = projectTimeline?.project.dueAt ?? null;
              return <tr key={project.id}>
                <td><Link href={`/projects/${project.id}`} className="projects-v18-name-cell"><span className="projects-v18-project-mark"><FolderKanban size={17} /></span><span><strong>{project.name}</strong><small>{project.description || `${project._count?.tasks ?? 0} ${t("وظیفه", "tasks")}`}</small></span></Link></td>
                <td><div className="projects-v18-progress-cell"><ProgressTrack value={progress} tone="green" /><strong>{projectTimelines[index]?.isPending ? "—" : `${progress}%`}</strong></div></td>
                <td><ProductBadge tone={project.status === "active" ? "green" : "neutral"}>{project.status === "active" ? t("در جریان", "In progress") : t("بایگانی‌شده", "Archived")}</ProductBadge></td>
                <td className="projects-v18-due">{dueAt ? formatProductDate(dueAt, locale, timezone) : "—"}</td>
                <td><Link href={`/projects/${project.id}`} className="projects-v18-open-link">{t("باز کردن", "Open")} <ArrowRight size={13} /></Link></td>
              </tr>;
            })}
          </tbody></table></div>
        </section> : <>
          <section className="project-overview-strip">
            <div className="project-overview-main">
              <span className="project-overview-icon"><FolderKanban size={18} /></span>
              <div className="project-overview-copy"><div className="project-title-line"><h2>{selectedProject.name}</h2><ProductBadge tone={selectedProject.status === "active" ? "green" : "neutral"}>{selectedProject.status === "active" ? t("در حال اجرا", "In progress") : t("بایگانی‌شده", "Archived")}</ProductBadge></div><p>{selectedProject.description || t("فضای اختصاصی برای هماهنگی کارها و تحویل پروژه.", "A focused space for coordinating work and delivery.")}</p><div className="project-overview-meta"><span><CalendarDays size={12} />{timeline.data?.project.dueAt ? t(`موعد ${formatProductDate(timeline.data.project.dueAt, locale, timezone)}`, `Due ${formatProductDate(timeline.data.project.dueAt, locale, timezone)}`) : t("بدون موعد نهایی", "No due date")}</span><span>{timeline.data?.summary.totalTasks ?? selectedProject._count?.tasks ?? 0} {t("وظیفه", "tasks")}</span></div></div>
              {projects.data.length > 1 && <label className="project-switcher"><span className="sr-only">{t("انتخاب پروژه", "Select project")}</span><select value={selectedProject.id} onChange={(event) => setSelectedProjectId(event.target.value)}>{projects.data.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</select><ChevronDown size={14} /></label>}
            </div>
            <div className="project-progress-summary"><strong>{timeline.data?.summary.progressPercent ?? 0}% <small>{t("تکمیل‌شده", "complete")}</small></strong><ProgressTrack value={timeline.data?.summary.progressPercent ?? 0} tone="green" /></div>
          </section>
          <div className="project-board-toolbar"><div className="project-view-tabs"><button type="button" className="is-active" onClick={() => setViewMode("board")}>{t("برد", "Board")}</button><Link href={`/projects/${selectedProject.id}`}>{t("خط زمانی", "Timeline")} <ArrowRight size={12} /></Link></div><div className="project-board-meta"><span>{timeline.data?.summary.totalTasks ?? selectedProject._count?.tasks ?? 0} {t("وظیفه", "tasks")}</span><button type="button" className="product-btn primary product-btn-compact" onClick={() => openNewTask(selectedProject.id)}><Plus size={13} />{t("افزودن وظیفه", "Add task")}</button></div></div>
          {timeline.isPending ? <div className="product-panel p-8 text-sm product-muted">{t("در حال بارگذاری برد پروژه…", "Loading project board…")}</div> : timeline.isError ? <div className="product-panel p-8"><p className="text-sm font-semibold">{t("برد پروژه بارگذاری نشد", "Could not load the project board")}</p><p className="mt-1 text-xs product-muted">{timeline.error.message}</p><button className="product-btn mt-4" onClick={() => void timeline.refetch()}>{t("تلاش دوباره", "Try again")}</button></div> : <div className="kanban-board">
            {COLUMNS.map((column) => {
              const items = groupedTasks.get(column.status) ?? [];
              return <section className={`kanban-column ${dropTargetStatus === column.status ? "is-drag-over" : ""}`} key={column.status} onDragOver={(event) => { event.preventDefault(); setDropTargetStatus(column.status); }} onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropTargetStatus(null); }} onDrop={(event) => {
                event.preventDefault(); const taskId = draggedTaskId || event.dataTransfer.getData("text/plain"); const task = timeline.data?.tasks.find((item) => item.id === taskId); setDraggedTaskId(null); setDropTargetStatus(null);
                if (task && task.status !== column.status) updateTask.mutate({ id: task.id, status: column.status }, { onSuccess: () => toast.success(t(`وضعیت «${task.title}» تغییر کرد`, `Moved “${task.title}” to ${column.label[1]}`)), onError: (error) => toast.error(error) });
              }}>
                <div className="kanban-column-heading"><span className={`kanban-column-dot tone-${column.tone}`} /><h3>{t(column.label[0], column.label[1])}</h3><span className="kanban-count">{items.length}</span></div>
                <div className="kanban-card-list">{items.map((task) => <article className={`kanban-task-card ${draggedTaskId === task.id ? "is-dragging" : ""}`} key={task.id} draggable={!updateTask.isPending} onDragStart={(event) => { setDraggedTaskId(task.id); event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", task.id); }} onDragEnd={() => { setDraggedTaskId(null); setDropTargetStatus(null); }}>
                  <button type="button" className="kanban-task-title" onClick={() => void openEditTask(task.id)} title={task.title}>{task.title}</button>
                  <div className="kanban-task-tags"><ProductBadge tone={task.priority === "urgent" || task.priority === "high" ? "red" : task.priority === "medium" ? "amber" : "blue"}>{t(task.priority === "urgent" ? "فوری" : task.priority === "high" ? "زیاد" : task.priority === "medium" ? "متوسط" : "کم", task.priority[0]!.toUpperCase() + task.priority.slice(1))}</ProductBadge></div>
                  <div className="kanban-task-footer"><span>{task.assignee?.name ?? t("بدون مسئول", "Unassigned")}</span><span>{task.dueAt ? formatProductDate(task.dueAt, locale, timezone) : "—"}</span></div>
                </article>)}</div>
              </section>;
            })}
          </div>}
        </>}
      </>}

      <CreateProjectDialog open={projectDialogOpen} onClose={() => setProjectDialogOpen(false)} onCreate={createProject} />
      <TaskFormDialog open={taskDialogOpen} onClose={() => { setTaskDialogOpen(false); setEditingTask(null); }} defaults={editingTask ? undefined : taskDefaults} task={editingTask} />
    </div>
  );
}

function CreateProjectDialog({ open, onClose, onCreate }: { open: boolean; onClose: () => void; onCreate: (input: { name: string; description: string; priority: "low" | "medium" | "high" }) => Promise<void> }) {
  const { t } = useLanguage();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState<"low" | "medium" | "high">("medium");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  useEffect(() => { if (open) { setName(""); setDescription(""); setPriority("medium"); setError(""); } }, [open]);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!name.trim()) { setError(t("نام پروژه را وارد کن.", "Enter a project name.")); return; }
    setPending(true); setError("");
    try { await onCreate({ name: name.trim(), description: description.trim(), priority }); }
    catch (cause) { setError(cause instanceof Error ? cause.message : t("ساخت پروژه ناموفق بود.", "Project creation failed.")); }
    finally { setPending(false); }
  }
  return <Dialog open={open} onClose={onClose} title={t("ساخت پروژه جدید", "Create a new project")} description={t("برای کار تیم یک فضای مشخص بساز.", "Create a focused space for your team’s work.")} footer={<><button className="product-btn" type="button" onClick={onClose}>{t("انصراف", "Cancel")}</button><button className="product-btn primary" type="submit" form="create-project-form" disabled={pending}>{pending ? t("در حال ساخت…", "Creating…") : t("ساخت پروژه", "Create project")}</button></>}>
    <form id="create-project-form" className="product-dialog-form" onSubmit={submit}><label>{t("نام پروژه", "Project name")}<input autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder={t("مثلاً بازطراحی وب‌سایت", "e.g. Website redesign")} maxLength={160} /></label><label>{t("توضیحات", "Description")}<textarea value={description} onChange={(event) => setDescription(event.target.value)} placeholder={t("هدف و محدوده پروژه را توضیح بده…", "Describe the project scope and outcome…")} rows={4} maxLength={5000} /></label><label>{t("اولویت", "Priority")}<select value={priority} onChange={(event) => setPriority(event.target.value as typeof priority)}><option value="high">{t("زیاد", "High")}</option><option value="medium">{t("متوسط", "Medium")}</option><option value="low">{t("کم", "Low")}</option></select></label>{error && <p className="product-form-error">{error}</p>}</form>
  </Dialog>;
}
