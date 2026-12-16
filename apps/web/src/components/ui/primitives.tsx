import { Inbox } from "lucide-react";
import { cn } from "@/lib/cn";
import { useId, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from "react";
import Link from "next/link";

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <section className={cn("card-surface motion-card", className)}>{children}</section>;
}

export function CardHeader({ title, href, linkLabel = "View all" }: { title: ReactNode; href?: string; linkLabel?: string }) {
  return (
    <div className="flex items-center justify-between gap-3 px-5 pt-5">
      <h2 className="flex items-center gap-2 text-sm font-semibold tracking-[-0.01em] text-ink">{title}</h2>
      {href && <Link href={href} className="shrink-0 text-xs font-semibold text-brand-700 transition hover:text-brand-600">{linkLabel} <span aria-hidden="true">↗</span></Link>}
    </div>
  );
}

const buttonBase = "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-[13px] font-semibold tracking-[-.005em] transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 active:scale-[.99]";

export const buttonStyles = {
  primary: cn(buttonBase, "bg-brand-600 text-white shadow-sm shadow-brand-600/15 hover:bg-brand-700"),
  secondary: cn(buttonBase, "border border-line bg-surface text-ink hover:border-brand-200 hover:bg-brand-50/60 hover:text-brand-700"),
  danger: cn(buttonBase, "bg-bad text-white hover:bg-red-700"),
  ghost: cn(buttonBase, "text-brand-700 hover:bg-brand-50 hover:text-brand-700"),
};

export function Button({ variant = "primary", className, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: keyof typeof buttonStyles }) {
  return <button className={cn(buttonStyles[variant], className)} {...props} />;
}

export function LinkButton({ href, variant = "primary", className, children }: { href: string; variant?: keyof typeof buttonStyles; className?: string; children: ReactNode }) {
  return <Link href={href} className={cn(buttonStyles[variant], className)}>{children}</Link>;
}

export function Input({ label, error, hint, className, id, ...props }: InputHTMLAttributes<HTMLInputElement> & { label: string; error?: string | undefined; hint?: string | undefined }) {
  const generatedId = useId();
  const inputId = id ?? props.name ?? generatedId;
  return (
    <div>
      <label htmlFor={inputId} className="mb-2 block text-xs font-semibold text-ink">{label}</label>
      <input
        id={inputId}
        aria-invalid={error ? true : undefined}
        className={cn("form-control min-h-11 w-full rounded-xl border px-3.5 py-2.5 text-sm placeholder:text-faint", error && "border-bad", className)}
        {...props}
      />
      {error && <p className="mt-1.5 text-xs text-bad">{error}</p>}
      {!error && hint && <p className="mt-1.5 text-xs leading-5 text-muted">{hint}</p>}
    </div>
  );
}

const tones = {
  ok: "bg-ok-soft text-ok ring-1 ring-inset ring-ok/10",
  warn: "bg-warn-soft text-warn ring-1 ring-inset ring-warn/10",
  bad: "bg-bad-soft text-bad ring-1 ring-inset ring-bad/10",
  brand: "bg-brand-50 text-brand-700 ring-1 ring-inset ring-brand-200/70",
  neutral: "bg-surface-soft text-muted ring-1 ring-inset ring-line",
} as const;
export type Tone = keyof typeof tones;

export function Badge({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return <span className={cn("inline-flex min-h-6 items-center rounded-full px-2.5 py-1 text-[11px] font-semibold leading-none", tones[tone])}>{children}</span>;
}

export function ProgressBar({ value, className }: { value: number; className?: string }) {
  const clamped = Math.min(100, Math.max(0, value));
  return (
    <div className={cn("h-2 overflow-hidden rounded-full bg-surface-soft", className)} role="progressbar" aria-valuenow={clamped} aria-valuemin={0} aria-valuemax={100}>
      <div className="h-full rounded-full bg-brand-600 transition-all duration-500" style={{ width: `${clamped}%` }} />
    </div>
  );
}

export function IconTile({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-700 ring-1 ring-inset ring-brand-100", className)}>{children}</div>;
}

export function EmptyState({ children }: { children: ReactNode }) {
  return (
    <div className="empty-state flex min-h-36 flex-col items-center justify-center px-5 py-9 text-center">
      <span aria-hidden="true" className="mb-3 flex h-10 w-10 items-center justify-center rounded-2xl border border-line bg-surface-soft text-brand-600"><Inbox size={18} strokeWidth={1.7} /></span>
      <p className="max-w-lg text-[13px] leading-6 text-muted">{children}</p>
    </div>
  );
}
