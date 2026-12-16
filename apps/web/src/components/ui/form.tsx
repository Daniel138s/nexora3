import { useId, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { cn } from "@/lib/cn";

const fieldBase =
  "w-full rounded-xl border border-line bg-white px-3.5 py-2.5 text-sm text-ink placeholder:text-faint focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-200 disabled:bg-canvas";

export function Field({ label, error, hint, htmlFor, children }: { label: string; error?: string | undefined; hint?: string; htmlFor?: string; children: ReactNode }) {
  return (
    <div>
      {label && <label htmlFor={htmlFor} className="mb-1.5 block text-xs font-medium text-muted">{label}</label>}
      {children}
      {hint && !error && <p className="mt-1 text-[11px] text-faint">{hint}</p>}
      {error && <p className="mt-1 text-xs text-bad">{error}</p>}
    </div>
  );
}

export function Textarea({ label, error, hint, className, id, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement> & { label: string; error?: string | undefined; hint?: string }) {
  const generatedId = useId();
  const fieldId = id ?? props.name ?? generatedId;
  return (
    <Field label={label} error={error} {...(hint ? { hint } : {})} {...(fieldId ? { htmlFor: fieldId } : {})}>
      <textarea id={fieldId} rows={3} aria-invalid={error ? true : undefined} className={cn(fieldBase, "resize-y", error && "border-bad", className)} {...props} />
    </Field>
  );
}

export function Select({ label, error, className, id, children, ...props }: SelectHTMLAttributes<HTMLSelectElement> & { label: string; error?: string | undefined }) {
  const generatedId = useId();
  const fieldId = id ?? props.name ?? generatedId;
  return (
    <Field label={label} error={error} {...(fieldId ? { htmlFor: fieldId } : {})}>
      <select id={fieldId} aria-invalid={error ? true : undefined} className={cn(fieldBase, "appearance-none bg-[length:16px] pr-9", error && "border-bad", className)} {...props}>
        {children}
      </select>
    </Field>
  );
}

/** Plain input without label, for compact inline editors (tables, availability rows). */
export function BareInput({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cn(fieldBase, "py-2", className)} {...props} />;
}

export function Switch({ checked, onChange, label, description }: { checked: boolean; onChange: (value: boolean) => void; label: string; description?: string }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div>
        <p className="text-sm font-medium">{label}</p>
        {description && <p className="text-xs text-muted">{description}</p>}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={() => onChange(!checked)}
        className={cn("relative h-6 w-11 shrink-0 rounded-full transition", checked ? "bg-brand-600" : "bg-line")}
      >
        <span className={cn("absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all", checked ? "left-[22px]" : "left-0.5")} />
      </button>
    </div>
  );
}
