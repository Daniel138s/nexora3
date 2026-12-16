"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useLanguage } from "@/components/i18n/language-provider";
import { readFormError, type FormError } from "@/components/layout/auth-form-helpers";
import { Dialog } from "@/components/ui/dialog";
import { Button, Input } from "@/components/ui/primitives";
import { useToast } from "@/components/ui/toast";
import { useCreateKeyResult, useUpdateKeyResult } from "@/features/goals/queries";
import type { KeyResult } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/auth-context";
import { localDate } from "@/lib/tz";

export function KeyResultFormDialog({ goalId, open, onClose, keyResult }: { goalId: string; open: boolean; onClose: () => void; keyResult?: KeyResult | null }) {
  const { t } = useLanguage();
  const { user } = useAuth();
  const toast = useToast();
  const create = useCreateKeyResult(goalId);
  const update = useUpdateKeyResult(goalId);
  const [form, setForm] = useState({ title: "", description: "", unit: "%", direction: "increase" as KeyResult["direction"], startValue: "0", currentValue: "0", targetValue: "100", weight: "1", dueDate: "" });
  const [error, setError] = useState<FormError | null>(null);

  useEffect(() => {
    if (!open) return;
    setForm({
      title: keyResult?.title ?? "", description: keyResult?.description ?? "", unit: keyResult?.unit ?? "%",
      direction: keyResult?.direction ?? "increase", startValue: String(keyResult?.startValue ?? 0),
      currentValue: String(keyResult?.currentValue ?? 0), targetValue: String(keyResult?.targetValue ?? 100),
      weight: String(keyResult?.weight ?? 1), dueDate: keyResult?.dueDate ? localDate(keyResult.dueDate, user?.timezone ?? "UTC") : "",
    });
    setError(null);
  }, [open, keyResult, user?.timezone]);

  const set = (key: keyof typeof form) => (event: { target: { value: string } }) => setForm((current) => ({ ...current, [key]: event.target.value }));

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    const payload = {
      title: form.title,
      description: form.description.trim() || null,
      unit: form.unit,
      direction: form.direction,
      startValue: Number(form.startValue),
      currentValue: Number(form.currentValue),
      targetValue: Number(form.targetValue),
      weight: Number(form.weight),
      dueDate: form.dueDate || null,
    };
    if (![payload.startValue, payload.currentValue, payload.targetValue, payload.weight].every(Number.isFinite) || payload.weight <= 0) {
      setError({ message: t("مقادیر عددی معتبر وارد کن و وزن باید بیشتر از صفر باشد.", "Enter valid numbers. Weight must be greater than zero."), fields: {} });
      return;
    }
    try {
      if (keyResult) {
        await update.mutateAsync({ id: keyResult.id, ...payload });
        toast.success(t("نتیجه کلیدی به‌روزرسانی شد", "Key Result updated"));
      } else {
        await create.mutateAsync(payload);
        toast.success(t("نتیجه کلیدی اضافه شد", "Key Result added"));
      }
      onClose();
    } catch (e) {
      setError(readFormError(e));
    }
  }

  const pending = create.isPending || update.isPending;
  return (
    <Dialog open={open} onClose={onClose} title={keyResult ? t("ویرایش نتیجه کلیدی", "Edit Key Result") : t("نتیجه کلیدی جدید", "New Key Result")} size="md"
      footer={<><Button variant="secondary" type="button" onClick={onClose}>{t("انصراف", "Cancel")}</Button><Button type="submit" form="key-result-form" disabled={pending}>{pending ? t("در حال ذخیره…", "Saving...") : t("ذخیره", "Save")}</Button></>}>
      <form id="key-result-form" onSubmit={submit} className="space-y-3" noValidate>
        {error && <p role="alert" className="rounded-xl bg-bad-soft px-3.5 py-2.5 text-sm text-bad">{error.message}</p>}
        <Input label={t("عنوان نتیجه کلیدی", "Key Result title")} name="title" value={form.title} onChange={set("title")} required maxLength={160} />
        <div className="grid gap-3 sm:grid-cols-2">
          <div><label className="mb-2 block text-xs font-semibold">{t("جهت پیشرفت", "Progress direction")}</label><select className="form-control min-h-11 w-full rounded-xl border border-line bg-surface px-3 text-sm" value={form.direction} onChange={set("direction")}><option value="increase">{t("افزایشی (بیشتر بهتر)", "Increase (higher is better)")}</option><option value="decrease">{t("کاهشی (کمتر بهتر)", "Decrease (lower is better)")}</option><option value="maintain">{t("حفظ مقدار هدف", "Maintain target value")}</option></select></div>
          <Input label={t("واحد", "Unit")} value={form.unit} onChange={set("unit")} maxLength={32} />
          <Input label={t("مقدار شروع", "Baseline value")} type="number" step="any" value={form.startValue} onChange={set("startValue")} />
          <Input label={t("مقدار فعلی", "Current value")} type="number" step="any" value={form.currentValue} onChange={set("currentValue")} />
          <Input label={t("مقدار هدف", "Target value")} type="number" step="any" value={form.targetValue} onChange={set("targetValue")} required />
          <Input label={t("وزن در پیشرفت هدف", "Weight in goal progress")} type="number" min="0.01" max="1000" step="any" value={form.weight} onChange={set("weight")} required />
          <Input label={t("مهلت نتیجه", "Key Result deadline")} type="date" value={form.dueDate} onChange={set("dueDate")} />
        </div>
        <Input label={t("توضیحات (اختیاری)", "Description (optional)")} value={form.description} onChange={set("description")} maxLength={2000} />
        <p className="text-xs leading-5 text-muted">{t("پیشرفت هدف از میانگین وزنی نتایج کلیدی محاسبه می‌شود؛ تسک‌ها به‌تنهایی معیار تحقق هدف نیستند.", "Goal progress is calculated from weighted Key Results; task completion alone does not determine goal achievement.")}</p>
      </form>
    </Dialog>
  );
}
