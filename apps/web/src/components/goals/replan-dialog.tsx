"use client";

import { Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import { Dialog } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/feedback";
import { Textarea } from "@/components/ui/form";
import { Button } from "@/components/ui/primitives";
import { useToast } from "@/components/ui/toast";
import { useApplyDraft, useRejectDraft, useReplan } from "@/features/ai/queries";
import type { Draft, Replan, Task } from "@/lib/api/types";

/** Asks the AI to move open tasks so the goal fits its deadline again. Nothing changes until the user applies it. */
export function ReplanDialog({ goalId, open, onClose, tasks }: { goalId: string; open: boolean; onClose: () => void; tasks: Task[] }) {
  const toast = useToast();
  const replan = useReplan();
  const apply = useApplyDraft();
  const reject = useRejectDraft();
  const [reason, setReason] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);

  useEffect(() => {
    if (open) {
      setReason("");
      setDraft(null);
    }
  }, [open]);

  const titles = new Map(tasks.map((t) => [t.id, t.title]));
  const plan = draft?.plan as Replan | undefined;

  async function generate() {
    try {
      setDraft(await replan.mutateAsync({ goalId, ...(reason.trim() ? { reason: reason.trim() } : {}) }));
    } catch (e) {
      toast.error(e);
    }
  }

  async function close(discard: boolean) {
    if (discard && draft?.status === "draft") await reject.mutateAsync(draft.id).catch(() => undefined);
    onClose();
  }

  async function applyPlan() {
    if (!draft) return;
    try {
      const result = await apply.mutateAsync(draft.id);
      toast.success(result.kind === "replan" ? `${result.updatedTasks} tasks rescheduled` : "Plan applied");
      onClose();
    } catch (e) {
      toast.error(e);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={() => void close(true)}
      title="Re-plan with AI"
      description="Get new due dates for your open tasks. You review everything before it is applied."
      size="lg"
      footer={
        draft && plan ? (
          <>
            <Button variant="secondary" onClick={() => void close(true)}>Discard</Button>
            <Button onClick={() => void applyPlan()} disabled={apply.isPending || plan.adjustments.length === 0}>
              {apply.isPending ? "Applying..." : `Apply ${plan.adjustments.length} changes`}
            </Button>
          </>
        ) : (
          <>
            <Button variant="secondary" onClick={() => void close(false)}>Cancel</Button>
            <Button onClick={() => void generate()} disabled={replan.isPending}>
              {replan.isPending ? <><Spinner /> Thinking...</> : <><Sparkles size={16} /> Suggest a new plan</>}
            </Button>
          </>
        )
      }
    >
      {!draft || !plan ? (
        <Textarea label="What changed? (optional)" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. I was sick for a week and lost two weeks of progress." maxLength={1000} />
      ) : (
        <div className="space-y-4">
          <p className="rounded-xl bg-brand-50 px-4 py-3 text-sm">{plan.summary}</p>
          {draft.warnings.length > 0 && (
            <ul className="space-y-1 rounded-xl bg-warn-soft px-4 py-3 text-sm text-warn">{draft.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
          )}
          {plan.adjustments.length === 0 ? (
            <p className="text-sm text-muted">No changes needed. Your plan still fits the deadline.</p>
          ) : (
            <ul className="divide-y divide-line rounded-xl border border-line">
              {plan.adjustments.map((a) => (
                <li key={a.taskId} className="flex items-start justify-between gap-4 px-4 py-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{titles.get(a.taskId) ?? "Task"}</p>
                    <p className="text-xs text-muted">{a.reason}</p>
                  </div>
                  <span className="shrink-0 text-xs font-semibold text-brand-700">{a.newDueDate}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Dialog>
  );
}
