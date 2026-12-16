"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowDown, Check, ChevronDown, Filter, ListTree, MessageCircle, Plus, Repeat2, X } from "lucide-react";
import { TaskFormDialog } from "@/components/tasks/task-form-dialog";
import { TaskDetailDialog } from "@/components/tasks/task-detail-dialog";
import { LoadingBlock } from "@/components/ui/feedback";
import { useTasks, useUpdateTask } from "@/features/tasks/queries";
import { api } from "@/lib/api/client";
import type { Project, Task, TaskPriority, TaskStatus } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/auth-context";
import { useLanguage } from "@/components/i18n/language-provider";
import { useWorkspace } from "@/components/workspace/workspace-provider";
import { addDays, endOfLocalDayIso, startOfLocalDay, todayIn } from "@/lib/tz";
import { Avatar, EmptyPanel, formatProductDate, ProductBadge, ProductHeader } from "@/components/product/shared";

type TaskTab = "all" | "today" | "upcoming" | "completed";
const TAB_VALUES: TaskTab[] = ["all", "today", "upcoming", "completed"];

export default function TasksPage() {
  return <Suspense fallback={<LoadingBlock />}><TasksView /></Suspense>;
}

function TasksView() {
  const { user } = useAuth();
  const { locale, t } = useLanguage();
  const { activeWorkspace } = useWorkspace();
  const router = useRouter();
  const params = useSearchParams();
  const timezone = user?.timezone ?? "UTC";
  const today = todayIn(timezone);
  const urlQuery = params.get("q") ?? "";
  const openNewTask = params.get("new");
  const [tab, setTab] = useState<TaskTab>("all");
  const [search, setSearch] = useState(urlQuery);
  const [projectId, setProjectId] = useState("");
  const [assigneeId, setAssigneeId] = useState("");
  const [priority, setPriority] = useState<"" | TaskPriority>("");
  const [status, setStatus] = useState<"" | TaskStatus>("");
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Task | null>(null);
  const [viewing, setViewing] = useState<Task | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(true);
  const projectQuery = useQuery({ queryKey: ["projects", "task-filters"], queryFn: async () => (await api.page<Project[]>("/projects?page=1&pageSize=100")).data });
  const membersQuery = useQuery({ queryKey: ["workspace-members", activeWorkspace?.id], enabled: Boolean(activeWorkspace?.id), queryFn: () => api.get<Array<{ id: string; name: string | null; email: string; role: string }>>(`/workspaces/${activeWorkspace!.id}/members`) });

  useEffect(() => { setSearch(urlQuery); if (urlQuery) setTab("all"); setPage(1); }, [urlQuery]);
  useEffect(() => { if (openNewTask === "1") { setCreating(true); router.replace("/tasks"); } }, [openNewTask, router]);

  const dateFilters = tab === "today"
    ? { dueAfter: startOfLocalDay(today, timezone).toISOString(), dueBefore: endOfLocalDayIso(today, timezone) }
    : tab === "upcoming" ? { dueAfter: startOfLocalDay(addDays(today, 1), timezone).toISOString() } : {};
  const filters = {
    page,
    pageSize: 10,
    sort: "dueAt" as const,
    order: "asc" as const,
    ...(tab === "completed" ? { status: "done" as const } : status ? { status } : {}),
    ...(priority ? { priority } : {}),
    ...(projectId ? { projectId } : {}),
    ...(assigneeId ? { assigneeId } : {}),
    ...(search.trim() ? { q: search.trim() } : {}),
    ...dateFilters,
  };
  const tasks = useTasks(filters);
  const update = useUpdateTask();
  const tabLabels: Record<TaskTab, string> = {
    all: t("همه وظایف", "All tasks"),
    today: t("امروز", "Today"),
    upcoming: t("پیش‌رو", "Upcoming"),
    completed: t("تکمیل‌شده", "Completed"),
  };
  const projectNames = useMemo(() => new Map((projectQuery.data ?? []).map((project) => [project.id, project.name])), [projectQuery.data]);

  function clearFilters() {
    setSearch(""); setProjectId(""); setAssigneeId(""); setPriority(""); setStatus(""); setPage(1); router.replace("/tasks");
  }
  const hasFilters = Boolean(search.trim() || projectId || assigneeId || priority || status);

  return (
    <div className="product-page tasks-page">
      <ProductHeader title={t("وظایف من", "My tasks")} subtitle={t("نمایی روشن از کارهایی که به توجه تو نیاز دارند.", "A clear view of what needs your attention.")} action={<><button type="button" className="product-btn primary" onClick={() => setCreating(true)}><Plus size={15} />{t("وظیفه جدید", "New task")}</button><button type="button" className="product-btn" onClick={() => setFiltersOpen((open) => !open)}><Filter size={14} />{t("فیلترها", "Filters")} <ChevronDown size={13} /></button></>} />

      <div className="product-tabs" role="tablist" aria-label={t("نمای وظایف", "Task views")}>
        {TAB_VALUES.map((value) => <button key={value} type="button" role="tab" aria-selected={tab === value} onClick={() => { setTab(value); setPage(1); }}>{tabLabels[value]}</button>)}
      </div>

      {filtersOpen && <div className="task-filter-bar">
        <label><span>{t("پروژه", "Project")}</span><select value={projectId} onChange={(event) => { setProjectId(event.target.value); setPage(1); }}><option value="">{t("همه پروژه‌ها", "All projects")}</option>{(projectQuery.data ?? []).map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</select></label>
        <label><span>{t("مسئول", "Assignee")}</span><select value={assigneeId} onChange={(event) => { setAssigneeId(event.target.value); setPage(1); }}><option value="">{t("همه اعضا", "Anyone")}</option>{(membersQuery.data ?? []).map((member) => <option key={member.id} value={member.id}>{member.name ?? member.email}</option>)}</select></label>
        <label><span>{t("اولویت", "Priority")}</span><select value={priority} onChange={(event) => { setPriority(event.target.value as "" | TaskPriority); setPage(1); }}><option value="">{t("همه", "Any")}</option><option value="urgent">{t("فوری", "Urgent")}</option><option value="high">{t("زیاد", "High")}</option><option value="medium">{t("متوسط", "Medium")}</option><option value="low">{t("کم", "Low")}</option></select></label>
        <label><span>{t("وضعیت", "Status")}</span><select value={status} onChange={(event) => { setStatus(event.target.value as "" | TaskStatus); setPage(1); }}><option value="">{t("باز", "Any status")}</option><option value="todo">{t("برای انجام", "To do")}</option><option value="in_progress">{t("در حال انجام", "In progress")}</option><option value="done">{t("تکمیل‌شده", "Completed")}</option><option value="cancelled">{t("لغوشده", "Cancelled")}</option></select></label>
        <div className="task-filter-sort"><span>{t("مرتب‌سازی:", "Sort:")}</span><strong>{t("موعد انجام", "Due date")}</strong><ArrowDown size={12} /></div>
        {hasFilters && <button type="button" className="task-filter-clear" onClick={clearFilters}><X size={13} />{t("پاک کردن", "Clear")}</button>}
      </div>}

      <section className="product-table-panel">
        {tasks.isPending ? <div className="p-6"><LoadingBlock label={t("در حال بارگذاری وظایف…", "Loading tasks…")} /></div> : tasks.isError ? <div className="p-6"><p className="text-sm font-semibold">{t("بارگذاری وظایف ناموفق بود", "Could not load tasks")}</p><p className="mt-1 text-xs product-muted">{tasks.error.message}</p><button className="product-btn mt-4" onClick={() => void tasks.refetch()}>{t("تلاش دوباره", "Try again")}</button></div> : tasks.data.items.length ? <>
          <div className="product-table-scroll"><table className="product-table tasks-table"><thead><tr><th>{t("وظیفه", "TASK")}</th><th>{t("پروژه", "PROJECT")}</th><th>{t("مسئول", "ASSIGNEE")}</th><th>{t("موعد", "DUE DATE")}</th><th>{t("اولویت", "PRIORITY")}</th><th>{t("وضعیت", "STATUS")}</th></tr></thead><tbody>
            {tasks.data.items.map((task) => <tr key={task.id}>
              <td><div className="task-name-cell"><button type="button" className={`product-checkbox ${task.status === "done" ? "is-checked" : ""}`} aria-label={task.status === "done" ? `Reopen ${task.title}` : `Complete ${task.title}`} aria-pressed={task.status === "done"} disabled={update.isPending} onClick={() => update.mutate({ id: task.id, status: task.status === "done" ? "todo" : "done" })}>{task.status === "done" && <Check size={12} />}</button><div className="min-w-0"><button type="button" className={`task-title-button ${task.status === "done" ? "is-done" : ""}`} onClick={() => setViewing(task)}>{task.title}</button>{((task._count?.subtasks ?? 0) > 0 || (task._count?.comments ?? 0) > 0 || task.recurrenceDefinition) && <div className="mt-1 flex flex-wrap items-center gap-2 text-[10px] product-muted">{(task._count?.subtasks ?? 0) > 0 && <span className="inline-flex items-center gap-1"><ListTree size={11}/>{task._count!.subtasks}</span>}{(task._count?.comments ?? 0) > 0 && <span className="inline-flex items-center gap-1"><MessageCircle size={11}/>{task._count!.comments}</span>}{task.recurrenceDefinition && <span className="inline-flex items-center gap-1"><Repeat2 size={11}/>{t("تکرارشونده", "Recurring")}</span>}</div>}</div></div></td>
              <td>{task.project?.name ?? (task.projectId ? projectNames.get(task.projectId) : null) ?? <span className="product-muted">—</span>}</td>
              <td>{task.assignee ? <div className="task-assignee"><Avatar name={task.assignee.name} email={task.assignee.email} /><span>{task.assignee.name ?? task.assignee.email}</span></div> : <span className="product-muted">—</span>}</td>
              <td><span className="task-due-date">{formatProductDate(task.dueAt, locale, timezone)}</span></td>
              <td><ProductBadge tone={task.priority === "urgent" || task.priority === "high" ? "red" : task.priority === "medium" ? "amber" : "green"}>{t(task.priority === "urgent" ? "فوری" : task.priority === "high" ? "زیاد" : task.priority === "medium" ? "متوسط" : "کم", task.priority[0]!.toUpperCase() + task.priority.slice(1))}</ProductBadge></td>
              <td><ProductBadge tone={task.status === "done" ? "green" : task.status === "in_progress" ? "violet" : task.status === "cancelled" ? "red" : "neutral"}>{t(task.status === "todo" ? "برای انجام" : task.status === "in_progress" ? "در حال انجام" : task.status === "done" ? "تکمیل‌شده" : "لغوشده", task.status === "todo" ? "To do" : task.status === "in_progress" ? "In progress" : task.status === "done" ? "Done" : "Cancelled")}</ProductBadge></td>
            </tr>)}
          </tbody></table></div>
          <div className="product-table-footer"><span>{t(`نمایش ${tasks.data.items.length} از ${tasks.data.meta.total} وظیفه`, `Showing ${tasks.data.items.length} of ${tasks.data.meta.total} tasks`)}</span><div><span>{t("ردیف در صفحه", "Rows per page")}: 10</span><button type="button" disabled={page <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))}>‹</button><strong>{page}</strong><button type="button" disabled={page >= tasks.data.meta.totalPages} onClick={() => setPage((value) => value + 1)}>›</button></div></div>
        </> : <EmptyPanel title={t("وظیفه‌ای پیدا نشد", "No tasks found")} description={t("فیلترها را تغییر بده یا اولین وظیفه را ایجاد کن.", "Adjust your filters or create your first task.")} action={<button type="button" className="product-btn primary" onClick={() => setCreating(true)}><Plus size={14} />{t("وظیفه جدید", "New task")}</button>} />}
      </section>

      <TaskDetailDialog task={viewing} open={viewing !== null} onClose={() => setViewing(null)} onEdit={(selected) => { setViewing(null); setEditing(selected); }} />
      <TaskFormDialog open={creating} onClose={() => setCreating(false)} />
      <TaskFormDialog open={editing !== null} onClose={() => setEditing(null)} task={editing} />
    </div>
  );
}

