import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export type ProductTone = "violet" | "blue" | "green" | "amber" | "red" | "neutral";

export function ProductHeader({ title, subtitle, action, className }: { title: string; subtitle: string; action?: ReactNode; className?: string }) {
  return (
    <header className={cn("product-page-header", className)}>
      <div className="min-w-0">
        <h1 className="product-heading">{title}</h1>
        <p className="product-subtitle">{subtitle}</p>
      </div>
      {action && <div className="product-header-actions">{action}</div>}
    </header>
  );
}

export function MetricCard({ label, value, detail, tone = "violet" }: { label: string; value: ReactNode; detail: string; tone?: ProductTone }) {
  return (
    <section className="product-metric-card">
      <div className="product-metric-label"><span className={cn("product-metric-dot", `tone-${tone}`)} />{label}</div>
      <div className="product-metric-value">{value}</div>
      <p className="product-metric-detail">{detail}</p>
    </section>
  );
}

export function ProductBadge({ children, tone = "neutral" }: { children: ReactNode; tone?: ProductTone }) {
  return <span className={cn("product-badge", `tone-${tone}`)}>{children}</span>;
}

export function ProgressTrack({ value, tone = "violet" }: { value: number; tone?: ProductTone }) {
  const safe = Math.min(100, Math.max(0, Number.isFinite(value) ? value : 0));
  return <div className="product-progress-track" role="progressbar" aria-valuenow={safe} aria-valuemin={0} aria-valuemax={100}><span className={`tone-${tone}`} style={{ width: `${safe}%` }} /></div>;
}

export function Avatar({ name, email, className = "" }: { name?: string | null; email?: string | null; className?: string }) {
  const value = name?.trim() || email?.trim() || "N";
  const initials = value.split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "N";
  return <span className={`product-avatar ${className}`}>{initials}</span>;
}

export function formatProductDate(value: string | null | undefined, locale: "fa" | "en" = "en", timeZone = "UTC") {
  if (!value) return locale === "fa" ? "بدون تاریخ" : "No date";
  return new Intl.DateTimeFormat(locale === "fa" ? "fa-IR-u-ca-persian" : "en-US", { month: "short", day: "numeric", timeZone }).format(new Date(value));
}

export function formatMinutes(value: number, locale: "fa" | "en" = "en") {
  value = Math.max(0, Math.round(value));
  if (!value) return locale === "fa" ? "۰ دقیقه" : "0 min";
  const hours = Math.floor(value / 60);
  const minutes = value % 60;
  if (locale === "fa") return [hours ? `${hours} ساعت` : "", minutes ? `${minutes} دقیقه` : ""].filter(Boolean).join(" و ");
  return [hours ? `${hours}h` : "", minutes ? `${minutes}m` : ""].filter(Boolean).join(" ");
}

export function EmptyPanel({ title, description, action }: { title: string; description: string; action?: ReactNode }) {
  return <div className="product-empty"><span className="product-empty-mark">N</span><strong>{title}</strong><p>{description}</p>{action}</div>;
}
