"use client";

import { useMemo, useState } from "react";
import { ChevronDown, MoreHorizontal, Plus, Check, UserPlus } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { cn } from "@/lib/cn";
import { useAuth } from "@/lib/auth/auth-context";
import { useLanguage } from "@/components/i18n/language-provider";
import { useWorkspace } from "@/components/workspace/workspace-provider";
import { Logo } from "./logo";
import { WORKSPACE_NAV, isActive, navLabel } from "./nav-items";

const PRIMARY_HREFS = ["/", "/my-work", "/calendar", "/projects", "/goals", "/team", "/assistant"];
const MORE_HREFS = ["/tasks", "/today", "/agent", "/documents", "/automation", "/analytics", "/settings"];

export function SidebarContent() {
  const pathname = usePathname();
  const router = useRouter();
  const { user, logout } = useAuth();
  const { t } = useLanguage();
  const { workspaces, activeWorkspace, selectWorkspace } = useWorkspace();
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(MORE_HREFS.some((href) => isActive(pathname, href)));
  const displayName = user?.name ?? user?.email ?? t("حساب کاربری", "Your account");
  const initials = useMemo(() => displayName.split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "N", [displayName]);
  const primaryItems = WORKSPACE_NAV.filter((item) => PRIMARY_HREFS.includes(item.href));
  const moreItems = WORKSPACE_NAV.filter((item) => MORE_HREFS.includes(item.href));
  const canInvite = activeWorkspace?.role === "owner" || activeWorkspace?.role === "admin";

  return (
    <div className="sidebar-inner">
      <div className="sidebar-brand"><Logo /></div>

      <nav className="sidebar-navigation" aria-label={t("ناوبری اصلی", "Main navigation")}>
        <ul className="sidebar-primary-nav">
          {primaryItems.map(({ href, label, icon: Icon }) => {
            const active = isActive(pathname, href);
            return (
              <li key={href}>
                <Link href={href} aria-current={active ? "page" : undefined} aria-label={navLabel(label, t)} title={navLabel(label, t)} className={cn("sidebar-link", active && "is-active")}>
                  <Icon size={18} strokeWidth={active ? 2 : 1.8} />
                  <span>{navLabel(label, t)}</span>
                </Link>
              </li>
            );
          })}
        </ul>

        <section className="sidebar-workspaces" aria-label={t("فضاهای کاری", "Workspaces")}>
          <div className="sidebar-section-heading">
            <span>{t("فضاهای کاری", "Workspaces")}</span>
            <button type="button" aria-label={t("مدیریت فضاهای کاری", "Manage workspaces")} onClick={() => router.push("/settings")}><Plus size={15} /></button>
          </div>
          <div className="sidebar-workspace-list">
            {workspaces.slice(0, 5).map((workspace, index) => (
              <button
                key={workspace.id}
                type="button"
                className={cn("sidebar-workspace-item", workspace.id === activeWorkspace?.id && "is-selected")}
                onClick={() => selectWorkspace(workspace.id)}
                title={`${workspace.name} · ${workspace.role}`}
              >
                <span className={`sidebar-workspace-mark tone-${index % 4}`}>{workspace.name.slice(0, 1).toUpperCase()}</span>
                <span className="sidebar-workspace-name">{workspace.name}</span>
                {workspace.id === activeWorkspace?.id && <Check size={14} className="sidebar-workspace-check" />}
              </button>
            ))}
          </div>
          {canInvite && <Link className="sidebar-invite-link" href="/team?invite=1" aria-label={t("دعوت از هم‌تیمی", "Invite teammates")} title={t("دعوت از هم‌تیمی", "Invite teammates")}><UserPlus size={14} /><span>{t("دعوت از هم‌تیمی", "Invite teammates")}</span></Link>}
        </section>

        <section className={cn("sidebar-more", moreOpen && "is-open")}>
          <button type="button" className="sidebar-section-heading sidebar-more-toggle" aria-expanded={moreOpen} onClick={() => setMoreOpen((open) => !open)}>
            <span>{t("بیشتر", "More")}</span><ChevronDown size={14} />
          </button>
          {moreOpen && <ul>
            {moreItems.map(({ href, label, icon: Icon }) => {
              const active = isActive(pathname, href);
              return <li key={href}><Link href={href} aria-current={active ? "page" : undefined} aria-label={navLabel(label, t)} title={navLabel(label, t)} className={cn("sidebar-link", active && "is-active")}><Icon size={17} strokeWidth={1.8} /><span>{navLabel(label, t)}</span></Link></li>;
            })}
          </ul>}
        </section>
      </nav>

      <div className="sidebar-bottom">
        <div className="sidebar-account">
          <Link href="/settings" className="sidebar-account-link" aria-label={t("تنظیمات حساب", "Account settings")}>
            <span className="sidebar-avatar">{initials}</span>
            <span className="sidebar-account-copy"><strong>{displayName}</strong><small>{activeWorkspace?.role ?? t("عضو فضای کاری", "Workspace member")}</small></span>
          </Link>
          <button type="button" aria-expanded={accountMenuOpen} onClick={() => setAccountMenuOpen((open) => !open)} aria-label={t("منوی حساب", "Account menu")} title={t("منوی حساب", "Account menu")} className="sidebar-logout"><MoreHorizontal size={18} /></button>
          {accountMenuOpen && <div className="sidebar-account-menu"><Link href="/settings" onClick={() => setAccountMenuOpen(false)}>{t("تنظیمات حساب", "Account settings")}</Link><button type="button" onClick={() => void logout()}>{t("خروج از حساب", "Log out")}</button></div>}
        </div>
      </div>
    </div>
  );
}
