"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Dialog } from "@/components/ui/dialog";
import { Button, Input } from "@/components/ui/primitives";
import { useToast } from "@/components/ui/toast";
import { useUpdateKeyResultValue } from "@/features/goals/queries";
import type { KeyResult } from "@/lib/api/types";
import { useLanguage } from "@/components/i18n/language-provider";

export function KeyResultProgressDialog({ goalId, keyResult, open, onClose }: { goalId: string; keyResult: KeyResult | null; open: boolean; onClose: () => void }) {
  const { t } = useLanguage();
  const toast = useToast();
  const update = useUpdateKeyResultValue(goalId);
  const [value, setValue] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open || !keyResult) return;
    setValue(String(keyResult.currentValue));
    setNote("");
    setError("");
  }, [open, keyResult]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const currentValue = Number(value);
    if (!Number.isFinite(currentValue)) {
      setError(t("یک مقدار عددی معتبر وارد کن.", "Enter a valid numeric value."));
      return;
    }
    if (!keyResult) return;
    try {
      await update.mutateAsync({ id: keyResult.id, currentValue, ...(note.trim() ? { note: note.trim() } : {}) });
      toast.success(t("پیشرفت نتیجه کلیدی ثبت شد و در تاریخچه ذخیره شد.", "Key Result progress updated and added to its history."));
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("ثبت پیشرفت انجام نشد.", "Could not update progress."));
    }
  }

  return (
    <Dialog open={open} onClose={onClose} title={t("ثبت پیشرفت نتیجه کلیدی", "Update Key Result progress")} description={keyResult?.title} size="sm"
      footer={<><Button type="button" variant="secondary" onClick={onClose}>{t("انصراف", "Cancel")}</Button><Button type="submit" form="key-result-progress-form" disabled={!keyResult || update.isPending}>{update.isPending ? t("در حال ثبت…", "Saving…") : t("ثبت پیشرفت", "Save progress")}</Button></>}>
      <form id="key-result-progress-form" onSubmit={submit} className="space-y-4">
        {error && <p role="alert" className="rounded-xl bg-bad-soft px-3.5 py-2.5 text-sm text-bad">{error}</p>}
        <Input label={t(`مقدار فعلی (${keyResult?.unit ?? ""})`, `Current value (${keyResult?.unit ?? ""})`)} type="number" step="any" value={value} onChange={(event) => setValue(event.target.value)} required />
        <div>
          <label htmlFor="key-result-progress-note" className="mb-2 block text-xs font-semibold">{t("یادداشت پیشرفت (اختیاری)", "Progress note (optional)")}</label>
          <textarea id="key-result-progress-note" value={note} onChange={(event) => setNote(event.target.value)} maxLength={1000} rows={3} className="form-control w-full rounded-xl border border-line bg-surface px-3.5 py-2.5 text-sm" placeholder={t("چه چیزی تغییر کرد؟", "What changed?")} />
        </div>
        <p className="text-xs leading-5 text-muted">{t("این تغییر به‌عنوان یک نقطه اندازه‌گیری جدید ثبت می‌شود و روند پیشرفت هدف را به‌روزرسانی می‌کند.", "This creates a new measurement-history entry and refreshes the goal's weighted progress.")}</p>
      </form>
    </Dialog>
  );
}
