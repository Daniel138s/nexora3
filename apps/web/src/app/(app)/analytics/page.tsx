"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Activity, AlertTriangle, ArrowUpRight, BarChart3, RefreshCw, Users } from "lucide-react";
import { api } from "@/lib/api/client";
import { useLanguage } from "@/components/i18n/language-provider";
import { useWorkspace } from "@/components/workspace/workspace-provider";
import type { TeamCapacity } from "@/lib/api/types";
import { Avatar, EmptyPanel, MetricCard, ProductBadge, ProductHeader, ProgressTrack, formatMinutes } from "@/components/product/shared";

type Overview = {
  workspace: { id: string; name: string; type: string; timezone: string; _count: { members: number; projects: number; tasks: number; documents: number } };
  projects: Record<string, number>;
  tasks: Record<string, number>;
  risks: { overdueTasks: number; dueSoonTasks: number };
  completedLast30Days: number;
  completionTrend: Array<{ date: string; count: number }>;
  focus: { completedSessions: number; elapsedSeconds: number };
  recentActivity: Array<{ id: string; action: string; entityType: string; entityId: string; createdAt: string; actor: { id: string; name: string | null } | null; metadata?: unknown }>;
};

const statusColors: Record<string, string> = { todo: "#9aa3ad", in_progress: "#8ca9c8", done: "#829a83", cancelled: "#c97b73" };

export default function AnalyticsPage() {
  const { t, locale } = useLanguage();
  const { activeWorkspace } = useWorkspace();
  const overview = useQuery({ queryKey: ["analytics-overview", activeWorkspace?.id], enabled: Boolean(activeWorkspace?.id), queryFn: () => api.get<Overview>("/analytics/overview") });
  const capacity = useQuery({ queryKey: ["analytics-capacity", activeWorkspace?.id], enabled: Boolean(activeWorkspace?.id), queryFn: () => api.get<TeamCapacity>("/analytics/capacity") });
  const data = overview.data;
  const totalTasks = useMemo(() => Object.values(data?.tasks ?? {}).reduce((sum, value) => sum + value, 0), [data?.tasks]);
  const openTasks = (data?.tasks.todo ?? 0) + (data?.tasks.in_progress ?? 0);
  const focusHours = Math.round((data?.focus.elapsedSeconds ?? 0) / 360) / 10;
  const trend = data?.completionTrend ?? [];
  const maxTrend = Math.max(1, ...trend.map((item) => item.count));
  const points = trend.map((item, index) => ({
    x: trend.length <= 1 ? 300 : 28 + (index / (trend.length - 1)) * 544,
    y: 145 - (item.count / maxTrend) * 112,
    ...item,
  }));
  const polyline = points.map((point) => `${point.x},${point.y}`).join(" ");
  const formatActivity = (action: string) => {
    const labels: Record<string, [string, string]> = {
      "task.created": ["وظیفه جدید ایجاد شد", "Task created"],
      "task.updated": ["وظیفه به‌روزرسانی شد", "Task updated"],
      "task.completed": ["وظیفه تکمیل شد", "Task completed"],
      "task.comment_created": ["دیدگاه جدید ثبت شد", "Comment added"],
      "project.created": ["پروژه جدید ایجاد شد", "Project created"],
      "project.updated": ["پروژه به‌روزرسانی شد", "Project updated"],
      "document.created": ["سند جدید ایجاد شد", "Document created"],
      "document.updated": ["سند به‌روزرسانی شد", "Document updated"],
    };
    return labels[action] ? t(...labels[action]!) : action.replaceAll(".", " · ");
  };
  const dateLabel = (value: string) => new Intl.DateTimeFormat(locale === "fa" ? "fa-IR-u-ca-persian" : "en-US", { month: "short", day: "numeric" }).format(new Date(`${value}T12:00:00`));
  const statusLabels: Record<string, string> = { todo: t("برای انجام", "To do"), in_progress: t("در حال انجام", "In progress"), done: t("انجام‌شده", "Done"), cancelled: t("لغوشده", "Cancelled") };

  return (
    <div className="product-page analytics-v18-page space-y-5">
      <ProductHeader title={t("گزارش‌ها", "Reports")} subtitle={t("بینشی از بهره‌وری، پروژه‌ها و عملکرد تیم.", "Insights into productivity, project delivery and team performance.")} action={<button type="button" className="product-btn" onClick={() => { void overview.refetch(); void capacity.refetch(); }}><RefreshCw size={14}/>{t("به‌روزرسانی", "Refresh")}</button>} />
      {overview.isPending ? <div className="product-card p-10 text-center text-sm product-muted">{t("در حال جمع‌آوری داده‌های فضای کاری…", "Loading workspace metrics…")}</div> : overview.isError || !data ? <div className="product-card p-8 text-center"><AlertTriangle size={25} className="mx-auto text-amber-500"/><p className="mt-3 text-sm font-semibold">{t("تحلیل‌ها در دسترس نیستند", "Analytics are unavailable")}</p><p className="mt-1 text-xs product-muted">{overview.error?.message ?? t("اتصال به سرویس تحلیل ناموفق بود.", "Could not connect to analytics service.")}</p><button className="product-btn primary mt-4" onClick={() => void overview.refetch()}>{t("تلاش دوباره", "Try again")}</button></div> : <>
        <div className="product-metrics-grid">
          <MetricCard label={t("کل وظایف", "Total tasks")} value={totalTasks} detail={t(`${openTasks} وظیفه باز`, `${openTasks} open tasks`)} tone="violet" />
          <MetricCard label={t("تکمیل‌شده در ۳۰ روز", "Completed in 30 days")} value={data.completedLast30Days} detail={t("بر اساس تاریخ تکمیل واقعی", "Based on completion timestamps")} tone="green" />
          <MetricCard label={t("عقب‌افتاده", "Overdue tasks")} value={data.risks.overdueTasks} detail={t(`${data.risks.dueSoonTasks} موعد در ۷ روز آینده`, `${data.risks.dueSoonTasks} due in the next 7 days`)} tone={data.risks.overdueTasks ? "red" : "blue"} />
          <MetricCard label={t("زمان تمرکز", "Focus time")} value={`${focusHours}h`} detail={t(`${data.focus.completedSessions} نشست تکمیل‌شده`, `${data.focus.completedSessions} completed sessions`)} tone="blue" />
        </div>

        <div className="grid gap-4 xl:grid-cols-[minmax(0,1.35fr)_minmax(320px,.85fr)]">
          <section className="product-card p-5 sm:p-6">
            <div className="mb-5 flex items-center justify-between gap-3"><div><h2 className="text-sm font-bold">{t("روند تکمیل وظایف", "Task completion trend")}</h2><p className="mt-1 text-[11px] product-muted">{t("وظایف تکمیل‌شده در ۳۰ روز گذشته", "Tasks completed over the last 30 days")}</p></div><span className="rounded-lg bg-[#eef0f3] px-2.5 py-1 text-[10px] font-semibold text-[#566170]">30D</span></div>
            {points.length ? <><div className="h-[190px] w-full"><svg viewBox="0 0 600 170" role="img" aria-label={t("نمودار روند تکمیل وظایف", "Task completion trend chart")} className="h-full w-full overflow-visible"><defs><linearGradient id="analytics-area" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="#829a83" stopOpacity=".18"/><stop offset="100%" stopColor="#829a83" stopOpacity="0"/></linearGradient></defs>{[35,90,145].map((y) => <line key={y} x1="28" x2="572" y1={y} y2={y} stroke="var(--nexora-line)" strokeDasharray="4 5"/>)}<polygon points={`28,145 ${polyline} 572,145`} fill="url(#analytics-area)"/><polyline points={polyline} fill="none" stroke="#829a83" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"/>{points.map((point) => <circle key={point.date} cx={point.x} cy={point.y} r="3.5" fill="#829a83" stroke="white" strokeWidth="2"><title>{`${dateLabel(point.date)}: ${point.count}`}</title></circle>)}</svg></div><div className="mt-1 flex justify-between text-[10px] product-muted"><span>{dateLabel(trend[0]!.date)}</span><span>{dateLabel(trend[trend.length - 1]!.date)}</span></div></> : <EmptyPanel title={t("هنوز داده‌ای برای نمودار نیست", "No trend data yet")} description={t("با تکمیل وظایف، روند پیشرفت اینجا نمایش داده می‌شود.", "As tasks are completed, your delivery trend will appear here.")}/>}
          </section>

          <section className="product-card p-5 sm:p-6">
            <div className="mb-5 flex items-center gap-2"><BarChart3 size={16} className="text-[#586574]"/><h2 className="text-sm font-bold">{t("وضعیت وظایف", "Task status")}</h2></div>
            <div className="mb-5 flex h-3 overflow-hidden rounded-full bg-[var(--nexora-surface-soft)]">{Object.entries(data.tasks).map(([key, value]) => value > 0 ? <span key={key} style={{ width: `${value / Math.max(1, totalTasks) * 100}%`, background: statusColors[key] ?? "#9aa3b2" }}/> : null)}</div>
            <div className="space-y-4">{Object.entries(data.tasks).map(([key, value]) => <div key={key}><div className="mb-1.5 flex items-center justify-between"><span className="flex items-center gap-2 text-xs"><span className="h-2.5 w-2.5 rounded-full" style={{ background: statusColors[key] ?? "#9aa3b2" }}/>{statusLabels[key] ?? key}</span><strong className="text-xs tabular-nums">{value}</strong></div><ProgressTrack value={totalTasks ? value / totalTasks * 100 : 0} tone={key === "done" ? "green" : key === "in_progress" ? "blue" : key === "cancelled" ? "red" : "neutral"}/></div>)}</div>
            <div className="mt-6 grid grid-cols-2 gap-3 border-t pt-4" style={{ borderColor: "var(--nexora-line)" }}><div><p className="text-[10px] product-muted">{t("پروژه‌های فعال", "Active projects")}</p><p className="mt-1 text-xl font-bold">{data.projects.active ?? 0}</p></div><div><p className="text-[10px] product-muted">{t("اسناد", "Documents")}</p><p className="mt-1 text-xl font-bold">{data.workspace._count.documents}</p></div></div>
          </section>
        </div>

        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <section className="product-card overflow-hidden">
            <div className="flex items-center justify-between border-b p-5" style={{ borderColor: "var(--nexora-line)" }}><div className="flex items-center gap-2"><Users size={16} className="text-[#586574]"/><h2 className="text-sm font-bold">{t("ظرفیت اعضای تیم", "Team capacity")}</h2></div><ProductBadge tone="blue">7D</ProductBadge></div>
            {capacity.isPending ? <p className="p-5 text-xs product-muted">{t("در حال محاسبه ظرفیت…", "Calculating capacity…")}</p> : capacity.isError ? <div className="p-5 text-xs text-red-600">{t("ظرفیت تیم دریافت نشد.", "Team capacity could not be loaded.")} <button className="underline" onClick={() => void capacity.refetch()}>{t("تلاش دوباره", "Retry")}</button></div> : capacity.data?.members.length ? <div className="divide-y" style={{ borderColor: "var(--nexora-line)" }}>{capacity.data.members.map((member) => <div key={member.user.id} className="flex items-center gap-3 p-4"><Avatar name={member.user.name} email={member.user.email}/><div className="min-w-0 flex-1"><p className="truncate text-xs font-semibold">{member.user.name ?? member.user.email}</p><p className="mt-1 text-[10px] product-muted">{member.openTasks} {t("وظیفه باز", "open tasks")} · {formatMinutes(member.estimatedMinutes, locale)}</p></div><div className="w-28 shrink-0"><div className="mb-1 flex justify-between text-[10px]"><span className="product-muted">{t("بار کاری", "Load")}</span><strong>{member.workloadPercent === null ? "—" : `${member.workloadPercent}%`}</strong></div><ProgressTrack value={member.workloadPercent ?? 0} tone={member.workloadPercent !== null && member.workloadPercent >= 100 ? "red" : member.workloadPercent !== null && member.workloadPercent >= 85 ? "amber" : "green"}/></div></div>)}</div> : <div className="p-6"><EmptyPanel title={t("ظرفیت تیم در دسترس نیست", "No team capacity data")} description={t("برای فضای شخصی یا تیم خالی، داده‌ای برای مقایسه وجود ندارد.", "There is no member capacity to compare in this workspace yet.")}/></div>}
          </section>

          <section className="product-card overflow-hidden">
            <div className="flex items-center gap-2 border-b p-5" style={{ borderColor: "var(--nexora-line)" }}><Activity size={16} className="text-[#586574]"/><h2 className="text-sm font-bold">{t("فعالیت‌های اخیر", "Recent activity")}</h2></div>
            {data.recentActivity.length ? <div className="divide-y" style={{ borderColor: "var(--nexora-line)" }}>{data.recentActivity.map((item) => <div key={item.id} className="flex items-start gap-3 p-4"><span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-[#eef1f3] text-[#566170]"><ArrowUpRight size={15}/></span><div className="min-w-0 flex-1"><p className="text-xs font-semibold">{formatActivity(item.action)}</p><p className="mt-1 text-[10px] product-muted">{item.actor?.name ?? t("عضو فضای کاری", "Workspace member")} · {new Intl.DateTimeFormat(locale === "fa" ? "fa-IR" : "en-US", { dateStyle: "medium", timeStyle: "short" }).format(new Date(item.createdAt))}</p></div></div>)}</div> : <div className="p-8"><EmptyPanel title={t("هنوز فعالیتی ثبت نشده", "No recent activity")} description={t("فعالیت‌های فضای کاری در این قسمت نمایش داده می‌شوند.", "Workspace activity will appear here as work progresses.")}/></div>}
          </section>
        </div>
      </>}
    </div>
  );
}
