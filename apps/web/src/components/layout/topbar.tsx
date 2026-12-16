"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { usePathname, useRouter } from "next/navigation";
import { ArrowRight, Bell, Check, ChevronDown, FileText, FolderKanban, Layers3, LoaderCircle, Search, X, ListTodo } from "lucide-react";
import { useAuth } from "@/lib/auth/auth-context";
import { useLanguage } from "@/components/i18n/language-provider";
import { useWorkspace } from "@/components/workspace/workspace-provider";
import { api } from "@/lib/api/client";
import type { Project, Task } from "@/lib/api/types";
import { Logo } from "./logo";
import { ThemeSwitch } from "@/components/theme/theme-switch";

type SearchDocument = { id: string; title: string; updatedAt: string };
type SearchResult = { id: string; type: "task" | "project" | "document"; title: string; detail: string; href: string };

async function safeSearch<T>(path: string): Promise<T[]> {
  try { return (await api.page<T[]>(path)).data; }
  catch { return []; }
}

export function Topbar() {
  const { user } = useAuth();
  const { t } = useLanguage();
  const { workspaces, activeWorkspace, selectWorkspace } = useWorkspace();
  const router = useRouter();
  const pathname = usePathname();
  const inputRef = useRef<HTMLInputElement>(null);
  const searchWrapRef = useRef<HTMLDivElement>(null);
  const workspaceWrapRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [workspaceOpen, setWorkspaceOpen] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query.trim()), 220);
    return () => window.clearTimeout(timer);
  }, [query]);

  const searchQuery = useQuery({
    queryKey: ["workspace-global-search", activeWorkspace?.id, debouncedQuery],
    enabled: Boolean(activeWorkspace?.id) && searchOpen && debouncedQuery.length >= 2,
    staleTime: 15_000,
    queryFn: async () => {
      const encoded = encodeURIComponent(debouncedQuery);
      const [tasks, projects, documents] = await Promise.all([
        safeSearch<Task>(`/tasks?page=1&pageSize=5&q=${encoded}`),
        safeSearch<Project>(`/projects?page=1&pageSize=5&q=${encoded}`),
        safeSearch<SearchDocument>(`/documents?page=1&pageSize=5&q=${encoded}`),
      ]);
      return { tasks, projects, documents };
    },
  });

  const results = useMemo<SearchResult[]>(() => {
    const data = searchQuery.data;
    if (!data) return [];
    return [
      ...data.tasks.map((task) => ({ id: `task-${task.id}`, type: "task" as const, title: task.title, detail: task.project?.name ?? t("وظیفه فضای کاری", "Workspace task"), href: `/tasks?q=${encodeURIComponent(task.title)}` })),
      ...data.projects.map((project) => ({ id: `project-${project.id}`, type: "project" as const, title: project.name, detail: project.description || t("پروژه", "Project"), href: `/projects/${project.id}` })),
      ...data.documents.map((document) => ({ id: `document-${document.id}`, type: "document" as const, title: document.title, detail: t("سند فضای کاری", "Workspace document"), href: `/documents?id=${document.id}&q=${encodeURIComponent(debouncedQuery)}` })),
    ];
  }, [searchQuery.data, t, debouncedQuery]);

  useEffect(() => {
    const onShortcut = (event: globalThis.KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchOpen(true);
        inputRef.current?.focus();
      }
      if (event.key === "Escape") { setSearchOpen(false); setWorkspaceOpen(false); }
    };
    window.addEventListener("keydown", onShortcut);
    return () => window.removeEventListener("keydown", onShortcut);
  }, []);

  useEffect(() => {
    if (!searchOpen && !workspaceOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!searchWrapRef.current?.contains(target)) setSearchOpen(false);
      if (!workspaceWrapRef.current?.contains(target)) setWorkspaceOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [searchOpen, workspaceOpen]);

  const displayName = user?.name ?? user?.email ?? t("حساب کاربری", "Account");
  const initials = displayName.split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "N";
  const currentPageLabel = pathname.startsWith("/my-work") ? t("کارهای من", "My Work")
    : pathname.startsWith("/calendar") ? t("تقویم", "Calendar")
      : pathname.startsWith("/projects") ? t("پروژه‌ها", "Projects")
        : pathname.startsWith("/goals") ? t("هدف‌ها", "Goals")
          : pathname.startsWith("/team") ? t("تیم", "Team")
            : pathname.startsWith("/assistant") ? t("دستیار هوشمند", "AI Assistant")
              : pathname.startsWith("/agent") ? t("مرکز عامل‌ها", "Agent Center")
                : pathname.startsWith("/tasks") ? t("وظایف", "Tasks")
                  : pathname.startsWith("/today") ? t("امروز", "Today")
                    : pathname.startsWith("/analytics") ? t("گزارش‌ها", "Reports")
                      : pathname.startsWith("/documents") ? t("اسناد", "Documents")
                        : pathname.startsWith("/automation") ? t("اتوماسیون", "Automation")
                          : t("نمای کلی", "Overview");

  function navigateToResult(result: SearchResult) {
    if (result.type === "document") {
      window.dispatchEvent(new CustomEvent("nexora:open-document", { detail: { id: result.id.replace(/^document-/, ""), query: query.trim() } }));
    }
    router.push(result.href);
    setSearchOpen(false);
    setQuery("");
  }

  function search(event: FormEvent) {
    event.preventDefault();
    const value = query.trim();
    if (!value) return;
    if (query.trim() === debouncedQuery && results[0]) navigateToResult(results[0]);
    else { router.push(`/tasks?q=${encodeURIComponent(value)}`); setSearchOpen(false); }
  }

  function handleSearchKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") { setSearchOpen(false); inputRef.current?.blur(); }
  }

  return (
    <header className="app-topbar">
      <div className="topbar-mobile-brand"><Link href="/" aria-label="NEXORA"><Logo /></Link></div>
      <div className="topbar-workspace-wrap" ref={workspaceWrapRef}>
        <button type="button" className="topbar-workspace-switcher" aria-haspopup="menu" aria-expanded={workspaceOpen} onClick={() => setWorkspaceOpen((open) => !open)}>
          <span className="topbar-workspace-icon"><Layers3 size={17} /></span>
          <strong>{activeWorkspace?.name ?? t("فضای کاری", "Workspace")}</strong>
          <ChevronDown size={14} />
        </button>
        <span className="topbar-breadcrumb-separator" aria-hidden="true">/</span>
        <strong className="topbar-current-page">{currentPageLabel}</strong>
        {workspaceOpen && <div className="topbar-workspace-menu" role="menu">
          <div className="topbar-menu-heading">{t("فضاهای کاری", "Your workspaces")}</div>
          {workspaces.map((workspace, index) => <button type="button" role="menuitem" key={workspace.id} className={workspace.id === activeWorkspace?.id ? "is-selected" : ""} onClick={() => { selectWorkspace(workspace.id); setWorkspaceOpen(false); }}>
            <span className={`topbar-workspace-menu-icon tone-${index % 4}`}>{workspace.name.slice(0, 1).toUpperCase()}</span>
            <span><strong>{workspace.name}</strong><small>{workspace.role}</small></span>
            {workspace.id === activeWorkspace?.id && <Check size={14} />}
          </button>)}
          <Link href="/settings" onClick={() => setWorkspaceOpen(false)}>{t("مدیریت فضاهای کاری", "Manage workspaces")}</Link>
        </div>}
      </div>

      <div className="topbar-search-wrap" ref={searchWrapRef}>
        <form className="topbar-search topbar-search-v14" role="search" onSubmit={search}>
          <Search size={16} aria-hidden="true" />
          <input ref={inputRef} value={query} onFocus={() => setSearchOpen(true)} onChange={(event) => { setQuery(event.target.value); setSearchOpen(true); }} onKeyDown={handleSearchKeyDown} placeholder={t("جست‌وجوی وظایف، پروژه‌ها و اسناد…", "Search or press ⌘K")} aria-label={t("جست‌وجوی فضای کاری", "Search workspace")} aria-expanded={searchOpen} aria-controls="topbar-search-results" />
          {query ? <button type="button" className="topbar-search-clear" aria-label={t("پاک کردن جست‌وجو", "Clear search")} onClick={() => { setQuery(""); inputRef.current?.focus(); }}><X size={14} /></button> : <kbd>⌘ K</kbd>}
        </form>
        {searchOpen && <div id="topbar-search-results" className="topbar-search-results-v14" role="listbox" aria-label={t("نتایج جست‌وجوی فضای کاری", "Workspace search results")}>
          {debouncedQuery.length < 2 ? <div className="topbar-search-hint"><Search size={17} /><strong>{t("جست‌وجوی یکپارچه", "Search your workspace")}</strong><span>{t("حداقل دو نویسه وارد کن تا وظایف، پروژه‌ها و اسناد جست‌وجو شوند.", "Type at least two characters to search tasks, projects and documents.")}</span></div> : debouncedQuery !== query.trim() || searchQuery.isPending ? <div className="topbar-search-state"><LoaderCircle size={16} className="topbar-search-spin" />{t("در حال جست‌وجو…", "Searching workspace…")}</div> : results.length ? <>
            <div className="topbar-search-results-heading"><span>{t("نتایج", "Results")}</span><small>{results.length} {t("مورد", "matches")}</small></div>
            {results.map((result) => <button key={result.id} type="button" className="topbar-search-result" role="option" onClick={() => navigateToResult(result)}>
              <span className={`topbar-search-result-icon is-${result.type}`}>{result.type === "task" ? <ListTodo size={15} /> : result.type === "project" ? <FolderKanban size={15} /> : <FileText size={15} />}</span>
              <span className="topbar-search-result-copy"><strong>{result.title}</strong><small>{result.detail}</small></span>
              <span className="topbar-search-result-type">{result.type === "task" ? t("وظیفه", "Task") : result.type === "project" ? t("پروژه", "Project") : t("سند", "Document")}</span>
              <ArrowRight size={13} />
            </button>)}
            <div className="topbar-search-footer"><span>{t("Enter برای باز کردن اولین نتیجه", "Enter to open the first result")}</span><kbd>ESC</kbd></div>
          </> : <div className="topbar-search-state topbar-search-no-results"><Search size={17} /><span>{t("نتیجه‌ای پیدا نشد. عبارت دیگری را امتحان کن.", "No matches found. Try another search term.")}</span></div>}
        </div>}
      </div>

      <div className="topbar-actions">
        <Link href="/settings?section=notifications" className="topbar-notification-button" aria-label={t("تنظیمات اعلان‌ها", "Notifications")} title={t("اعلان‌ها", "Notifications")}><Bell size={18} /><i /></Link>
        <ThemeSwitch />
        <Link href="/settings" className="topbar-avatar" aria-label={`${t("تنظیمات", "Settings")} ${displayName}`} title={activeWorkspace?.name ?? displayName}>{initials}</Link>
      </div>
    </header>
  );
}
