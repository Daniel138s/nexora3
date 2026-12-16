"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLanguage } from "@/components/i18n/language-provider";
import { readFormError, type FormError } from "@/components/layout/auth-form-helpers";
import { Dialog } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/form";
import { Button, Input } from "@/components/ui/primitives";
import { useToast } from "@/components/ui/toast";
import { useCreateGoal, useGoals, useUpdateGoal } from "@/features/goals/queries";
import { api } from "@/lib/api/client";
import type { GoalDetail, Project } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/auth-context";
import { useWorkspace } from "@/components/workspace/workspace-provider";
import { localDate } from "@/lib/tz";

export function GoalFormDialog({ open, onClose, goal, onCreated }: { open: boolean; onClose: () => void; goal?: GoalDetail | null; onCreated?: (id: string) => void }) {
  const { t } = useLanguage();
  const { user } = useAuth();
  const { activeWorkspace } = useWorkspace();
  const timezone = activeWorkspace?.timezone ?? user?.timezone ?? "UTC";
  const toast = useToast();
  const create = useCreateGoal();
  const update = useUpdateGoal();
  const goals = useGoals();
  const projects = useQuery({ queryKey: ["projects", "goal-form", activeWorkspace?.id], enabled: Boolean(open && activeWorkspace?.id), queryFn: async () => (await api.page<Project[]>("/projects?page=1&pageSize=100")).data });
  const members = useQuery({ queryKey: ["workspaces", activeWorkspace?.id, "members"], enabled: Boolean(open && activeWorkspace?.type === "team" && activeWorkspace.id), queryFn: () => api.get<Array<{ id: string; name: string | null; email: string; role: string }>>(`/workspaces/${activeWorkspace!.id}/members`) });
  const canAssignOwner = activeWorkspace?.role === "owner" || activeWorkspace?.role === "admin";
  const [form, setForm] = useState({ title: "", description: "", successCriteria: "", blockers: "", deadline: "", startDate: "", level: "personal" as "personal" | "team" | "organization", period: "custom" as "weekly" | "monthly" | "quarterly" | "yearly" | "custom", parentGoalId: "", ownerId: "", projectIds: [] as string[] });
  const [error, setError] = useState<FormError | null>(null);

  useEffect(() => {
    if (!open) return;
    setForm({
      title: goal?.title ?? "",
      description: goal?.description ?? "",
      successCriteria: goal?.successCriteria ?? "",
      blockers: goal?.blockers ?? "",
      deadline: goal?.deadline ? localDate(goal.deadline, timezone) : "",
      startDate: goal?.startDate ? localDate(goal.startDate, timezone) : "",
      parentGoalId: goal?.parentGoalId ?? "",
      ownerId: goal?.ownerId ?? user?.id ?? "",
      projectIds: goal?.projectLinks?.map((link) => link.project.id) ?? [],
      level: goal?.level ?? (activeWorkspace?.type === "team" ? "team" : "personal"),
      period: goal?.period ?? "custom",
    });
    setError(null);
  }, [open, goal, timezone, activeWorkspace?.type, user?.id]);

  const set = (key: Exclude<keyof typeof form, "projectIds">) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const blankToNull = (v: string) => (v.trim() === "" ? null : v);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    try {
      if (goal) {
        await update.mutateAsync({
          id: goal.id,
          title: form.title,
          description: blankToNull(form.description),
          successCriteria: blankToNull(form.successCriteria),
          blockers: blankToNull(form.blockers),
          deadline: form.deadline || null,
          startDate: form.startDate || null,
          level: form.level,
          period: form.period,
          parentGoalId: form.parentGoalId || null,
          projectIds: form.projectIds,
          ...(canAssignOwner && form.ownerId ? { ownerId: form.ownerId } : {}),
        });
        toast.success(t("هدف به‌روزرسانی شد", "Goal updated"));
      } else {
        const created = await create.mutateAsync({
          title: form.title,
          ...(form.description.trim() ? { description: form.description } : {}),
          ...(form.successCriteria.trim() ? { successCriteria: form.successCriteria } : {}),
          ...(form.blockers.trim() ? { blockers: form.blockers } : {}),
          ...(form.deadline ? { deadline: form.deadline } : {}),
          ...(form.startDate ? { startDate: form.startDate } : {}),
          level: form.level,
          period: form.period,
          ...(form.parentGoalId ? { parentGoalId: form.parentGoalId } : {}),
          ...(form.projectIds.length ? { projectIds: form.projectIds } : {}),
          ...(canAssignOwner && form.ownerId ? { ownerId: form.ownerId } : {}),
        });
        toast.success(t("هدف ایجاد شد", "Goal created"));
        onCreated?.(created.id);
      }
      onClose();
    } catch (e) {
      setError(readFormError(e));
    }
  }

  const pending = create.isPending || update.isPending;
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={goal ? t("ویرایش هدف", "Edit goal") : t("هدف جدید", "New goal")}
      footer={
        <>
          <Button variant="secondary" type="button" onClick={onClose}>{t("انصراف", "Cancel")}</Button>
          <Button type="submit" form="goal-form" disabled={pending}>{pending ? t("در حال ذخیره…", "Saving...") : goal ? t("ذخیرهٔ تغییرات", "Save changes") : t("ایجاد هدف", "Create goal")}</Button>
        </>
      }
    >
      <form id="goal-form" onSubmit={submit} className="space-y-4" noValidate>
        {error && <p role="alert" className="rounded-xl bg-bad-soft px-3.5 py-2.5 text-sm text-bad">{error.message}</p>}
        <Input label={t("عنوان هدف", "Goal")} name="title" value={form.title} maxLength={160} onChange={set("title")} required error={error?.fields.title} />
        <div className="grid gap-3 sm:grid-cols-2">
          <div><label className="mb-2 block text-xs font-semibold">{t("سطح هدف", "Goal level")}</label><select className="form-control min-h-11 w-full rounded-xl border border-line bg-surface px-3 text-sm" value={form.level} onChange={(e) => setForm((f) => ({ ...f, level: e.target.value as typeof f.level }))}>{activeWorkspace?.type === "team" ? <><option value="team">{t("تیمی", "Team")}</option>{(canAssignOwner || goal?.level === "organization") && <option value="organization">{t("سازمانی", "Organization")}</option>}</> : <option value="personal">{t("شخصی", "Personal")}</option>}</select></div>
          <div><label className="mb-2 block text-xs font-semibold">{t("دوره هدف", "Goal period")}</label><select className="form-control min-h-11 w-full rounded-xl border border-line bg-surface px-3 text-sm" value={form.period} onChange={(e) => setForm((f) => ({ ...f, period: e.target.value as typeof f.period }))}><option value="weekly">{t("هفتگی", "Weekly")}</option><option value="monthly">{t("ماهانه", "Monthly")}</option><option value="quarterly">{t("سه‌ماهه", "Quarterly")}</option><option value="yearly">{t("سالانه", "Yearly")}</option><option value="custom">{t("سفارشی", "Custom")}</option></select></div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2"><Input label={t("تاریخ شروع", "Start date")} name="startDate" type="date" value={form.startDate} onChange={set("startDate")} error={error?.fields.startDate} /><Input label={t("مهلت نهایی", "Deadline")} name="deadline" type="date" value={form.deadline} onChange={set("deadline")} error={error?.fields.deadline} /></div>
        {activeWorkspace?.type === "team" && <div><label className="mb-2 block text-xs font-semibold">{t("مسئول هدف", "Goal owner")}</label>{canAssignOwner ? <select className="form-control min-h-11 w-full rounded-xl border border-line bg-surface px-3 text-sm" value={form.ownerId} onChange={set("ownerId")}>{(members.data ?? []).map((member) => <option key={member.id} value={member.id}>{member.name || member.email} · {member.role}</option>)}</select> : <p className="rounded-xl border border-line px-3 py-2 text-sm text-muted">{members.data?.find((member) => member.id === form.ownerId)?.name ?? t("مسئول فعلی هدف", "Current goal owner")}</p>}</div>}
        <div><label className="mb-2 block text-xs font-semibold">{t("هدف والد (اختیاری)", "Parent goal (optional)")}</label><select className="form-control min-h-11 w-full rounded-xl border border-line bg-surface px-3 text-sm" value={form.parentGoalId} onChange={set("parentGoalId")}><option value="">{t("بدون هدف والد", "No parent goal")}</option>{(goals.data ?? []).filter((item) => item.id !== goal?.id).map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}</select></div>
        {projects.data && projects.data.length > 0 && <fieldset className="space-y-2"><legend className="mb-2 text-xs font-semibold">{t("پروژه‌های مرتبط", "Related projects")}</legend><div className="grid gap-2 sm:grid-cols-2">{projects.data.map((project) => <label key={project.id} className="flex items-center gap-2 rounded-xl border border-line px-3 py-2 text-sm"><input type="checkbox" checked={form.projectIds.includes(project.id)} onChange={(event) => setForm((f) => ({ ...f, projectIds: event.target.checked ? [...f.projectIds, project.id] : f.projectIds.filter((id) => id !== project.id) }))} /><span>{project.name}</span></label>)}</div></fieldset>}
        <Textarea label={t("توضیحات", "Description")} name="description" value={form.description} onChange={set("description")} error={error?.fields.description} />
        <Textarea label={t("از کجا می‌فهمی هدف محقق شده است؟", "How will you know it is done?")} name="successCriteria" value={form.successCriteria} onChange={set("successCriteria")} error={error?.fields.successCriteria} />
        <Textarea label={t("چه موانعی ممکن است پیش بیاید؟", "What could get in the way?")} name="blockers" value={form.blockers} onChange={set("blockers")} error={error?.fields.blockers} />
      </form>
    </Dialog>
  );
}
