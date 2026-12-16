"use client";

import { FileClock } from "lucide-react";
import { useState } from "react";
import { DraftEditor } from "@/components/planner/draft-editor";
import { PlanWizard } from "@/components/planner/plan-wizard";
import { LoadingBlock, PageHeader } from "@/components/ui/feedback";
import { Card } from "@/components/ui/primitives";
import { useDraft, useOpenDrafts } from "@/features/ai/queries";
import type { Draft, GoalPlan } from "@/lib/api/types";
import { useLanguage } from "@/components/i18n/language-provider";

export default function PlannerPage() {
  const { t, locale } = useLanguage();
  const [draftId, setDraftId] = useState<string | null>(null);
  const [fresh, setFresh] = useState<Draft | null>(null);

  const open = useOpenDrafts();
  const resumed = useDraft(fresh ? null : draftId);
  const draft = fresh ?? (resumed.data?.status === "draft" ? resumed.data : null);
  const resumable = (open.data ?? []).filter((item) => item.kind === "goal_plan");

  const close = () => {
    setFresh(null);
    setDraftId(null);
  };

  return (
    <div className="planner-page mx-auto max-w-4xl space-y-5">
      <PageHeader
        title={t("برنامه‌ریز هوشمند", "AI planner")}
        description={t("هدفت را بگو؛ یک برنامهٔ قابل‌ویرایش می‌سازم.", "Describe your goal and get an editable plan.")}
      />

      {draft ? (
        <DraftEditor key={draft.id} draft={draft} onClosed={close} />
      ) : draftId && resumed.isPending ? (
        <LoadingBlock />
      ) : (
        <>
          <PlanWizard onDraft={setFresh} />
          {resumable.length > 0 && (
            <Card className="p-4 sm:p-5">
              <h2 className="flex items-center gap-2 text-sm font-semibold"><FileClock size={16} /> {t("پیش‌نویس‌های ناتمام", "Unfinished drafts")}</h2>
              <ul className="mt-2 divide-y divide-line">
                {resumable.map((item) => (
                  <li key={item.id} className="flex items-center justify-between gap-3 py-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{(item.plan as GoalPlan).title}</p>
                      <p className="mt-1 text-xs text-muted">{t("ایجاد شده", "Created")} {new Date(item.createdAt).toLocaleDateString(locale === "fa" ? "fa-IR" : "en-US", { month: "short", day: "numeric" })}</p>
                    </div>
                    <button type="button" onClick={() => setFresh(item)} className="shrink-0 text-xs font-semibold text-brand-600 hover:text-brand-700">{t("ادامه", "Continue")} →</button>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
