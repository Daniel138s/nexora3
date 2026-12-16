"use client";

import { ArrowRight, Sparkles } from "lucide-react";
import { useState, type FormEvent } from "react";
import { readFormError, type FormError } from "@/components/layout/auth-form-helpers";
import { Spinner } from "@/components/ui/feedback";
import { Textarea } from "@/components/ui/form";
import { Button, Card, Input } from "@/components/ui/primitives";
import { useToast } from "@/components/ui/toast";
import { useClarify, useCreatePlan } from "@/features/ai/queries";
import type { ClarifyQuestion, Draft } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/auth-context";
import { addDays, todayIn } from "@/lib/tz";
import { useLanguage } from "@/components/i18n/language-provider";
import { useWorkspace } from "@/components/workspace/workspace-provider";

/** Step 1 of the planner: describe the goal, optionally answer clarifying questions, then generate a draft. */
export function PlanWizard({ onDraft }: { onDraft: (draft: Draft) => void }) {
  const { user } = useAuth();
  const { activeWorkspace } = useWorkspace();
  const { t } = useLanguage();
  const toast = useToast();
  const clarify = useClarify();
  const createPlan = useCreatePlan();
  const [form, setForm] = useState({ goal: "", deadline: addDays(todayIn(activeWorkspace?.timezone ?? user?.timezone ?? "UTC"), 90), period: "quarterly" as "weekly" | "monthly" | "quarterly" | "yearly" | "custom", weeklyHours: "", currentLevel: "", constraints: "" });
  const [questions, setQuestions] = useState<ClarifyQuestion[] | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [error, setError] = useState<FormError | null>(null);

  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }));

  async function askQuestions() {
    setError(null);
    if (form.goal.trim().length < 5) {
      setError({ message: t("لطفاً فیلدهای مشخص‌شده را بررسی کن.", "Please check the highlighted fields."), fields: { goal: t("هدفت را در چند کلمه توضیح بده", "Describe your goal in a few words") } });
      return;
    }
    try {
      const result = await clarify.mutateAsync({ goal: form.goal, deadline: form.deadline });
      setQuestions(result.questions);
    } catch (e) {
      setError(readFormError(e));
    }
  }

  async function generate(event?: FormEvent) {
    event?.preventDefault();
    setError(null);
    const hours = form.weeklyHours.trim() === "" ? undefined : Number(form.weeklyHours);
    if (hours !== undefined && (Number.isNaN(hours) || hours < 1 || hours > 100)) {
      setError({ message: t("لطفاً فیلدهای مشخص‌شده را بررسی کن.", "Please check the highlighted fields."), fields: { weeklyHours: t("عددی بین ۱ تا ۱۰۰ وارد کن", "Enter hours between 1 and 100") } });
      return;
    }
    const answered = (questions ?? []).filter((q) => (answers[q.id] ?? "").trim()).map((q) => ({ question: q.question, answer: answers[q.id]!.trim() }));
    try {
      const draft = await createPlan.mutateAsync({
        goal: form.goal,
        deadline: form.deadline,
        period: form.period,
        ...(hours !== undefined ? { weeklyHours: hours } : {}),
        ...(form.currentLevel.trim() ? { currentLevel: form.currentLevel } : {}),
        ...(form.constraints.trim() ? { constraints: form.constraints } : {}),
        ...(answered.length > 0 ? { answers: answered } : {}),
      });
      onDraft(draft);
    } catch (e) {
      const parsed = readFormError(e);
      setError(parsed);
      if (Object.keys(parsed.fields).length === 0) toast.error(e);
    }
  }

  const busy = clarify.isPending || createPlan.isPending;

  return (
    <Card className="p-6">
      <form onSubmit={generate} className="space-y-4" noValidate>
        {error && <p role="alert" className="rounded-xl bg-bad-soft px-3.5 py-2.5 text-sm text-bad">{error.message}</p>}
        <Textarea label={t("می‌خواهی به چه چیزی برسی؟", "What do you want to achieve?")} name="goal" rows={3} value={form.goal} onChange={set("goal")} maxLength={2000} placeholder={t("مثلاً: برای مصاحبهٔ کارآموزی فنی بین‌المللی آماده شوم", "e.g. Prepare for an international technical internship interview")} error={error?.fields.goal} />
        <div className="grid gap-4 sm:grid-cols-3">
          <Input label={t("مهلت نهایی", "Deadline")} name="deadline" type="date" value={form.deadline} onChange={set("deadline")} error={error?.fields.deadline} />
          <div><label className="mb-2 block text-xs font-semibold">{t("دوره هدف", "Goal period")}</label><select className="form-control min-h-11 w-full rounded-xl border border-line bg-surface px-3 text-sm" value={form.period} onChange={set("period")}><option value="weekly">{t("هفتگی", "Weekly")}</option><option value="monthly">{t("ماهانه", "Monthly")}</option><option value="quarterly">{t("سه‌ماهه", "Quarterly")}</option><option value="yearly">{t("سالانه", "Yearly")}</option><option value="custom">{t("سفارشی", "Custom")}</option></select></div>
          <Input label={t("چند ساعت در هفته وقت داری؟ (اختیاری)", "Hours per week you can give (optional)")} name="weeklyHours" type="number" min={1} max={100} value={form.weeklyHours} onChange={set("weeklyHours")} error={error?.fields.weeklyHours} />
        </div>
        <Textarea label={t("سطح فعلی تو چیست؟ (اختیاری)", "Where are you now? (optional)")} name="currentLevel" value={form.currentLevel} onChange={set("currentLevel")} maxLength={1000} error={error?.fields.currentLevel} />
        <Textarea label={t("محدودیت‌ها (اختیاری)", "Constraints (optional)")} name="constraints" value={form.constraints} onChange={set("constraints")} maxLength={1000} placeholder={t("مثلاً: تمام‌وقت کار می‌کنم و آبان امتحان دارم", "e.g. I work full time and have exams in November")} error={error?.fields.constraints} />

        {questions && (
          <div className="space-y-4 rounded-2xl bg-brand-50 p-4">
            <p className="text-sm font-semibold">{t("چند سؤال برای واقع‌بینانه‌تر شدن برنامه", "A few questions to make the plan more realistic")}</p>
            {questions.map((q) => (
              <Textarea key={q.id} label={q.question} hint={q.why} rows={2} value={answers[q.id] ?? ""} onChange={(e) => setAnswers((a) => ({ ...a, [q.id]: e.target.value }))} maxLength={1000} />
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          {!questions && <Button type="button" variant="secondary" onClick={() => void askQuestions()} disabled={busy}>{clarify.isPending ? <><Spinner /> {t("در حال بررسی...", "Thinking...")}</> : t("اول چند سؤال از من بپرس", "Ask me questions first")}</Button>}
          <Button type="submit" disabled={busy}>
            {createPlan.isPending ? <><Spinner /> {t("در حال ساخت برنامه...", "Building your plan...")}</> : <><Sparkles size={16} /> {t("ساخت برنامه", "Generate plan")} <ArrowRight size={16} /></>}
          </Button>
        </div>
      </form>
    </Card>
  );
}
