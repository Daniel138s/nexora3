"use client";

import { ArrowRight, LoaderCircle } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { Button, Card } from "./primitives";
import { useLanguage } from "@/components/i18n/language-provider";

export function Spinner({ className }: { className?: string }) {
  return <LoaderCircle size={16} className={cn("animate-spin", className)} aria-hidden="true" />;
}

export function LoadingBlock({ label }: { label?: string }) {
  const { t } = useLanguage();
  return (
    <div role="status" className="flex min-h-40 items-center justify-center gap-2 rounded-2xl border border-line bg-surface px-5 py-12 text-[13px] font-medium text-muted shadow-card">
      <Spinner className="text-brand-600" /> {label ?? t("در حال بارگذاری…", "Loading...")}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: Error; onRetry?: () => void }) {
  const { t } = useLanguage();
  return (
    <Card className="border-bad/20 p-6">
      <div role="alert">
        <p className="text-sm font-bold">{t("مشکلی پیش آمد", "Something went wrong")}</p>
        <p className="mt-1 text-sm text-muted">{error.message}</p>
        {onRetry && <Button variant="secondary" className="mt-4" onClick={onRetry}>{t("تلاش دوباره", "Try again")} <ArrowRight size={14} /></Button>}
      </div>
    </Card>
  );
}

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  const { locale, t } = useLanguage();
  const titleMap: Record<string, string> = {
    Overview: "نمای کلی", Dashboard: "داشبورد", "Daily assistant": "دستیار روزانه", "Agent Center": "مرکز عامل‌های هوشمند", "AI planner": "برنامه‌ریز هوشمند", Goals: "هدف‌ها", Tasks: "وظایف", "Routines & habits": "روتین‌ها و عادت‌ها", "Focus & reminders": "تمرکز و یادآورها", Calendar: "تقویم", Projects: "پروژه‌ها", Settings: "تنظیمات",
  };
  const descriptionMap: Record<string, string> = {
    "Your profile, schedule and account.": "پروفایل، برنامه و حساب کاربری شما.",
    "Turn a big goal into a realistic plan, then follow it through.": "یک هدف بزرگ را به برنامه‌ای واقع‌بینانه تبدیل کن و قدم‌به‌قدم پیش برو.",
    "Everything you need to do, in one place.": "همهٔ کارهایی که باید انجام بدهی، در یک فضای منظم.",
    "Set your long-term goals and track your progress.": "هدف‌های بلندمدتت را تعریف کن و روند پیشرفت را دنبال کن.",
    "Group related tasks into workspaces.": "کارهای مرتبط را در قالب پروژه‌های مستقل سازمان‌دهی کن.",
    "Create repeatable rhythms, check in as you go, and build consistency over time.": "روتین‌های تکرارشونده بساز، انجامشان را ثبت کن و به‌مرور استمرار ایجاد کن.",
    "Protect your attention, track deep-work sessions, and remember what matters.": "از تمرکزت محافظت کن، نشست‌های کاری را ثبت کن و کارهای مهم را فراموش نکن.",
    "A focused view of today.": "نمایی خلاصه و کاربردی از وضعیت امروزت.",
    "Choose goal planning or a conversation with your assistant.": "برای ساخت برنامهٔ هدف یا گفتگو با دستیار، یک حالت را انتخاب کن.",
    "Give NEXORA an objective. It can inspect your workspace, plan multiple steps, prepare changes and resume after approval.": "به NEXORA یک مأموریت بده؛ فضای کاری را بررسی می‌کند، چند مرحله را برنامه‌ریزی می‌کند و پس از تأیید تغییرات ادامه می‌دهد.",
  };
  const shownTitle = locale === "fa" ? (titleMap[title] ?? title) : title;
  const shownDescription = locale === "fa" && description ? (descriptionMap[description] ?? description) : description;
  return (
    <header className="page-header-shell mb-2 flex flex-wrap items-end justify-between gap-5 border-b border-line/80 pb-5">
      <div className="min-w-0">
        <p className="page-eyebrow mb-2 text-[10px] font-semibold tracking-[0.13em]">{t("فضای کاری NEXORA", "NEXORA WORKSPACE")}</p>
        <h1 className="page-heading text-[28px] font-semibold leading-tight tracking-[-0.04em] sm:text-[32px]">{shownTitle}</h1>
        {shownDescription && <p className="page-subtitle mt-2 text-sm">{shownDescription}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

export function Tabs<T extends string>({ value, onChange, items, label }: { value: T; onChange: (value: T) => void; items: { value: T; label: string }[]; label: string }) {
  return (
    <div role="tablist" aria-label={label} className="inline-flex max-w-full gap-1 overflow-x-auto rounded-xl border border-line/90 bg-surface p-1 shadow-sm">
      {items.map((item) => (
        <button
          key={item.value}
          role="tab"
          aria-selected={value === item.value}
          onClick={() => onChange(item.value)}
          className={cn(
            "whitespace-nowrap rounded-[9px] px-3.5 py-2 text-[12px] font-semibold transition-all",
            value === item.value ? "bg-brand-600 text-white shadow-[0_3px_9px_rgba(103,87,232,0.2)]" : "text-muted hover:bg-surface-soft hover:text-ink",
          )}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

export function Pagination({ page, totalPages, onChange }: { page: number; totalPages: number; onChange: (page: number) => void }) {
  const { t } = useLanguage();
  if (totalPages <= 1) return null;
  return (
    <nav aria-label={t("صفحه‌بندی", "Pagination")} className="flex items-center justify-center gap-3 pt-2 text-sm">
      <Button variant="secondary" disabled={page <= 1} onClick={() => onChange(page - 1)}>{t("قبلی", "Previous")}</Button>
      <span className="text-xs font-medium tabular-nums text-muted">{t(`صفحهٔ ${page} از ${totalPages}`, `Page ${page} of ${totalPages}`)}</span>
      <Button variant="secondary" disabled={page >= totalPages} onClick={() => onChange(page + 1)}>{t("بعدی", "Next")}</Button>
    </nav>
  );
}
