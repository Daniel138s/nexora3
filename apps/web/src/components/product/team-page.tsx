"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Mail, Plus, Activity, AlertTriangle, BrainCircuit, Clock3 } from "lucide-react";
import { Dialog } from "@/components/ui/dialog";
import { api } from "@/lib/api/client";
import { useToast } from "@/components/ui/toast";
import { useWorkspace } from "@/components/workspace/workspace-provider";
import { useLanguage } from "@/components/i18n/language-provider";
import type { TeamIntelligence, TeamCapacityMember, TeamCapacityStatus } from "@/lib/api/types";
import { Avatar, EmptyPanel, MetricCard, ProductBadge, ProductHeader, ProgressTrack } from "./shared";

type Invitation = { id: string; email: string; role: string; expiresAt: string; createdAt: string; token: string };

export function TeamProductPage() {
  const { t } = useLanguage();
  const { activeWorkspace } = useWorkspace();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [inviteOpen, setInviteOpen] = useState(false);
  const [teamView, setTeamView] = useState<"members" | "workload" | "roles">("members");
  const [inviteResult, setInviteResult] = useState<Invitation | null>(null);
  useEffect(() => {
    const onInvite = () => openInvite();
    window.addEventListener("nexora:invite-member", onInvite);
    if (new URLSearchParams(window.location.search).get("invite") === "1") {
      openInvite();
      window.history.replaceState({}, "", window.location.pathname);
    }
    return () => window.removeEventListener("nexora:invite-member", onInvite);
  }, []);
  const capacity = useQuery({
    queryKey: ["team-intelligence", activeWorkspace?.id],
    enabled: Boolean(activeWorkspace?.id),
    staleTime: 60_000,
    queryFn: () => api.get<TeamIntelligence>("/analytics/team-intelligence"),
  });
  const capacityMembers = capacity.data?.members ?? [];
  const measurableMembers = capacityMembers.filter((member) => member.workloadPercent !== null);
  const averageWorkload = measurableMembers.length
    ? Math.round(measurableMembers.reduce((sum, member) => sum + (member.workloadPercent ?? 0), 0) / measurableMembers.length)
    : null;
  const availableCount = capacityMembers.filter((member) => member.availabilityStatus === "available").length;
  const nearCapacityCount = capacityMembers.filter((member) => member.availabilityStatus === "near_capacity").length;
  const overCapacityCount = capacityMembers.filter((member) => member.availabilityStatus === "over_capacity").length;
  const canInvite = activeWorkspace?.role === "owner" || activeWorkspace?.role === "admin";
  const visibleMembers = teamView === "workload" ? [...capacityMembers].sort((a, b) => (b.workloadPercent ?? -1) - (a.workloadPercent ?? -1)) : capacityMembers;
  const roleGroups = (["owner", "admin", "member", "guest"] as const).map((role) => ({ role, members: capacityMembers.filter((member) => member.role === role) }));

  function openInvite() { setInviteResult(null); setInviteOpen(true); }
  async function createInvitation(input: { email: string; role: "member" | "admin" | "guest" }) {
    if (!activeWorkspace) throw new Error(t("فضای کاری انتخاب نشده است.", "No workspace is selected."));
    const result = await api.post<Invitation>(`/workspaces/${activeWorkspace.id}/invitations`, input);
    setInviteResult(result);
    await queryClient.invalidateQueries({ queryKey: ["team-intelligence", activeWorkspace.id] });
    toast.success(t("دعوت‌نامه ایجاد شد", "Invitation created"));
  }
  async function copyInviteLink() {
    if (!inviteResult?.token) return;
    const url = `${window.location.origin}/invite?token=${encodeURIComponent(inviteResult.token)}`;
    try { await navigator.clipboard.writeText(url); toast.success(t("لینک دعوت کپی شد", "Invitation link copied")); }
    catch { toast.error(t("کپی خودکار در دسترس نیست؛ لینک را انتخاب و کپی کن.", "Clipboard access is unavailable. Select and copy the link.")); }
  }

  return (
    <div className="product-page team-page">
      <ProductHeader title={t("تیم", "Team")} subtitle={t("ظرفیت کاری و همکاری اعضای فضای کاری را ببین.", "Understand workload and collaboration across your workspace.")} action={<button type="button" className="product-btn primary" onClick={openInvite} disabled={!canInvite}><Plus size={15} />{t("دعوت از عضو", "Invite member")}</button>} />

      <div className="product-metrics-grid team-metrics-grid">
        <MetricCard label={t("اعضای تیم", "Team members")} value={capacity.data?.members.length ?? "—"} detail={activeWorkspace?.name ?? t("فضای کاری فعلی", "Current workspace")} tone="violet" />
        <MetricCard label={t("در دسترس این هفته", "Available this week")} value={capacity.isPending || capacity.isError ? "—" : availableCount} detail={capacity.isError ? t("داده در دسترس نیست", "Capacity data unavailable") : t(`${nearCapacityCount + overCapacityCount} نفر نزدیک یا بالاتر از ظرفیت`, `${nearCapacityCount + overCapacityCount} near or over capacity`)} tone="green" />
        <MetricCard label={t("میانگین بار کاری", "Average workload")} value={averageWorkload === null ? "—" : `${averageWorkload}%`} detail={t("بر اساس برنامه ۷ روز آینده", "Based on the next 7 days")} tone="blue" />
      </div>

      {capacity.data && <section className="team-intelligence-grid" aria-label={t("هوشمندی تیم", "Team intelligence")}>
        <article className="team-intelligence-card team-intelligence-forecast">
          <div className="team-intelligence-card-heading"><span><Activity size={16} /></span><div><h2>{t("پیش‌بینی ظرفیت تیم", "Team capacity forecast")}</h2><small>{t("هفت روز آینده", "Next 7 days")}</small></div></div>
          <div className="team-intelligence-primary-value">{capacity.data.forecast.utilizationPercent === null ? "—" : `${capacity.data.forecast.utilizationPercent}%`}</div>
          <p>{t("میزان استفاده از ظرفیت قابل اندازه‌گیری", "Utilization of measurable shared capacity")}</p>
          <div className="team-intelligence-stats">
            <span><strong>{Math.round(capacity.data.forecast.totalCapacityMinutes / 60)}h</strong><small>{t("ظرفیت اعلام‌شده", "Declared capacity")}</small></span>
            <span><strong>{Math.round(capacity.data.forecast.totalDemandMinutes / 60)}h</strong><small>{t("تقاضای تخصیص‌یافته", "Assigned work demand")}</small></span>
            <span><strong>{capacity.data.forecast.overCapacityMembers}</strong><small>{t("بالاتر از ظرفیت", "Over capacity")}</small></span>
          </div>
          <div className="team-intelligence-footnote">{capacity.data.forecast.confidence === "insufficient_data" ? t("داده کافی برای پیش‌بینی وجود ندارد.", "There is not enough shared data for a forecast.") : capacity.data.forecast.confidence === "partial" ? t(`${capacity.data.forecast.unmeasuredMembers} عضو ظرفیت خود را به اشتراک نگذاشته یا تنظیم نکرده‌اند.`, `${capacity.data.forecast.unmeasuredMembers} members have not shared or configured availability.`) : t("تمام اعضا در این برآورد ظرفیت قابل اندازه‌گیری دارند.", "All members have measurable shared capacity.")}</div>
        </article>
        <article className="team-intelligence-card">
          <div className="team-intelligence-card-heading"><span><AlertTriangle size={16} /></span><div><h2>{t("تعادل بار کاری", "Workload balance")}</h2><small>{t("بر اساس ظرفیت به‌اشتراک‌گذاشته‌شده", "Based on shared availability")}</small></div></div>
          <div className="team-intelligence-balance-row"><strong>{capacity.data.forecast.workloadSpreadPercent === null ? "—" : `${capacity.data.forecast.workloadSpreadPercent}%`}</strong><span>{t("اختلاف بین بیشترین و کمترین بار قابل اندازه‌گیری", "Spread between highest and lowest measurable workload")}</span></div>
          <div className="team-intelligence-stats">
            <span><strong>{capacity.data.forecast.nearCapacityMembers}</strong><small>{t("نزدیک ظرفیت", "Near capacity")}</small></span>
            <span><strong>{capacity.data.forecast.unassignedOpenTasks}</strong><small>{t("تسک بدون مسئول", "Unassigned tasks")}</small></span>
            <span><strong>{Math.round(capacity.data.forecast.unassignedEstimatedMinutes / 60)}h</strong><small>{t("زمان تخمینی", "Estimated effort")}</small></span>
          </div>
          <div className="team-intelligence-footnote">{t("این شاخص برای شناسایی عدم تعادل است و رتبه‌بندی عملکرد افراد نیست.", "This is an imbalance signal, not an individual performance ranking.")}</div>
        </article>
        <article className="team-intelligence-card team-intelligence-delivery">
          <div className="team-intelligence-card-heading"><span><Clock3 size={16} /></span><div><h2>{t("سیگنال‌های تحویل کار", "Delivery signals")}</h2><small>{t("۳۰ روز گذشته · بدون امتیازدهی", "Last 30 days · no scoring")}</small></div></div>
          <div className="team-delivery-list">{capacity.data.deliverySignals.slice().sort((a,b) => a.name.localeCompare(b.name)).map((signal) => <div key={signal.userId}><span>{signal.name}</span><strong>{signal.completedTasksLast30Days}</strong><small>{t("تکمیل‌شده", "completed")}</small></div>)}</div>
          <div className="team-intelligence-footnote">{t("تعداد تکمیل‌شده‌ها به‌تنهایی معیار کیفیت یا بهره‌وری نیست.", "Completion counts alone do not measure quality or productivity.")}</div>
        </article>
      </section>}

      {capacity.data?.canViewAllocationRecommendations && <section className="team-intelligence-card team-allocation-panel">
        <div className="team-intelligence-card-heading"><span><BrainCircuit size={16} /></span><div><h2>{t("پیشنهاد هوشمند تخصیص کار", "Intelligent work allocation")}</h2><small>{t("پیشنهادهای مبتنی بر ظرفیت آزاد · فقط برای مدیران", "Capacity-based suggestions · managers only")}</small></div></div>
        {capacity.data.recommendations.length ? <div className="team-allocation-list">{capacity.data.recommendations.map((recommendation) => <article key={recommendation.task.id} className="team-allocation-item">
          <div className="team-allocation-task"><strong>{recommendation.task.title}</strong><span>{recommendation.task.priority.toUpperCase()} · {recommendation.task.estimatedMinutes ? `${recommendation.task.estimatedMinutes} ${t("دقیقه", "min")}` : t("بدون تخمین زمان", "No estimate")}</span></div>
          <p>{recommendation.reason}</p>
          {recommendation.status === "candidates_found" ? <div className="team-allocation-candidates">{recommendation.candidates.map((candidate) => <div key={candidate.userId}><strong>{candidate.name}</strong><span>{candidate.capacityFitScore}% {t("تناسب ظرفیت", "capacity fit")}</span><small>{Math.round(candidate.headroomMinutes / 60)}h {t("ظرفیت باقی‌مانده", "headroom")}</small></div>)}</div> : <ProductBadge tone={recommendation.status === "needs_estimate" ? "amber" : "neutral"}>{recommendation.status === "needs_estimate" ? t("نیازمند تخمین", "Estimate needed") : t("ظرفیت کافی پیدا نشد", "No available capacity")}</ProductBadge>}
        </article>)}</div> : <div className="product-panel-state">{capacity.data.forecast.unassignedOpenTasks > 0 ? t("تسک بدون مسئول وجود دارد، اما موردی با شرایط پیشنهاد در افق هفت‌روزه پیدا نشد.", "Unassigned tasks exist, but none currently meets the recommendation horizon and eligibility rules.") : t("در حال حاضر تسک بازِ بدون مسئول وجود ندارد.", "There are no unassigned open tasks.")}</div>}
        <div className="team-intelligence-footnote">{t("پیشنهادها فقط بر اساس ظرفیت اعلام‌شده رتبه‌بندی می‌شوند؛ مهارت‌ها هنوز در مدل داده ثبت نمی‌شوند. هیچ تسکی خودکار واگذار نخواهد شد.", "Suggestions are ranked by declared capacity only; skills are not yet represented in the data model. No task is reassigned automatically.")}</div>
      </section>}

      <div className="team-v18-toolbar"><div className="team-v18-tabs" role="tablist" aria-label={t("نمای تیم", "Team view")}><button type="button" role="tab" aria-selected={teamView === "members"} onClick={() => setTeamView("members")}>{t("اعضا", "Members")}</button><button type="button" role="tab" aria-selected={teamView === "workload"} onClick={() => setTeamView("workload")}>{t("بار کاری", "Workload")}</button><button type="button" role="tab" aria-selected={teamView === "roles"} onClick={() => setTeamView("roles")}>{t("نقش‌ها", "Roles")}</button></div><span>{activeWorkspace?.name ?? "NEXORA"}</span></div>
      <section className="product-table-panel team-table-panel">
        <div className="product-panel-heading team-table-heading"><h2>{teamView === "roles" ? t("نقش‌های فضای کاری", "Workspace roles") : teamView === "workload" ? t("توزیع بار کاری", "Workload distribution") : t("اعضای فضای کاری", "Workspace members")}</h2><span>{capacityMembers.length} {t("عضو", "members")}</span></div>
        {capacity.isPending ? <div className="product-panel-state">{t("در حال محاسبه ظرفیت اعضا…", "Calculating team capacity…")}</div> : capacity.isError ? <div className="product-panel-state">{t("اطلاعات ظرفیت تیم بارگذاری نشد.", "Team capacity could not be loaded.")} <button type="button" onClick={() => void capacity.refetch()}>{t("تلاش دوباره", "Try again")}</button></div> : capacityMembers.length ? teamView === "roles" ? <div className="team-v18-role-grid">{roleGroups.map(({ role, members }) => <article key={role} className="team-v18-role-card"><div><strong>{role[0]!.toUpperCase() + role.slice(1)}</strong><span>{members.length}</span></div><p>{members.length ? members.map((member) => member.user.name ?? member.user.email).join(", ") : t("عضوی با این نقش وجود ندارد.", "No members with this role.")}</p></article>)}</div> : <div className="product-table-scroll"><table className="product-table team-table"><thead><tr><th>{t("عضو", "MEMBER")}</th><th>{t("نقش", "ROLE")}</th><th>{t("بار کاری", "WORKLOAD")}</th><th>{t("دسترس‌پذیری", "AVAILABILITY")}</th><th>{t("وظایف", "TASKS")}</th></tr></thead><tbody>
          {visibleMembers.map((member) => <TeamCapacityRow key={member.user.id} member={member} t={t} />)}
        </tbody></table></div> : <EmptyPanel title={t("هنوز عضوی اضافه نشده", "No teammates yet")} description={t("با دعوت از همکارانت، فضای کاری را به یک محیط مشترک تبدیل کن.", "Invite teammates to turn this workspace into a shared place to work.")} action={canInvite ? <button className="product-btn primary" onClick={openInvite}><Plus size={14} />{t("دعوت از هم‌تیمی", "Invite teammate")}</button> : undefined} />}
        <div className="team-table-note">{t("بار کاری شامل بازه‌های تیمی، رویدادهای تقویمِ صراحتاً به‌اشتراک‌گذاشته‌شده و زمان تخمینیِ تسک‌های هنوز زمان‌بندی‌نشده است. جزئیات تقویم شخصی نمایش داده نمی‌شود.", "Workload includes team schedule blocks, calendar events explicitly shared by each member, and remaining effort from unscheduled tasks. Personal calendar details are never shown.")}</div>
      </section>

      <InviteMemberDialog open={inviteOpen} onClose={() => setInviteOpen(false)} onCreate={createInvitation} invitation={inviteResult} onCopy={() => void copyInviteLink()} canInviteAdmin={activeWorkspace?.role === "owner"} />
    </div>
  );
}

function TeamCapacityRow({ member, t }: { member: TeamCapacityMember; t: (fa: string, en: string) => string }) {
  const statusLabels: Record<TeamCapacityStatus, [string, string]> = {
    available: ["در دسترس", "Available"],
    near_capacity: ["نزدیک ظرفیت", "Near capacity"],
    over_capacity: ["بالاتر از ظرفیت", "Over capacity"],
    not_configured: ["تنظیم نشده", "Not configured"],
    not_shared: ["به‌اشتراک‌گذاشته‌نشده", "Not shared"],
  };
  const tone = member.availabilityStatus === "over_capacity" ? "red" : member.availabilityStatus === "near_capacity" ? "amber" : member.availabilityStatus === "available" ? "green" : "neutral";
  const roleTone = member.role === "owner" ? "violet" : member.role === "admin" ? "blue" : "neutral";
  const workloadTone = member.workloadPercent === null ? "neutral" : member.workloadPercent >= 100 ? "red" : member.workloadPercent >= 85 ? "amber" : "green";
  return (
    <tr>
      <td><div className="team-member-cell"><Avatar name={member.user.name} email={member.user.email} /><span><strong>{member.user.name ?? member.user.email}</strong><small>{member.user.email}</small></span></div></td>
      <td><ProductBadge tone={roleTone}>{t(member.role === "owner" ? "مالک" : member.role === "admin" ? "مدیر" : member.role === "guest" ? "مهمان" : "عضو", member.role[0]!.toUpperCase() + member.role.slice(1))}</ProductBadge></td>
      <td><div className="team-load-cell"><ProgressTrack value={member.workloadPercent ?? 0} tone={workloadTone} /><strong>{member.workloadPercent === null ? "—" : `${member.workloadPercent}%`}</strong></div></td>
      <td><ProductBadge tone={tone}>{t(statusLabels[member.availabilityStatus][0], statusLabels[member.availabilityStatus][1])}</ProductBadge></td>
      <td className="team-task-count">{member.openTasks}</td>
    </tr>
  );
}

function InviteMemberDialog({ open, onClose, onCreate, invitation, onCopy, canInviteAdmin }: { open: boolean; onClose: () => void; onCreate: (input: { email: string; role: "member" | "admin" | "guest" }) => Promise<void>; invitation: Invitation | null; onCopy: () => void; canInviteAdmin: boolean }) {
  const { t } = useLanguage();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"member" | "admin" | "guest">("member");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) { setError(t("یک ایمیل معتبر وارد کن.", "Enter a valid email address.")); return; }
    setPending(true);
    try { await onCreate({ email: email.trim(), role }); }
    catch (cause) { setError(cause instanceof Error ? cause.message : t("ارسال دعوت‌نامه ناموفق بود.", "Could not create the invitation.")); }
    finally { setPending(false); }
  }
  return <Dialog open={open} onClose={onClose} title={t("دعوت از هم‌تیمی", "Invite a teammate")} description={t("یک دعوت‌نامه برای پیوستن به این فضای کاری بساز.", "Create an invitation to join this workspace.")} size="md" footer={invitation ? <button type="button" className="product-btn primary" onClick={onClose}>{t("انجام شد", "Done")}</button> : <><button type="button" className="product-btn" onClick={onClose}>{t("انصراف", "Cancel")}</button><button type="submit" form="invite-member-form" className="product-btn primary" disabled={pending}>{pending ? t("در حال ارسال…", "Sending…") : t("ایجاد دعوت‌نامه", "Create invitation")}</button></>}>
    {invitation ? <div className="invite-success"><span><Mail size={18} /></span><strong>{t("دعوت‌نامه آماده است", "Invitation is ready")}</strong><p>{t(`دعوت‌نامه برای ${invitation.email} ایجاد شد. می‌توانی لینک را برای او بفرستی.`, `An invitation for ${invitation.email} has been created. Share the link with them.`)}</p><div className="invite-link-row"><input readOnly value={`${typeof window !== "undefined" ? window.location.origin : ""}/invite?token=${invitation.token}`} /><button type="button" className="product-btn" onClick={onCopy}><Copy size={14} />{t("کپی", "Copy")}</button></div><small>{t("این لینک تا ۷ روز معتبر است.", "This link expires in 7 days.")}</small></div> : <form id="invite-member-form" className="product-dialog-form" onSubmit={submit}><label>{t("آدرس ایمیل", "Email address")}<input autoFocus type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="name@company.com" /></label><label>{t("نقش", "Role")}<select value={role} onChange={(event) => setRole(event.target.value as typeof role)}><option value="member">{t("عضو", "Member")}</option><option value="guest">{t("مهمان", "Guest")}</option>{canInviteAdmin && <option value="admin">{t("مدیر", "Admin")}</option>}</select></label><p className="product-form-hint">{t("عضو می‌تواند در وظایف و پروژه‌ها همکاری کند. مهمان دسترسی فقط‌خواندنی دارد.", "Members can collaborate on tasks and projects. Guests have read-only access.")}</p>{error && <p className="product-form-error">{error}</p>}</form>}
  </Dialog>;
}
