"use client";

import { Ellipsis } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { useLanguage } from "@/components/i18n/language-provider";

export type MenuItem = { label: string; onSelect: () => void; danger?: boolean; hidden?: boolean };

/** Small "..." dropdown. Closes on outside click and Escape. */
export function ActionMenu({ items, label }: { items: MenuItem[]; label?: string }) {
  const { t, direction } = useLanguage();
  const actionLabel = label ?? t("عملیات بیشتر", "More actions");
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const visible = items.filter((i) => !i.hidden);

  return (
    <div ref={ref} className="relative">
      <button aria-label={actionLabel} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="rounded-lg p-1.5 text-muted transition hover:bg-surface-soft hover:text-ink">
        <Ellipsis size={18} />
      </button>
      {open && (
        <ul role="menu" className={cn("absolute z-30 mt-1 min-w-40 rounded-xl border border-line bg-surface p-1 shadow-float", direction === "rtl" ? "start-0" : "end-0")}>
          {visible.map((item) => (
            <li key={item.label} role="none">
              <button
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  item.onSelect();
                }}
                className={cn("w-full rounded-lg px-3 py-2 text-start text-sm text-ink transition hover:bg-surface-soft", item.danger && "text-bad hover:bg-bad-soft")}
              >
                {item.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
