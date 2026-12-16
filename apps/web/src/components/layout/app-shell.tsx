"use client";

import type { ReactNode } from "react";
import { MobileNav } from "./mobile-nav";
import { SidebarContent } from "./sidebar";
import { Topbar } from "./topbar";
import { useLanguage } from "@/components/i18n/language-provider";

export function AppShell({ children }: { children: ReactNode }) {
  const { direction, t } = useLanguage();
  return (
    <div dir={direction} className="app-workspace">
      <a className="skip-link" href="#main-content">{t("رفتن به محتوای اصلی", "Skip to main content")}</a>
      <aside className="app-sidebar"><SidebarContent /></aside>
      <div className="app-main-column">
        <Topbar />
        <main id="main-content" tabIndex={-1} className="app-main"><div className="app-content">{children}</div></main>
      </div>
      <MobileNav />
    </div>
  );
}
