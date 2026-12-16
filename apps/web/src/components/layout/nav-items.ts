import {
  Activity,
  Bot,
  CalendarCheck2,
  CalendarDays,
  CheckSquare,
  FileText,
  FolderKanban,
  Layers3,
  LayoutDashboard,
  Settings,
  Target,
  Users,
  Workflow,
  type LucideIcon,
} from "lucide-react";

export type NavItem = { href: string; label: string; icon: LucideIcon };

export const WORKSPACE_NAV: NavItem[] = [
  { href: "/", label: "Overview", icon: LayoutDashboard },
  { href: "/today", label: "Today", icon: CalendarCheck2 },
  { href: "/my-work", label: "My Work", icon: Layers3 },
  { href: "/tasks", label: "My Tasks", icon: CheckSquare },
  { href: "/calendar", label: "Calendar", icon: CalendarDays },
  { href: "/projects", label: "Projects", icon: FolderKanban },
  { href: "/goals", label: "Goals", icon: Target },
  { href: "/team", label: "Team", icon: Users },
  { href: "/assistant", label: "AI Assistant", icon: Bot },
  { href: "/agent", label: "Agent Center", icon: Workflow },
  { href: "/documents", label: "Documents", icon: FileText },
  { href: "/automation", label: "Automation", icon: Workflow },
  { href: "/analytics", label: "Reports", icon: Activity },
  { href: "/settings", label: "Settings", icon: Settings },
];

export const isActive = (pathname: string, href: string) =>
  href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);

const PAGE_LABELS: Array<{ href: string; fa: string; en: string }> = [
  { href: "/my-work", fa: "کارهای من", en: "My Work" },
  { href: "/calendar", fa: "تقویم", en: "Calendar" },
  { href: "/projects", fa: "پروژه‌ها", en: "Projects" },
  { href: "/goals", fa: "هدف‌ها", en: "Goals" },
  { href: "/team", fa: "تیم", en: "Team" },
  { href: "/assistant", fa: "دستیار هوشمند", en: "AI Assistant" },
  { href: "/agent", fa: "مرکز عامل‌ها", en: "Agent Center" },
  { href: "/tasks", fa: "وظایف", en: "Tasks" },
  { href: "/today", fa: "امروز", en: "Today" },
  { href: "/analytics", fa: "گزارش‌ها", en: "Reports" },
  { href: "/documents", fa: "اسناد", en: "Documents" },
  { href: "/automation", fa: "اتوماسیون", en: "Automation" },
  { href: "/settings", fa: "تنظیمات", en: "Settings" },
  { href: "/planner", fa: "برنامه‌ریز", en: "Planner" },
  { href: "/invite", fa: "دعوت از هم‌تیمی", en: "Invite teammates" },
];

export function pageLabel(pathname: string, t: (fa: string, en: string) => string) {
  const match = PAGE_LABELS.find(({ href }) => isActive(pathname, href));
  return match ? t(match.fa, match.en) : t("نمای کلی", "Overview");
}

export function navLabel(label: string, t: (fa: string, en: string) => string) {
  const map: Record<string, [string, string]> = {
    Overview: ["نمای کلی", "Overview"],
    Today: ["امروز", "Today"],
    "My Tasks": ["وظایف من", "My Tasks"],
    "My Work": ["کارهای من", "My Work"],
    Calendar: ["تقویم", "Calendar"],
    Projects: ["پروژه‌ها", "Projects"],
    Goals: ["هدف‌ها", "Goals"],
    "AI Assistant": ["دستیار هوشمند", "AI Assistant"],
    "Agent Center": ["مرکز اجرای هوشمند", "Agent Center"],
    Team: ["تیم", "Team"],
    Documents: ["اسناد", "Documents"],
    Automation: ["اتوماسیون", "Automation"],
    Reports: ["گزارش‌ها", "Reports"],
    Settings: ["تنظیمات", "Settings"],
  };
  const pair = map[label];
  return pair ? t(pair[0], pair[1]) : label;
}
