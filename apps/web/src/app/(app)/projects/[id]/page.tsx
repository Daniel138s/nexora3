"use client";

import Link from "next/link";
import { useMemo, type CSSProperties } from "react";
import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { ArrowLeft, CalendarDays, CheckCircle2, Circle, Flag, GitBranch, ListTodo } from "lucide-react";
import { ProductBadge, ProgressTrack } from "@/components/product/shared";
import { useLanguage } from "@/components/i18n/language-provider";

type Timeline = {
  project: { id: string; name: string; description: string | null; status: string; dueAt?: string | null };
  milestones: Array<{ id: string; name: string; description?: string | null; status: string; startAt?: string | null; dueAt?: string | null; _count?: { tasks: number } }>;
  tasks: Array<{ id: string; title: string; status: string; priority: string; startAt?: string | null; dueAt?: string | null; estimatedMinutes?: number | null; assignee?: { name: string | null; email: string } | null; projectMilestone?: { name: string } | null }>;
  summary: { totalTasks: number; completedTasks: number; progressPercent: number; tasksByStatus: Record<string, number> };
  dependencies: Array<{ taskId: string; dependsOnId: string }>;
};

const formatDate = (value?: string | null, locale: "fa" | "en" = "en") => value ? new Intl.DateTimeFormat(locale === "fa" ? "fa-IR" : "en-US", { month: "short", day: "numeric" }).format(new Date(value)) : "—";
const statusTone = (status: string) => status === "done" ? "green" : status === "in_progress" ? "blue" : "neutral";
const priorityTone = (priority: string) => priority === "urgent" || priority === "high" ? "red" : priority === "medium" ? "amber" : "green";
const dayMs = 86_400_000;

function dayStart(value: string) {
  const date = new Date(value);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}
function dateLabel(value: number, locale: "fa" | "en") {
  return new Intl.DateTimeFormat(locale === "fa" ? "fa-IR" : "en-US", { month: "short", day: "numeric" }).format(new Date(value));
}

export default function ProjectDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { locale, t } = useLanguage();
  const q = useQuery({ queryKey: ["project-timeline", id], queryFn: () => api.get<Timeline>(`/projects/${id}/timeline`), enabled: !!id });
  const data = q.data;
  const timeline = useMemo(() => {
    if (!data) return null;
    const dates = [
      ...data.milestones.flatMap((item) => [item.startAt, item.dueAt]).filter((value): value is string => Boolean(value)),
      ...data.tasks.flatMap((item) => [item.startAt, item.dueAt]).filter((value): value is string => Boolean(value)),
    ].map(dayStart);
    const now = dayStart(new Date().toISOString());
    const start = dates.length ? Math.min(...dates) : now;
    const end = dates.length ? Math.max(...dates) : now + 13 * dayMs;
    const rangeStart = Math.floor(start / dayMs) * dayMs;
    const rangeEnd = Math.max(rangeStart + 13 * dayMs, Math.ceil(end / dayMs) * dayMs + 6 * dayMs);
    const days = Math.min(60, Math.max(14, Math.ceil((rangeEnd - rangeStart) / dayMs)));
    const ticks = Array.from({ length: Math.ceil(days / 7) + 1 }, (_, index) => ({ day: Math.min(days - 1, index * 7), label: dateLabel(rangeStart + Math.min(days - 1, index * 7) * dayMs, locale) })).filter((tick, index, list) => index === 0 || tick.day > list[index - 1]!.day);
    const position = (startValue?: string | null, endValue?: string | null) => {
      const startAt = startValue ? dayStart(startValue) : endValue ? dayStart(endValue) : null;
      const endAt = endValue ? dayStart(endValue) : startValue ? dayStart(startValue) : null;
      if (startAt === null || endAt === null) return null;
      const left = Math.max(0, Math.min(100, ((startAt - rangeStart) / (days * dayMs)) * 100));
      const right = Math.max(left, Math.min(100, ((endAt - rangeStart + dayMs) / (days * dayMs)) * 100));
      const width = Math.max(1.2, right - left);
      return { left, width, point: !startValue || !endValue || startAt === endAt };
    };
    return { rangeStart, days, ticks, position };
  }, [data, locale]);

  if (q.isPending) return <div className="project-detail-page"><div className="project-detail-loading">{t("در حال بارگذاری پروژه…", "Loading project workspace…")}</div></div>;
  if (q.isError || !data || !timeline) return <div className="project-detail-page"><Link href="/projects" className="project-detail-back"><ArrowLeft size={15} />{t("بازگشت به پروژه‌ها", "Back to projects")}</Link><div className="project-detail-loading is-error">{t("پروژه بارگذاری نشد. دسترسی فضای کاری را بررسی کن.", "Project could not be loaded. Check your workspace access and try again.")}</div></div>;

  return <div className="project-detail-page">
    <div className="project-detail-breadcrumb"><Link href="/projects"><ArrowLeft size={14} />{t("پروژه‌ها", "Projects")}</Link><span>/</span><span>{data.project.name}</span></div>
    <header id="project-summary" className="project-detail-header"><div className="project-detail-title"><span className="project-detail-icon"><ListTodo size={20} /></span><div><h1>{data.project.name}</h1><p>{data.project.description || t("فضای اختصاصی برای هماهنگی کارها و تحویل پروژه.", "Keep the team aligned on scope, delivery and next steps.")}</p></div></div><div className="project-detail-actions"><ProductBadge tone={data.project.status === "active" ? "green" : "neutral"}>{data.project.status === "active" ? t("در جریان", "In progress") : t("بایگانی‌شده", "Archived")}</ProductBadge></div></header>

    <nav className="project-detail-tabs" aria-label={t("بخش‌های پروژه", "Project sections")}><a href="#project-summary">{t("نمای کلی", "Overview")}</a><a href="#project-tasks">{t("وظایف", "Tasks")}</a><a href="#project-timeline" className="is-active">{t("خط زمانی", "Timeline")}</a><Link href={`/documents?project=${id}`}>{t("اسناد", "Docs")}</Link></nav>

    <section className="project-detail-stats"><article><small>{t("پیشرفت", "Progress")}</small><strong>{data.summary.progressPercent}%</strong><ProgressTrack value={data.summary.progressPercent} tone="green" /></article><article><small>{t("وظایف تکمیل‌شده", "Tasks completed")}</small><strong>{data.summary.completedTasks}<em> / {data.summary.totalTasks}</em></strong></article><article><small>{t("نقاط عطف", "Milestones")}</small><strong>{data.milestones.length}</strong></article><article><small>{t("وابستگی‌ها", "Dependencies")}</small><strong>{data.dependencies.length}</strong></article></section>

    <div className="project-detail-grid">
      <section id="project-timeline" className="project-gantt-panel">
        <div className="project-gantt-heading"><div><h2>{t("برنامه تحویل پروژه", "Project timeline")}</h2><p>{t("فازها، نقاط عطف و وظایف زمان‌بندی‌شده.", "Milestones and scheduled work across the delivery window.")}</p></div><span>{data.tasks.length} {t("وظیفه", "tasks")}</span></div>
        <div className="project-gantt-scroll"><div className="project-gantt" style={{ "--gantt-days": timeline.days } as CSSProperties}>
          <div className="project-gantt-header"><div>{t("آیتم", "ITEM")}</div><div className="project-gantt-date-axis">{timeline.ticks.map((tick) => <span key={tick.day} style={{ left: `${tick.day / timeline.days * 100}%` }}>{tick.label}</span>)}</div></div>
          {data.milestones.map((milestone) => {
            const bar = timeline.position(milestone.startAt, milestone.dueAt);
            return <div className="project-gantt-row is-milestone" key={milestone.id}><div className="project-gantt-label"><span className="project-gantt-milestone-icon"><Flag size={14} /></span><span><strong>{milestone.name}</strong><small>{milestone._count?.tasks ?? 0} {t("وظیفه مرتبط", "linked tasks")}</small></span></div><div className="project-gantt-track">{bar && <span className={`project-gantt-bar milestone-${milestone.status}`} style={{ left: `${bar.left}%`, width: `${bar.width}%` }} title={`${milestone.name} · ${formatDate(milestone.dueAt, locale)}`} />}</div></div>;
          })}
          {data.tasks.map((task, index) => {
            const bar = timeline.position(task.startAt, task.dueAt);
            return <div className="project-gantt-row" key={task.id}><div className="project-gantt-label"><span className={`project-gantt-task-icon status-${task.status}`}>{task.status === "done" ? <CheckCircle2 size={14} /> : <Circle size={14} />}</span><span><strong>{task.title}</strong><small>{task.projectMilestone?.name ?? task.assignee?.name ?? task.assignee?.email ?? t("بدون مسئول", "Unassigned")}</small></span></div><div className="project-gantt-track">{bar && <span className={`project-gantt-bar task-tone-${index % 4} ${bar.point ? "is-point" : ""}`} style={{ left: `${bar.left}%`, width: `${bar.width}%` }} title={`${task.title} · ${formatDate(task.startAt, locale)} – ${formatDate(task.dueAt, locale)}`} />}</div></div>;
          })}
          {!data.milestones.length && !data.tasks.length && <div className="project-gantt-empty">{t("هنوز آیتمی برای نمایش در خط زمانی وجود ندارد.", "No timeline items yet. Add tasks and milestones to build your delivery plan.")}</div>}
        </div></div>
      </section>

      <aside className="project-detail-aside"><section className="project-detail-side-card"><h2>{t("وضعیت وظایف", "Task status")}</h2>{Object.entries(data.summary.tasksByStatus).map(([key, value]) => <div className="project-status-row" key={key}><div><span>{key.replaceAll("_", " ")}</span><strong>{value}</strong></div><ProgressTrack value={data.summary.totalTasks ? value / data.summary.totalTasks * 100 : 0} tone={statusTone(key)} /></div>)}</section><section className="project-detail-side-card"><div className="project-side-title"><GitBranch size={15} /><h2>{t("وابستگی‌ها", "Dependencies")}</h2></div><strong className="project-side-number">{data.dependencies.length}</strong><p>{t("ارتباط ثبت‌شده بین وظایف این پروژه.", "Task relationships recorded in this project.")}</p></section><section className="project-detail-side-card"><div className="project-side-title"><CalendarDays size={15} /><h2>{t("موعد تحویل", "Delivery date")}</h2></div><strong className="project-side-date">{formatDate(data.project.dueAt, locale)}</strong></section></aside>
    </div>

    <section id="project-tasks" className="project-detail-task-table"><div className="project-gantt-heading"><div><h2>{t("وظایف پروژه", "Project tasks")}</h2><p>{t("وضعیت، اولویت و موعد هر وظیفه.", "Status, priority and due date for each task.")}</p></div><span>{data.tasks.length} {t("مورد", "items")}</span></div><div className="project-detail-task-scroll"><table><thead><tr><th>{t("وظیفه", "Task")}</th><th>{t("وضعیت", "Status")}</th><th>{t("اولویت", "Priority")}</th><th>{t("مسئول", "Assignee")}</th><th>{t("موعد", "Due date")}</th></tr></thead><tbody>{data.tasks.map((task) => <tr key={task.id}><td><strong>{task.title}</strong></td><td><ProductBadge tone={statusTone(task.status)}>{task.status.replaceAll("_", " ")}</ProductBadge></td><td><ProductBadge tone={priorityTone(task.priority)}>{task.priority}</ProductBadge></td><td>{task.assignee?.name ?? task.assignee?.email ?? "—"}</td><td>{formatDate(task.dueAt, locale)}</td></tr>)}</tbody></table></div></section>
  </div>;
}
