"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/cn";
import { useLanguage } from "@/components/i18n/language-provider";
import { WORKSPACE_NAV, isActive, navLabel } from "./nav-items";

const MOBILE_NAV = WORKSPACE_NAV.filter((item) => ["/", "/my-work", "/calendar", "/projects", "/assistant"].includes(item.href));

export function MobileNav() {
  const pathname = usePathname();
  const { t } = useLanguage();
  return (
    <nav aria-label={t("ناوبری اصلی", "Primary navigation")} className="app-mobile-nav">
      {MOBILE_NAV.map(({ href, label, icon: Icon }) => {
        const active = isActive(pathname, href);
        return <Link key={href} href={href} aria-current={active ? "page" : undefined} className={cn("mobile-nav-link", active && "is-active")}><Icon size={19} strokeWidth={active ? 2.1 : 1.7} /><span>{navLabel(label, t)}</span></Link>;
      })}
    </nav>
  );
}
