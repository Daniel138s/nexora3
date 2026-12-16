"use client";

import { useEffect, useState } from "react";
import { Button, Input } from "@/components/ui/primitives";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/api/client";
import { useLanguage } from "@/components/i18n/language-provider";

type Memory = { id: string; content: string; category: string; source: string; createdAt: string; updatedAt: string };

export function AiMemorySettings() {
  const { t } = useLanguage();
  const toast = useToast();
  const [items, setItems] = useState<Memory[]>([]);
  const [content, setContent] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  async function refresh() {
    setLoading(true);
    try {
      const result = await api.get<{ items: Memory[]; limit: number }>("/ai/memories");
      setItems(result.items);
    } catch (error) { toast.error(error); }
    finally { setLoading(false); }
  }

  useEffect(() => { void refresh(); }, []);

  async function addMemory(event: React.FormEvent) {
    event.preventDefault();
    if (content.trim().length < 3) return;
    setSaving(true);
    try {
      await api.post("/ai/memories", { content: content.trim() });
      setContent("");
      toast.success(t("حافظه ذخیره شد", "Memory saved"));
      await refresh();
    } catch (error) { toast.error(error); }
    finally { setSaving(false); }
  }

  async function removeMemory(id: string) {
    try {
      await api.delete(`/ai/memories/${id}`);
      setItems((current) => current.filter((item) => item.id !== id));
      toast.success(t("حافظه حذف شد", "Memory deleted"));
    } catch (error) { toast.error(error); }
  }

  return (
    <div className="space-y-4">
      <p className="text-xs leading-6 text-muted">{t("NEXORA از این اطلاعات در گفتگوهای بعدی، فقط وقتی مرتبط باشند، استفاده می‌کند. هیچ نکته‌ای بدون درخواست صریح تو از گفتگو ذخیره نمی‌شود. هر زمان بخواهی می‌توانی آن را حذف کنی.", "NEXORA uses these details in future chats only when relevant. It never saves facts from ordinary chats without an explicit request. You can delete any memory at any time.")}</p>
      <form onSubmit={addMemory} className="flex flex-col gap-2 sm:flex-row">
        <div className="min-w-0 flex-1"><Input label={t("اطلاعاتی که دستیار باید به خاطر بسپارد", "What should the assistant remember?")} value={content} maxLength={500} onChange={(event) => setContent(event.target.value)} placeholder={t("مثلاً پاسخ‌ها را فارسی و مرحله‌به‌مرحله بده...", "e.g. Prefer concise, step-by-step answers...")} /></div>
        <div className="sm:self-end"><Button type="submit" disabled={saving || content.trim().length < 3}>{saving ? t("در حال ذخیره…", "Saving…") : t("ذخیره حافظه", "Save memory")}</Button></div>
      </form>
      <div className="space-y-2">
        {loading ? <p className="text-xs text-muted">{t("در حال بارگذاری…", "Loading…")}</p> : items.length === 0 ? <p className="rounded-xl border border-dashed border-line p-4 text-sm text-muted">{t("هنوز حافظه‌ای ذخیره نشده است.", "No saved memories yet.")}</p> : items.map((item) => (
          <div key={item.id} className="flex items-start gap-3 rounded-xl border border-line p-3">
            <div className="min-w-0 flex-1"><p className="whitespace-pre-wrap text-sm">{item.content}</p><p className="mt-1 text-[11px] text-muted">{item.category}</p></div>
            <Button type="button" variant="danger" className="shrink-0" onClick={() => void removeMemory(item.id)}>{t("حذف", "Delete")}</Button>
          </div>
        ))}
      </div>
    </div>
  );
}
