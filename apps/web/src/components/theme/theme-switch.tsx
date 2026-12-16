"use client";

import { Check, Monitor, Moon, Sun, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { useTheme, type ThemeMode } from "./theme-provider";
import { useLanguage } from "@/components/i18n/language-provider";

const OPTIONS: { id: ThemeMode; icon: LucideIcon }[] = [
  { id: "system", icon: Monitor },
  { id: "light", icon: Sun },
  { id: "dark", icon: Moon },
];

function labels(id: ThemeMode, t: (fa: string, en: string) => string) {
  if (id === "light") return { title: t("روشن", "Light mode"), detail: t("ظاهر روشن برای محیط‌های پرنور", "A bright daytime workspace") };
  if (id === "dark") return { title: t("تیره", "Dark mode"), detail: t("ظاهر تیره برای کار در شب", "A calm evening workspace") };
  return { title: t("خودکار", "Automatic"), detail: t("پیروی از تنظیمات دستگاه", "Follow your device preference") };
}

export function ThemeSwitch() {
  const { mode, setMode } = useTheme();
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const selected = OPTIONS.find((option) => option.id === mode) ?? { id: "system" as const, icon: Monitor };
  const CurrentIcon = selected.icon;
  const selectedLabels = labels(selected.id, t);

  return (
    <div className="theme-switch relative">
      <button
        type="button"
        aria-label={t(`حالت نمایش: ${selectedLabels.title}`, `Theme preference: ${selectedLabels.title}`)}
        aria-expanded={open}
        aria-haspopup="menu"
        title={t(`ظاهر: ${selectedLabels.title}`, `Appearance: ${selectedLabels.title}`)}
        onClick={() => setOpen((value) => !value)}
        className="topbar-icon-button"
      >
        <CurrentIcon size={17} strokeWidth={1.8} />
      </button>
      {open && (
        <>
          <button className="fixed inset-0 z-30 cursor-default" aria-label={t("بستن منوی ظاهر", "Close appearance menu")} onClick={() => setOpen(false)} />
          <div role="menu" aria-label={t("ظاهر", "Appearance")} className="theme-menu absolute end-0 top-[calc(100%+12px)] z-40 w-60 rounded-2xl border p-2 shadow-float">
            <p className="px-3 pb-2 pt-1 text-[10px] font-bold uppercase tracking-[0.16em] text-muted">{t("حالت نمایش", "Appearance")}</p>
            {OPTIONS.map(({ id, icon: Icon }) => {
              const optionLabels = labels(id, t);
              return (
              <button
                key={id}
                role="menuitemradio"
                aria-checked={mode === id}
                onClick={() => { setMode(id); setOpen(false); }}
                className="theme-option flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-start transition"
              >
                <span className="theme-option-icon flex h-9 w-9 items-center justify-center rounded-xl"><Icon size={17} /></span>
                <span className="min-w-0 flex-1">
                  <span className="block text-xs font-semibold">{optionLabels.title}</span>
                  <span className="mt-0.5 block text-[10px] text-muted">{optionLabels.detail}</span>
                </span>
                {mode === id && <Check size={16} className="text-brand-600" />}
              </button>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
