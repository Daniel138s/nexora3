"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useLanguage } from "@/components/i18n/language-provider";
import { readFormError, type FormError } from "@/components/layout/auth-form-helpers";
import { Dialog } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/form";
import { Button, Input } from "@/components/ui/primitives";
import { useToast } from "@/components/ui/toast";
import { useCreateMilestone, useUpdateMilestone } from "@/features/goals/queries";
import type { Milestone } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/auth-context";
import { localDate } from "@/lib/tz";

export function MilestoneFormDialog({ goalId, open, onClose, milestone }: { goalId: string; open: boolean; onClose: () => void; milestone?: Milestone | null }) {
  const { t } = useLanguage();
  const { user } = useAuth();
  const timezone = user?.timezone ?? "UTC";
  const toast = useToast();
  const create = useCreateMilestone(goalId);
  const update = useUpdateMilestone(goalId);
  const [form, setForm] = useState({ title: "", description: "", dueDate: "" });
  const [error, setError] = useState<FormError | null>(null);

  useEffect(() => {
    if (!open) return;
    setForm({ title: milestone?.title ?? "", description: milestone?.description ?? "", dueDate: milestone?.dueDate ? localDate(milestone.dueDate, timezone) : "" });
    setError(null);
  }, [open, milestone, timezone]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    try {
      if (milestone) {
        await update.mutateAsync({ id: milestone.id, title: form.title, description: form.description.trim() === "" ? null : form.description, dueDate: form.dueDate || null });
        toast.success(t("مرحله به‌روزرسانی شد", "Milestone updated"));
      } else {
        await create.mutateAsync({ title: form.title, ...(form.description.trim() ? { description: form.description } : {}), ...(form.dueDate ? { dueDate: form.dueDate } : {}) });
        toast.success(t("مرحله اضافه شد", "Milestone added"));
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
      title={milestone ? t("ویرایش مرحله", "Edit milestone") : t("مرحلهٔ جدید", "New milestone")}
      size="sm"
      footer={
        <>
          <Button variant="secondary" type="button" onClick={onClose}>{t("انصراف", "Cancel")}</Button>
          <Button type="submit" form="milestone-form" disabled={pending}>{pending ? t("در حال ذخیره…", "Saving...") : t("ذخیره", "Save")}</Button>
        </>
      }
    >
      <form id="milestone-form" onSubmit={submit} className="space-y-4" noValidate>
        {error && <p role="alert" className="rounded-xl bg-bad-soft px-3.5 py-2.5 text-sm text-bad">{error.message}</p>}
        <Input label={t("عنوان", "Title")} name="title" value={form.title} maxLength={160} onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} required error={error?.fields.title} />
        <Input label={t("مهلت انجام", "Due date")} name="dueDate" type="date" value={form.dueDate} onChange={(e) => setForm((f) => ({ ...f, dueDate: e.target.value }))} error={error?.fields.dueDate} />
        <Textarea label={t("توضیحات", "Description")} name="description" value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} error={error?.fields.description} />
      </form>
    </Dialog>
  );
}
