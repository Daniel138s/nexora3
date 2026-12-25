"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, MotionConfig, motion, type Variants } from "motion/react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowDown,
  ChevronDown,
  ArrowRight,
  ArrowUp,
  CalendarClock,
  CalendarDays,
  Check,
  CheckCircle2,
  Clock3,
  Copy,
  FolderKanban,
  History,
  ListChecks,
  LoaderCircle,
  Mic,
  MicOff,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Square,
  Target,
  Trash2,
  Users,
  WandSparkles,
  X,
  Zap,
} from "lucide-react";
import {
  useApproveAction,
  useChat,
  useConversationMessages,
  useConversations,
  useCreateConversation,
  useDeleteConversation,
  usePendingActions,
  useRejectAction,
  useRenameConversation,
} from "@/features/ai/queries";
import { useSpeechRecognition } from "@/features/assistant/use-speech-recognition";
import { ApiError, api } from "@/lib/api/client";
import type { PendingAction, Project, StoredChatMessage } from "@/lib/api/types";
import { useLanguage } from "@/components/i18n/language-provider";
import { useAuth } from "@/lib/auth/auth-context";
import { useWorkspace } from "@/components/workspace/workspace-provider";
import { todayIn, startOfLocalDay, addDays, localDate } from "@/lib/tz";
import { AssistantMessage } from "@/components/planner/assistant-message";
import { Dialog, ConfirmDialog } from "@/components/ui/dialog";
import { formatProductDate, ProductBadge, ProgressTrack } from "./shared";

type AssistantProjectContext = {
  project: { id: string; name: string; status: string; dueAt: string | null };
  summary: { totalTasks: number; completedTasks: number; progressPercent: number };
  milestones: Array<{ id: string; name: string; dueAt: string | null; status: string }>;
  tasks: Array<{ id: string; title: string; dueAt: string | null; status: string }>;
};

type ContextSourceState = "ready" | "checking" | "unavailable" | "not-connected" | "needs-attention";
type ContextSource = { key: string; label: string; state: ContextSourceState };

function formatMessageTime(value: string, locale: "fa" | "en", timezone: string) {
  return new Intl.DateTimeFormat(locale === "fa" ? "fa-IR" : "en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: timezone,
  }).format(new Date(value));
}

function actionDetailRows(
  args: unknown,
  preview: PendingAction["preview"],
  locale: "fa" | "en",
  timezone: string,
): Array<[string, string]> {
  const rows: Array<[string, string]> = [];
  const formatTime = (value: unknown) => typeof value === "string"
    ? new Intl.DateTimeFormat(locale === "fa" ? "fa-IR" : "en-US", { dateStyle: "medium", timeStyle: "short", timeZone: timezone }).format(new Date(value))
    : "Time not set";
  if (preview?.kind === "my_work_schedule") {
    rows.push(["Scenario", preview.scenarioTitle ?? preview.scenarioId]);
    if (!preview.available) rows.push(["Schedule preview", "Unavailable — generate a fresh proposal"]);
    rows.push(["Schedule blocks", String(preview.totalBlocks ?? preview.blocks?.length ?? 0)]);
    if (preview.taskSummary) {
      rows.push(["Personal / team tasks", `${preview.taskSummary.personal ?? 0} / ${preview.taskSummary.team ?? 0}`]);
    }
    if (preview.rescheduling) {
      rows.push(["Recovery analysis", `${preview.rescheduling.missedBlocks ?? 0} missed blocks · ${preview.rescheduling.overdueTasks ?? 0} overdue tasks · ${preview.rescheduling.tasksRecoverableInHorizon ?? 0} recoverable · ${preview.rescheduling.elapsedBlocksMarkedMissed ?? 0} newly marked missed`]);
      const firstRecovery = preview.rescheduling.taskActions?.[0];
      if (firstRecovery) rows.push(["Recovery action", `${firstRecovery.title}: ${firstRecovery.explanation}`]);
    }
    (preview.blocks ?? []).slice(0, 4).forEach((block, index) => {
      const workspace = block.workspaceName ? ` · ${block.workspaceName}` : "";
      rows.push([`Block ${index + 1}`, `${block.title} · ${formatTime(block.startsAt)} – ${formatTime(block.endsAt)}${workspace}`]);
    });
    if ((preview.totalBlocks ?? 0) > 4) rows.push(["Additional blocks", String((preview.totalBlocks ?? 0) - 4)]);
    if ((preview.totalUnscheduled ?? 0) > 0) {
      const first = preview.unscheduled?.[0];
      rows.push(["Unscheduled", `${preview.totalUnscheduled}${first ? ` · ${first.title}: ${first.reason}` : " task(s)"}`]);
    }
    if (preview.status && preview.status !== "draft") rows.push(["Proposal status", preview.status]);
  }

  if (args && typeof args === "object" && !Array.isArray(args)) {
    const record = args as Record<string, unknown>;
    if (!preview && Array.isArray(record.blocks)) {
      record.blocks.slice(0, 4).forEach((block, index) => {
        if (!block || typeof block !== "object" || Array.isArray(block)) return;
        const item = block as Record<string, unknown>;
        const title = typeof item.title === "string" ? item.title : typeof item.taskId === "string" ? `Task ${item.taskId}` : "Calendar block";
        rows.push([`Block ${index + 1}`, `${title} · ${formatTime(item.startsAt)} – ${formatTime(item.endsAt)}`]);
      });
      if (record.blocks.length > 4) rows.push(["Additional blocks", String(record.blocks.length - 4)]);
    }
    for (const [key, value] of Object.entries(record)) {
      if (key === "blocks" || (preview?.kind === "my_work_schedule" && (key === "proposalId" || key === "scenarioId"))) continue;
      const label = key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]/g, " ").replace(/^./, (letter) => letter.toUpperCase());
      let rendered = typeof value === "string" ? value : value === null ? "—" : typeof value === "object" ? JSON.stringify(value) : String(value);
      if (key === "workspaceTarget" && value === "personal") rendered = locale === "fa" ? "تقویم شخصی" : "Personal calendar";
      if (key === "workspaceTarget" && value === "selected") rendered = locale === "fa" ? "فضای کاری انتخاب‌شده" : "Selected workspace";
      if (rendered.length > 220) rendered = `${rendered.slice(0, 217)}…`;
      rows.push([label, rendered]);
    }
  }
  return rows.slice(0, 10);
}

function sourceState(isSuccess: boolean, isError: boolean): ContextSourceState {
  if (isSuccess) return "ready";
  return isError ? "unavailable" : "checking";
}

function hasSavedAssistantReply(rows: StoredChatMessage[] | undefined, prompt: string): boolean {
  const latest = rows?.at(-1);
  const previous = rows?.at(-2);
  return latest?.role === "assistant" && previous?.role === "user" && previous.content === prompt;
}

function semanticIntentDisplay(
  intent: NonNullable<StoredChatMessage["semanticIntent"]>,
  t: (fa: string, en: string) => string,
): string {
  const domains: Record<string, [string, string]> = {
    task: ["تسک‌ها", "Tasks"], calendar: ["تقویم", "Calendar"], goal: ["اهداف و OKR", "Goals & OKRs"],
    project: ["پروژه‌ها", "Projects"], team: ["تیم", "Team"], document: ["اسناد", "Documents"],
    routine: ["روتین‌ها", "Routines"], focus: ["تمرکز", "Focus"], mixed: ["چندبخشی", "Multi-domain"], general: ["عمومی", "General"],
  };
  const actions: Record<string, [string, string]> = {
    create: ["ایجاد", "Create"], update: ["ویرایش", "Update"], delete: ["حذف", "Delete"], complete: ["تکمیل", "Complete"],
    assign: ["واگذاری", "Assign"], schedule: ["زمان‌بندی", "Schedule"], reschedule: ["بازبرنامه‌ریزی", "Reschedule"],
    plan: ["برنامه‌ریزی", "Plan"], analyze: ["تحلیل", "Analyze"], inspect: ["بررسی", "Inspect"], explain: ["توضیح", "Explain"], unknown: ["نامشخص", "Unclear"],
  };
  const domain = domains[intent.domain] ?? domains.general!;
  const action = actions[intent.action] ?? actions.unknown!;
  return `${t(domain[0], domain[1])} · ${t(action[0], action[1])}`;
}

function toolDisplayLabel(tool: string, t: (fa: string, en: string) => string): string {
  const labels: Record<string, string> = {
    search_workspace: t("جست‌وجوی فضای کاری", "Workspace search"),
    get_team_analytics: t("تحلیل تیم", "Team analytics"),
    search_documents: t("جست‌وجوی اسناد", "Document search"),
    create_document: t("ایجاد سند", "Create document"),
    update_document: t("به‌روزرسانی سند", "Update document"),
    list_workspace_members: t("اعضای تیم", "Team members"),
    list_tasks: t("وظایف", "Tasks"),
    list_my_work_tasks: t("کارهای من در همه فضاها", "My work across workspaces"),
    list_goals: t("هدف‌ها", "Goals"),
    list_projects: t("پروژه‌ها", "Projects"),
    get_project_timeline: t("زمان‌بندی پروژه", "Project timeline"),
    list_routines: t("روتین‌ها", "Routines"),
    get_calendar: t("تقویم فضای کاری", "Workspace calendar"),
    get_my_work_calendar: t("تقویم یکپارچه من", "My unified calendar"),
    get_focus_insights: t("بینش تمرکز", "Focus insights"),
    get_progress: t("پیشرفت", "Progress"),
    propose_schedule: t("پیشنهاد زمان‌بندی", "Schedule proposal"),
    commit_schedule: t("ثبت در تقویم", "Add to calendar"),
    create_task: t("ایجاد وظیفه", "Create task"),
    create_task_recurrence: t("وظیفه تکرارشونده", "Recurring task"),
    update_task: t("به‌روزرسانی وظیفه", "Update task"),
    delete_task: t("حذف وظیفه", "Delete task"),
    update_project: t("به‌روزرسانی پروژه", "Update project"),
    create_project: t("ایجاد پروژه", "Create project"),
  };
  return labels[tool] ?? tool.replace(/_/g, " ");
}

function dictationErrorMessage(code: string, t: (fa: string, en: string) => string): string {
  if (code === "not-allowed" || code === "service-not-allowed") {
    return t("دسترسی میکروفن رد شد. از تنظیمات مرورگر اجازهٔ میکروفن را بده.", "Microphone access was blocked. Allow the microphone in your browser settings.");
  }
  if (code === "no-speech") return t("صدایی شنیده نشد؛ دوباره تلاش کن.", "No speech was detected. Try again.");
  if (code === "network") return t("اتصال سرویس تشخیص قطع شد.", "The speech service connection failed.");
  if (code === "audio-capture") return t("میکروفنی پیدا نشد.", "No microphone was found.");
  return t("دیکته در دسترس نیست؛ متن را تایپ کن.", "Dictation is unavailable; please type instead.");
}

const nxSpring = { type: "spring", stiffness: 320, damping: 30 } as const;
const nxSpringBouncy = { type: "spring", stiffness: 260, damping: 20 } as const;

const nxStagger: Variants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.07, delayChildren: 0.05 } },
};

const nxFadeUp: Variants = {
  hidden: { opacity: 0, y: 16 },
  show: { opacity: 1, y: 0, transition: { type: "spring", stiffness: 300, damping: 28 } },
};

type ChatRunRecord = {
  runId: string;
  scopeKey: string;
  kind: "send" | "regenerate";
  status: "creating" | "streaming";
  conversationId: string | null;
  slotKey: string;
  launchFreshSlotId: string | null;
  userText: string;
  streamed: string;
  controller: AbortController;
};

export function AssistantProductPage() {
  const { t, locale } = useLanguage();
  const { user } = useAuth();
  const { activeWorkspace } = useWorkspace();
  const queryClient = useQueryClient();
  const timezone = user?.timezone ?? "UTC";
  const today = todayIn(timezone);
  const weekFrom = startOfLocalDay(today, timezone).toISOString();
  const weekTo = startOfLocalDay(addDays(today, 7), timezone).toISOString();

  const conversations = useConversations();
  const createConversation = useCreateConversation();
  const deleteConversation = useDeleteConversation();
  const renameConversation = useRenameConversation();
  const chat = useChat();
  const pendingActions = usePendingActions();
  const approveAction = useApproveAction();
  const rejectAction = useRejectAction();

  const [reviewActionId, setReviewActionId] = useState<string | null>(null);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [startFresh, setStartFresh] = useState(false);
  const [freshSlotId, setFreshSlotId] = useState("fresh-0");
  const [message, setMessage] = useState("");
  const [chatFeedback, setChatFeedback] = useState<{ kind: "info" | "error"; message: string; retryable?: boolean } | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [headMenuOpen, setHeadMenuOpen] = useState(false);
  const [contextOpen, setContextOpen] = useState(false);
  const [historyQuery, setHistoryQuery] = useState("");
  const [conversationMenuId, setConversationMenuId] = useState<string | null>(null);
  const [renameConversationId, setRenameConversationId] = useState<string | null>(null);
  const [renameTitle, setRenameTitle] = useState("");
  const [deleteConversationId, setDeleteConversationId] = useState<string | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null);
  const [regeneratingMessageId, setRegeneratingMessageId] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<{ kind: "success" | "error" | "info"; message: string } | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [showScrollDown, setShowScrollDown] = useState(false);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const historyWrapRef = useRef<HTMLDivElement>(null);
  const sideDrawerRef = useRef<HTMLElement>(null);
  const headMenuWrapRef = useRef<HTMLDivElement>(null);
  const historySearchRef = useRef<HTMLInputElement>(null);
  const previousWorkspaceIdRef = useRef<string | null>(null);
  const previousUserIdRef = useRef<string | null>(null);
  const freshSlotSeqRef = useRef(0);
  // Per-conversation run store (R6.2 continuity, page-local): each
  // send/regenerate registers its own run (stable runId + dedicated
  // AbortController) in this ref map before any await; the viewed
  // conversation derives its pending/streamed display from its own run only.
  // The ref map doubles as the synchronous per-slot double-submit guard
  // (v18.75 semantics, now per conversation instead of one global page lock).
  const runsRef = useRef<Map<string, ChatRunRecord>>(new Map());
  const [runsVersion, setRunsVersion] = useState(0);
  const runSeqRef = useRef(0);
  const bumpRuns = () => setRunsVersion((version) => version + 1);
  const scopeKey = `${user?.id ?? ""}:${activeWorkspace?.id ?? ""}`;
  const scopeKeyRef = useRef(scopeKey);
  scopeKeyRef.current = scopeKey;
  const conversationIdRef = useRef<string | null>(null);
  conversationIdRef.current = conversationId;
  const freshSlotIdRef = useRef(freshSlotId);
  freshSlotIdRef.current = freshSlotId;
  const messages = useConversationMessages(conversationId);

  const viewSlotKey = conversationId ?? `fresh:${freshSlotId}`;
  const activeRuns = useMemo(
    () => [...runsRef.current.values()].filter((run) => run.scopeKey === scopeKey),
    // runsRef is the source of truth; runsVersion (bumped on every run
    // mutation) is the recompute trigger.
    [runsVersion, scopeKey],
  );
  const creating = activeRuns.some((run) => run.status === "creating");
  const viewedRun = activeRuns.find((run) => run.slotKey === viewSlotKey);
  const pendingQuestion = viewedRun?.kind === "send" ? viewedRun.userText : "";
  const streamedAnswer = viewedRun?.streamed ?? "";
  const busy = creating || Boolean(viewedRun);

  function currentViewSlotKey() {
    return conversationIdRef.current ?? `fresh:${freshSlotIdRef.current}`;
  }
  function findRunBySlot(slotKey: string) {
    for (const run of runsRef.current.values()) {
      if (run.scopeKey === scopeKeyRef.current && run.slotKey === slotKey) return run;
    }
    return undefined;
  }
  function anyCreating() {
    for (const run of runsRef.current.values()) {
      if (run.scopeKey === scopeKeyRef.current && run.status === "creating") return true;
    }
    return false;
  }
  function dropRuns(predicate: (run: ChatRunRecord) => boolean) {
    let changed = false;
    for (const run of [...runsRef.current.values()]) {
      if (!predicate(run)) continue;
      runsRef.current.delete(run.runId);
      run.controller.abort();
      changed = true;
    }
    if (changed) bumpRuns();
  }

  const tasksContext = useQuery({
    queryKey: ["tasks", "assistant-context", activeWorkspace?.id],
    enabled: Boolean(activeWorkspace?.id),
    queryFn: () => api.page<Array<{ id: string }>>("/tasks?page=1&pageSize=1"),
    staleTime: 60_000,
  });
  const calendarContext = useQuery({
    queryKey: ["calendar", "assistant-context", activeWorkspace?.id, weekFrom, weekTo],
    enabled: Boolean(activeWorkspace?.id),
    queryFn: () => api.get<unknown[]>(`/schedule/blocks?from=${encodeURIComponent(weekFrom)}&to=${encodeURIComponent(weekTo)}`),
    staleTime: 60_000,
  });
  const calendarConnections = useQuery({
    queryKey: ["calendar-connections", "assistant-context", activeWorkspace?.id],
    enabled: Boolean(activeWorkspace?.id),
    queryFn: () => api.get<Array<{ id: string; provider: string; status: "active" | "reauth_required" }>>("/integrations/calendars"),
    staleTime: 60_000,
  });
  const projects = useQuery({
    queryKey: ["projects", "assistant-context", activeWorkspace?.id],
    enabled: Boolean(activeWorkspace?.id),
    queryFn: async () => (await api.page<Project[]>("/projects?page=1&pageSize=50&status=active")).data,
    staleTime: 60_000,
  });
  const documentsContext = useQuery({
    queryKey: ["documents", "assistant-context", activeWorkspace?.id],
    enabled: Boolean(activeWorkspace?.id),
    queryFn: async () => (await api.page<Array<{ id: string; title: string }>>("/documents?page=1&pageSize=1")).data,
    staleTime: 60_000,
  });
  const activeProject = projects.data?.[0] ?? null;
  const projectContext = useQuery({
    queryKey: ["project-timeline", activeProject?.id, "assistant"],
    enabled: Boolean(activeProject?.id),
    queryFn: () => api.get<AssistantProjectContext>(`/projects/${activeProject!.id}/timeline`),
    staleTime: 60_000,
  });

  useEffect(() => {
    if (!conversationId && !startFresh && conversations.data?.length) setConversationId(conversations.data[0]!.id);
  }, [conversationId, startFresh, conversations.data]);

  useEffect(() => {
    const workspaceId = activeWorkspace?.id;
    if (!workspaceId) return;
    if (previousWorkspaceIdRef.current && previousWorkspaceIdRef.current !== workspaceId) {
      // Previous-scope runs are dropped (aborted + unregistered): their late
      // deltas/errors can no longer reach this scope's view, draft or feedback.
      dropRuns((run) => run.scopeKey !== scopeKeyRef.current);
      setConversationId(null);
      setStartFresh(false);
      setMessage("");
      setChatFeedback(null);
      setActionFeedback(null);
      setReviewActionId(null);
      setRegeneratingMessageId(null);
      setCopiedMessageId(null);
      setHistoryOpen(false);
      setHistoryQuery("");
      setConversationMenuId(null);
      setRenameConversationId(null);
      setDeleteConversationId(null);
      setDialogError(null);
    }
    previousWorkspaceIdRef.current = workspaceId;
  }, [activeWorkspace?.id]);

  // Owner switch (even inside the same workspace): the previous user's runs,
  // draft and feedback must never leak into the new owner's view.
  useEffect(() => {
    const userId = user?.id ?? null;
    if (previousUserIdRef.current && userId && previousUserIdRef.current !== userId) {
      dropRuns((run) => run.scopeKey !== scopeKeyRef.current);
      setConversationId(null);
      setStartFresh(false);
      setMessage("");
      setChatFeedback(null);
      setActionFeedback(null);
      setReviewActionId(null);
      setRegeneratingMessageId(null);
      setCopiedMessageId(null);
      setHistoryOpen(false);
      setHistoryQuery("");
      setConversationMenuId(null);
      setRenameConversationId(null);
      setDeleteConversationId(null);
      setDialogError(null);
    }
    if (userId) previousUserIdRef.current = userId;
  }, [user?.id]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: viewedRun ? "smooth" : "auto", block: "end" });
  }, [messages.data, streamedAnswer, pendingQuestion, viewedRun, chatFeedback]);

  useEffect(() => {
    const composer = composerRef.current;
    if (!composer) return;
    composer.style.height = "auto";
    composer.style.height = `${Math.min(composer.scrollHeight, 140)}px`;
  }, [message]);

  useEffect(() => {
    if (!historyOpen && !headMenuOpen) return;
    if (historyOpen) historySearchRef.current?.focus({ preventScroll: true });
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (historyOpen && !historyWrapRef.current?.contains(target) && !sideDrawerRef.current?.contains(target)) {
        setHistoryOpen(false);
        setConversationMenuId(null);
      }
      if (headMenuOpen && !headMenuWrapRef.current?.contains(target)) {
        setHeadMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setHistoryOpen(false);
        setHeadMenuOpen(false);
        setConversationMenuId(null);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [historyOpen, headMenuOpen]);

  // No abort-on-unmount: an in-flight run's promise chain (create -> stream)
  // continues while the page is unmounted, so returning to the same scope
  // never resends. The store is page-local, so a remount starts clean (no
  // phantom partial); the settled answer arrives via persisted history.

  const selectedConversation = conversations.data?.find((item) => item.id === conversationId);
  const latestStoredMessage = messages.data?.at(-1);
  const previousStoredMessage = messages.data?.at(-2);
  const canRegenerateLastReply = latestStoredMessage?.role === "assistant"
    && previousStoredMessage?.role === "user"
    && !latestStoredMessage.actions.some((action) => action.status === "pending" || action.status === "executing");
  const renameTarget = conversations.data?.find((item) => item.id === renameConversationId);
  const deleteTarget = conversations.data?.find((item) => item.id === deleteConversationId);

  const deadlines = useMemo(() => {
    const values = [
      ...(projectContext.data?.milestones ?? []).map((item) => ({ id: item.id, title: item.name, dueAt: item.dueAt })),
      ...(projectContext.data?.tasks ?? []).map((item) => ({ id: item.id, title: item.title, dueAt: item.dueAt })),
    ].filter((item) => item.dueAt && new Date(item.dueAt).getTime() >= Date.now())
      .sort((a, b) => a.dueAt!.localeCompare(b.dueAt!));
    return values.slice(0, 4);
  }, [projectContext.data]);

  const connectedCalendarCount = calendarConnections.data?.filter((connection) => connection.status === "active").length ?? 0;
  const externalCalendarState: ContextSourceState = calendarConnections.isSuccess
    ? connectedCalendarCount > 0 ? "ready" : calendarConnections.data.length > 0 ? "needs-attention" : "not-connected"
    : sourceState(false, calendarConnections.isError);
  const contextSources: ContextSource[] = [
    { key: "tasks", label: t("وظایف", "Tasks"), state: sourceState(tasksContext.isSuccess, tasksContext.isError) },
    { key: "projects", label: t("پروژه‌ها", "Projects"), state: sourceState(projects.isSuccess, projects.isError) },
    { key: "calendar", label: t("برنامه", "Schedule"), state: sourceState(calendarContext.isSuccess, calendarContext.isError) },
    { key: "external-calendar", label: t("تقویم خارجی", "Calendar sync"), state: externalCalendarState },
    { key: "documents", label: t("اسناد", "Documents"), state: sourceState(documentsContext.isSuccess, documentsContext.isError) },
  ];

  const promptSuggestions = [
    { icon: <ListChecks size={15} />, label: t("اولویت‌های امروز", "Today's priorities"), prompt: t("اولویت‌های مهم امروز من را با توجه به موعدها و اهمیت کارها خلاصه کن.", "Summarize my most important tasks for today based on due dates and priority.") },
    { icon: <CalendarDays size={15} />, label: t("برنامه‌ریزی هفته", "Plan my week"), prompt: t("برای این هفته با توجه به وظایف و زمان آزاد من یک برنامه واقع‌بینانه پیشنهاد بده.", "Build a realistic plan for my week based on my tasks and available time.") },
    { icon: <Target size={15} />, label: t("بررسی پروژه", "Project update"), prompt: t("وضعیت پروژه فعال من را خلاصه کن و ریسک‌ها و قدم بعدی را مشخص کن.", "Summarize my active project and identify risks and the next best step.") },
    { icon: <Zap size={15} />, label: t("پیدا کردن موانع", "Find blockers"), prompt: t("وظایف عقب‌افتاده، وابستگی‌ها و موانع احتمالی کارهایم را بررسی کن.", "Review overdue tasks, dependencies and possible blockers in my workspace.") },
    { icon: <ListChecks size={15} />, label: t("ساخت تسک", "Create a task"), prompt: t("یک تسک با عنوان «آماده‌سازی ارائه محصول» بساز و فقط اگر اطلاعات کافی داری زمان و اولویت آن را هم تنظیم کن.", "Create a task titled ‘Prepare the product demo’ and set its estimate and priority only if enough information is available.") },
    { icon: <CalendarDays size={15} />, label: t("زمان‌بندی وظایف", "Schedule my tasks"), prompt: t("وظایف زمان‌بندی‌نشده‌ام را با بررسی تقویم و ظرفیت روزها در یک برنامه واقع‌بینانه قرار بده و برای تأیید آماده کن.", "Schedule my unscheduled tasks realistically after checking my calendar and daily capacity, then prepare the changes for approval.") },
  ];

  const welcomeCards = [
    { icon: <CalendarDays size={16} />, label: t("برنامه امروز من", "Plan my day"), prompt: promptSuggestions[1]!.prompt },
    { icon: <FolderKanban size={16} />, label: t("بررسی وضعیت پروژه", "Review project status"), prompt: promptSuggestions[2]!.prompt },
    { icon: <Target size={16} />, label: t("پیدا کردن اولویت بعدی من", "Find my next priority"), prompt: promptSuggestions[0]!.prompt },
    { icon: <Plus size={16} />, label: t("ثبت یک تسک", "Capture a task"), prompt: promptSuggestions[4]!.prompt },
  ];

  const filteredConversations = useMemo(() => {
    const query = historyQuery.trim().toLocaleLowerCase();
    if (!query) return conversations.data ?? [];
    return (conversations.data ?? []).filter((item) => `${item.title} ${item.preview ?? ""}`.toLocaleLowerCase().includes(query));
  }, [conversations.data, historyQuery]);
  const weekAgo = addDays(today, -7);
  const conversationGroups = [
    { key: "today", label: t("امروز", "Today"), items: filteredConversations.filter((item) => localDate(item.lastMessageAt, timezone) === today) },
    { key: "recent", label: t("۷ روز گذشته", "Last 7 days"), items: filteredConversations.filter((item) => { const day = localDate(item.lastMessageAt, timezone); return day < today && day >= weekAgo; }) },
    { key: "older", label: t("قدیمی‌تر", "Earlier"), items: filteredConversations.filter((item) => localDate(item.lastMessageAt, timezone) < weekAgo) },
  ].filter((group) => group.items.length > 0);

  async function checkSavedReply(id: string, prompt: string) {
    try {
      const rows = await queryClient.fetchQuery({
        queryKey: ["ai", "conversation-messages", id],
        queryFn: async () => (await api.page<StoredChatMessage[]>(`/ai/conversations/${id}/messages?page=1&pageSize=100`)).data,
        staleTime: 0,
      });
      return hasSavedAssistantReply(rows, prompt);
    } catch {
      return false;
    }
  }

  // Every chat failure is mapped to a localized, actionable message by
  // layer (v18.78/v18.80): transport down, AI provider unavailable, or an
  // unexpected server response. Raw English fallbacks such as
  // "Something went wrong (HTTP 500)" must never reach the user.
  function chatFailureMessage(error: unknown): string {
    if (error instanceof ApiError) {
      if (error.code === "NETWORK_ERROR" || error.status === 0) {
        return t("اتصال به سرور برقرار نشد؛ مطمئن شو سرور API روشن است و بعد دوباره تلاش کن.", "Could not reach the server. Make sure the API server is running, then try again.");
      }
      const providerCodes = ["AI_PROVIDER_ERROR", "AI_PROVIDER_UNAVAILABLE", "AI_PROVIDER_CIRCUIT_OPEN", "AI_UNAVAILABLE", "AI_UNEXPECTED_ERROR", "AI_TIMEOUT", "AI_BAD_RESPONSE", "AI_RATE_LIMITED", "GAPGPT_BILLING_REQUIRED", "GAPGPT_ACCESS_DENIED", "GAPGPT_MODEL_NOT_FOUND"];
      if (providerCodes.includes(error.code) || error.status === 502 || error.status === 503 || error.status === 504) {
        return t("پاسخ کامل نشد؛ اتصال به سرویس هوش مصنوعی برقرار نشد. چند لحظه دیگر دوباره تلاش کن.", "The reply couldn't be completed because the AI service didn't respond. Please try again in a moment.");
      }
      if (error.status >= 500 || error.code === "INTERNAL_ERROR" || error.code === "UNKNOWN") {
        const ref = error.requestId ? ` · ${error.requestId}` : "";
        return t(`سرور پاسخ نامعتبر برگرداند (HTTP ${error.status})؛ مطمئن شو سرور API روشن و به‌روز است و بعد دوباره تلاش کن.${ref}`, `The server returned an unexpected response (HTTP ${error.status}). Make sure the API server is running and up to date, then try again.${ref}`);
      }
      return error.message;
    }
    return error instanceof Error ? error.message : t("پاسخ دستیار دریافت نشد.", "The assistant could not complete the reply.");
  }

  type StartRunTarget = {
    conversationId: string | null;
    freshSlotId: string | null;
    slotKey: string;
    kind: "send" | "regenerate";
    userText: string;
    isAutoRetry?: boolean;
    regeneratingId?: string;
  };

  async function startRun(target: StartRunTarget): Promise<void> {
    const runId = `run-${++runSeqRef.current}`;
    const controller = new AbortController();
    const run: ChatRunRecord = {
      runId,
      scopeKey: scopeKeyRef.current,
      kind: target.kind,
      status: target.conversationId ? "streaming" : "creating",
      conversationId: target.conversationId,
      slotKey: target.slotKey,
      launchFreshSlotId: target.freshSlotId,
      userText: target.userText,
      streamed: "",
      controller,
    };
    runsRef.current.set(runId, run);
    bumpRuns();
    const viewingThisRun = () => currentViewSlotKey() === run.slotKey;
    if (viewingThisRun()) {
      setMessage("");
      setChatFeedback(null);
    }
    try {
      let id = run.conversationId;
      if (!id) {
        const created = await createConversation.mutateAsync(run.userText.slice(0, 70));
        // Scope switch dropped this run while creation was in flight: the
        // late creation must not select a conversation or start a stream in
        // the new scope.
        if (!runsRef.current.has(runId)) return;
        id = created.id;
        run.conversationId = id;
        run.slotKey = id;
        run.status = "streaming";
        if (currentViewSlotKey() === `fresh:${run.launchFreshSlotId}`) {
          setConversationId(id);
          setStartFresh(false);
        }
        bumpRuns();
      }
      if (controller.signal.aborted) throw new DOMException("The request was cancelled.", "AbortError");
      if (!runsRef.current.has(runId)) return;
      const onDelta = (delta: string) => {
        const live = runsRef.current.get(runId);
        if (!live) return;
        live.streamed += delta;
        bumpRuns();
      };
      if (run.kind === "regenerate") {
        await chat.mutateAsync({ conversationId: id, regenerate: true, message: run.userText, signal: controller.signal, onDelta });
      } else {
        await chat.mutateAsync({ conversationId: id, message: run.userText, signal: controller.signal, onDelta });
      }
      runsRef.current.delete(runId);
      bumpRuns();
      if (target.regeneratingId) setRegeneratingMessageId((current) => (current === target.regeneratingId ? null : current));
    } catch (error) {
      const live = runsRef.current.get(runId);
      // Dropped by a scope switch: stay silent — no draft restore, feedback
      // or selection may leak into the new scope.
      if (!live) return;
      runsRef.current.delete(runId);
      bumpRuns();
      if (target.regeneratingId) setRegeneratingMessageId((current) => (current === target.regeneratingId ? null : current));
      // Settled in the background while another conversation is viewed:
      // never touch the viewed slot's draft or feedback.
      if (!viewingThisRun()) return;
      const saved = Boolean(run.conversationId && (await checkSavedReply(run.conversationId, run.userText)));
      if (scopeKeyRef.current !== run.scopeKey || !viewingThisRun()) return;
      if (saved) {
        setMessage("");
        setChatFeedback({ kind: "info", message: run.kind === "regenerate"
          ? t("پاسخ جدید ذخیره شده است؛ تاریخچه به‌روزرسانی شد.", "The regenerated reply was saved; history has been refreshed.")
          : t("پاسخ در گفتگو ذخیره شده است؛ تاریخچه به‌روزرسانی شد.", "The reply was saved to this conversation; history has been refreshed.") });
      } else {
        setMessage(run.userText);
        if (controller.signal.aborted || (error instanceof Error && error.name === "AbortError")) {
          setChatFeedback({ kind: "info", retryable: true, message: run.kind === "regenerate"
            ? t("تولید دوباره متوقف شد. برای ادامه، دوباره ارسال کن.", "Regeneration stopped. Send again to continue this turn.")
            : t("پاسخ متوقف شد. برای ادامه، دوباره ارسال کن.", "Response stopped. Send again to continue this turn.") });
        } else if (!target.isAutoRetry && error instanceof ApiError && error.status >= 500 && (error.code === "UNKNOWN" || error.code === "INTERNAL_ERROR")) {
          // Transient proxy 500 (API process restarting/unreachable for a
          // moment; the response never came from the API — no requestId).
          // The user row is already persisted server-side and the backend
          // dedupes pending-turn retries, so one delayed retry is safe.
          setChatFeedback({ kind: "info", message: t("اتصال لحظه‌ای سرور قطع شد؛ در حال تلاش مجدد…", "The server connection hiccuped; retrying…") });
          await new Promise((resolve) => setTimeout(resolve, 1500));
          if (scopeKeyRef.current !== run.scopeKey) return;
          if (findRunBySlot(run.slotKey)) return;
          await startRun({ conversationId: run.conversationId, freshSlotId: run.launchFreshSlotId, slotKey: run.slotKey, kind: run.kind, userText: run.userText, isAutoRetry: true, regeneratingId: target.regeneratingId });
          return;
        } else {
          setChatFeedback({ kind: "error", retryable: true, message: chatFailureMessage(error) });
        }
      }
    }
  }

  async function submit(event?: FormEvent, override?: string) {
    event?.preventDefault();
    const value = (override ?? message).trim();
    if (!value) return;
    const targetSlotKey = conversationId ?? `fresh:${freshSlotId}`;
    // Per-slot in-flight guard (synchronous via runsRef): a second submit to
    // the SAME conversation/fresh slot is dropped; other conversations stay
    // sendable while this one streams.
    if (findRunBySlot(targetSlotKey)) return;
    await startRun({
      conversationId,
      freshSlotId: conversationId ? null : freshSlotId,
      slotKey: targetSlotKey,
      kind: "send",
      userText: value,
    });
  }

  function stopResponse() {
    findRunBySlot(currentViewSlotKey())?.controller.abort();
  }

  async function regenerateLastResponse() {
    if (!conversationId || !canRegenerateLastReply || !latestStoredMessage || !previousStoredMessage) return;
    if (findRunBySlot(conversationId) || anyCreating()) return;
    setRegeneratingMessageId(latestStoredMessage.id);
    await startRun({
      conversationId,
      freshSlotId: null,
      slotKey: conversationId,
      kind: "regenerate",
      userText: previousStoredMessage.content,
      regeneratingId: latestStoredMessage.id,
    });
  }

  function newChat() {
    if (anyCreating()) return;
    freshSlotSeqRef.current += 1;
    setFreshSlotId(`fresh-${freshSlotSeqRef.current}`);
    setConversationId(null);
    setStartFresh(true);
    setMessage("");
    setChatFeedback(null);
    setActionFeedback(null);
    setReviewActionId(null);
    setCopiedMessageId(null);
    setHistoryOpen(false);
    setConversationMenuId(null);
    composerRef.current?.focus();
  }

  function chooseConversation(id: string) {
    if (anyCreating()) return;
    setConversationId(id);
    setStartFresh(false);
    setMessage("");
    setChatFeedback(null);
    setActionFeedback(null);
    setReviewActionId(null);
    setCopiedMessageId(null);
    setHistoryOpen(false);
    setConversationMenuId(null);
  }

  function handleComposerKeyDown(event: ReactKeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  }

  async function copyMessage(id: string, content: string) {
    try {
      await navigator.clipboard.writeText(content);
      setCopiedMessageId(id);
      window.setTimeout(() => setCopiedMessageId((current) => current === id ? null : current), 1800);
    } catch {
      setChatFeedback({ kind: "error", message: t("دسترسی به کلیپ‌بورد ممکن نیست.", "Clipboard access is unavailable in this browser context.") });
    }
  }

  function openRename(conversationIdToRename: string, title: string) {
    setDialogError(null);
    setRenameConversationId(conversationIdToRename);
    setRenameTitle(title);
    setConversationMenuId(null);
    setHistoryOpen(false);
  }

  async function saveConversationName(event: FormEvent) {
    event.preventDefault();
    if (!renameConversationId || !renameTitle.trim()) return;
    try {
      await renameConversation.mutateAsync({ id: renameConversationId, title: renameTitle.trim() });
      setRenameConversationId(null);
      setChatFeedback({ kind: "info", message: t("نام گفتگو به‌روزرسانی شد.", "Conversation renamed.") });
    } catch (error) {
      setDialogError(error instanceof Error ? error.message : t("تغییر نام گفتگو انجام نشد.", "Could not rename this conversation."));
    }
  }

  async function confirmDeleteConversation() {
    if (!deleteConversationId) return;
    const id = deleteConversationId;
    try {
      await deleteConversation.mutateAsync(id);
      const orphanRun = [...runsRef.current.values()].find((run) => run.conversationId === id || run.slotKey === id);
      if (orphanRun) {
        runsRef.current.delete(orphanRun.runId);
        orphanRun.controller.abort();
        bumpRuns();
      }
      if (conversationId === id) {
        setConversationId(null);
        setStartFresh(true);
        setMessage("");
      }
      setDeleteConversationId(null);
      setDialogError(null);
      setChatFeedback({ kind: "info", message: t("گفتگو حذف شد.", "Conversation deleted.") });
    } catch (error) {
      setDialogError(error instanceof Error ? error.message : t("حذف گفتگو انجام نشد.", "Could not delete this conversation."));
    }
  }

  async function resolveAction(id: string, mode: "approve" | "reject") {
    setActionFeedback(null);
    try {
      if (mode === "approve") {
        // The API executes the approved action synchronously and returns its
        // persisted status. Never tell the user it was queued when it already
        // finished, or that it succeeded when the server marked it failed.
        const result = await approveAction.mutateAsync(id);
        setReviewActionId(null);
        if (result.status === "executed") {
          setActionFeedback({ kind: "success", message: t("تغییر با موفقیت در سیستم ثبت شد.", "The change was successfully applied.") });
        } else if (result.status === "failed") {
          setActionFeedback({ kind: "error", message: t("تأیید انجام شد، اما اجرای عملیات ناموفق بود و تغییری ثبت نشد.", "Approval was received, but execution failed. No successful change was recorded.") });
        } else if (result.status === "executing") {
          setActionFeedback({ kind: "info", message: t("تأیید شد؛ عملیات هنوز در حال اجراست.", "Approved; the action is still executing.") });
        } else {
          setActionFeedback({ kind: "info", message: t("وضعیت نهایی عملیات هنوز مشخص نیست؛ وضعیت را دوباره بررسی کن.", "The final action status is not available yet. Check the status again.") });
        }
      } else {
        await rejectAction.mutateAsync(id);
        setReviewActionId(null);
        setActionFeedback({ kind: "info", message: t("پیشنهاد رد شد و تغییری اعمال نشد.", "The proposal was rejected; no change was applied.") });
      }
    } catch (error) {
      setActionFeedback({ kind: "error", message: error instanceof Error ? error.message : t("عملیات انجام نشد. دوباره تلاش کن.", "The action failed. Please try again.") });
    }
  }

  // Browser-native dictation (ported from the v18.62 assistant branch): the transcript
  // is appended to the draft — never sent automatically unless the user opted in.
  const messageRef = useRef(message);
  messageRef.current = message;
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const [embeddedPreview] = useState(() => typeof window !== "undefined" && window.self !== window.top);
  const [autoSendDictation, setAutoSendDictation] = useState(false);
  const autoSendRef = useRef(autoSendDictation);
  autoSendRef.current = autoSendDictation;
  // Dictation language is explicit and Persian-first: the UI locale defaults to "en", so
  // deriving the recogniser language from it made Persian speech transcribe as gibberish.
  const [dictationLang, setDictationLang] = useState<"fa-IR" | "en-US">(() => {
    if (typeof window === "undefined") return "fa-IR";
    return window.localStorage.getItem("nexora-dictation-lang") === "en-US" ? "en-US" : "fa-IR";
  });
  useEffect(() => {
    window.localStorage.setItem("nexora-dictation-lang", dictationLang);
  }, [dictationLang]);
  const dictation = useSpeechRecognition({
    lang: dictationLang,
    onText: (text) => {
      const next = messageRef.current.trim() ? `${messageRef.current.trim()} ${text}` : text;
      setMessage(next);
      if (autoSendRef.current && !busyRef.current) void submit(undefined, next);
    },
  });

  useEffect(() => {
    if (conversationId && !viewedRun && !creating) {
      composerRef.current?.focus({ preventScroll: true });
    }
  }, [conversationId, viewedRun, creating]);

  const isEmptyChat = !conversationId && !pendingQuestion;

  const composerArea = (
            <div className="nx-composer-area">
<motion.form className="nx-composer" onSubmit={(event) => void submit(event)} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ ...nxSpringBouncy, delay: 0.08 }}>
                <motion.button type="button" className="nx-plus-btn" onClick={newChat} disabled={creating} whileTap={{ scale: 0.9 }} transition={nxSpring} aria-label={t("گفتگوی جدید", "New chat")} title={t("گفتگوی جدید", "New chat")}><Plus size={19} /></motion.button>
                <textarea ref={composerRef} rows={1} value={message} onChange={(event) => { setMessage(event.target.value); if (chatFeedback) setChatFeedback(null); }} onKeyDown={handleComposerKeyDown} placeholder={t("پیامت را بنویس… مثلاً برنامه این هفته‌ام را تنظیم کن", "Message NEXORA… e.g. help me plan this week")} aria-label={t("پیام به دستیار", "Message the assistant")} disabled={busy} />
                <div className="nx-composer-tools">
                <button type="button" className={`nx-context-pill${contextOpen ? " is-active" : ""}`} aria-pressed={contextOpen} aria-label={t("نمایش زمینه فضای کاری", "Toggle workspace context")} title={t("زمینه فضای کاری", "Workspace context")} onClick={() => setContextOpen((open) => !open)}><Sparkles size={13} />NEXORA AI<ChevronDown size={13} className="nx-context-pill-chevron" /></button>
                <span className="nx-tools-spacer" aria-hidden="true" />
                {dictation.supported && dictation.listening && (
                  <span className="nx-dictation-level" aria-hidden="true">
                    {[0.45, 1, 0.7].map((factor, index) => (
                      <span key={index} style={{ transform: `scaleY(${Math.max(0.12, dictation.level * factor)})` }} />
                    ))}
                  </span>
                )}
                {dictation.supported && (
                  <motion.button type="button" className={`nx-mic-btn${dictation.listening ? " is-listening" : ""}`} onClick={dictation.toggle} disabled={busy && !dictation.listening} whileHover={{ scale: 1.08 }} whileTap={{ scale: 0.9 }} transition={nxSpring} aria-label={dictation.listening ? t("پایان دیکته", "Stop dictation") : t("دیکته صوتی", "Voice dictation")} aria-pressed={dictation.listening} title={dictation.listening ? t("پایان دیکته", "Stop dictation") : t("دیکته صوتی", "Voice dictation")}>
                    <AnimatePresence mode="wait" initial={false}>
                      {dictation.listening ? <motion.span key="mic-off" className="nx-mic-icon" initial={{ opacity: 0, scale: 0.5, rotate: -25 }} animate={{ opacity: 1, scale: 1, rotate: 0 }} exit={{ opacity: 0, scale: 0.5 }}><MicOff size={17} /></motion.span> : <motion.span key="mic" className="nx-mic-icon" initial={{ opacity: 0, scale: 0.5, rotate: 25 }} animate={{ opacity: 1, scale: 1, rotate: 0 }} exit={{ opacity: 0, scale: 0.5 }}><Mic size={17} /></motion.span>}
                    </AnimatePresence>
                  </motion.button>
                )}
                {viewedRun?.status === "streaming" ? (
                  <motion.button type="button" className="nx-send is-stop" onClick={stopResponse} aria-label={t("توقف پاسخ", "Stop response")} title={t("توقف پاسخ", "Stop response")} whileTap={{ scale: 0.88 }}><Square size={14} fill="currentColor" /></motion.button>
                ) : (
                  <motion.button type="submit" className="nx-send" disabled={!message.trim() || creating} aria-label={t("ارسال پیام", "Send message")} title={t("ارسال پیام", "Send message")} whileHover={{ scale: 1.12 }} whileTap={{ scale: 0.88 }} transition={nxSpringBouncy}>
                    <AnimatePresence mode="wait" initial={false}>
                      {viewedRun?.status === "creating" ? <motion.span key="loading" initial={{ opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.6 }}><LoaderCircle size={17} className="assistant-spin" /></motion.span> : <motion.span key="send" initial={{ opacity: 0, scale: 0.6, rotate: -30 }} animate={{ opacity: 1, scale: 1, rotate: 0 }} exit={{ opacity: 0, scale: 0.6 }}><ArrowUp size={17} /></motion.span>}
                    </AnimatePresence>
                  </motion.button>
                )}
                </div>
              </motion.form>
              <AnimatePresence initial={false}>
                {(dictation.listening || dictation.interim || dictation.error) && (
                  <motion.div key="nx-dictation-status" className="nx-dictation-status" role="status" aria-live="polite" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={nxSpring}>
                    {dictation.error ? (
                      <span className="nx-dictation-error" role="alert">{dictationErrorMessage(dictation.error, t)}{embeddedPreview ? t(" — این صفحه داخل قاب پیش‌نمایش است؛ میکروفن در تب جدید بهتر کار می‌کند.", " — this page is inside a preview frame; the microphone works better in a new tab.") : ""}</span>
                    ) : (
                      <>
                        <span className="nx-dictation-dot" aria-hidden="true" />
                        <span>{dictation.interim || t("در حال شنیدن… صحبت کن", "Listening… speak now")}</span>
                      </>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>
              <div className="nx-composer-caption">
                <ShieldCheck size={13} className="nx-caption-shield" aria-hidden="true" />
                <span className="nx-caption-hint">{t("هیچ تغییری در فضای کاری‌ات اعمال نمی‌شود مگر اینکه تأیید کنی.", "Nothing changes in your workspace until you approve it.")}</span>
                {dictation.supported && (
                  <span className="nx-caption-tools">
                    {dictation.supported && (
                  <button type="button" className="nx-dictation-chip" onClick={() => setDictationLang((current) => (current === "fa-IR" ? "en-US" : "fa-IR"))} disabled={busy || dictation.listening} aria-label={t("زبان دیکته", "Dictation language")} title={t("زبان دیکته", "Dictation language")}>{dictationLang === "fa-IR" ? "فارسی" : "EN"}</button>
                )}
                {dictation.supported && (
                  <button type="button" className={`nx-dictation-chip${autoSendDictation ? " is-on" : ""}`} onClick={() => setAutoSendDictation((current) => !current)} disabled={busy} aria-pressed={autoSendDictation} aria-label={t("ارسال خودکار پس از دیکته", "Auto-send after dictation")} title={t("ارسال خودکار پس از دیکته", "Auto-send after dictation")}>{autoSendDictation ? t("خودکار", "Auto") : t("دستی", "Manual")}</button>
                )}
                  </span>
                )}
              </div>
            </div>
  );

  return (
    <MotionConfig reducedMotion="user">
      <div className="nx-chat-page">
        <motion.div className={`nx-chat-shell ${contextOpen ? "has-context" : ""}`} initial={{ opacity: 0, y: 18, scale: 0.992 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ ...nxSpringBouncy, delay: 0.04 }}>
          {historyOpen && <button type="button" className="nx-side-overlay" aria-label={t("بستن تاریخچه", "Close history")} onClick={() => setHistoryOpen(false)} />}
          <aside ref={sideDrawerRef} id="assistant-conversation-sidebar" className={`nx-chat-sidebar${historyOpen ? " is-open" : ""}`} aria-label={t("گفتگوهای قبلی", "Conversation history")}>
            <div className="nx-side-top">
              <button type="button" className="nx-side-close" aria-label={t("بستن تاریخچه", "Close history")} onClick={() => setHistoryOpen(false)}><X size={16} /></button>
              <label className="nx-search"><Search size={15} /><input ref={historySearchRef} value={historyQuery} onChange={(event) => setHistoryQuery(event.target.value)} placeholder={t("جست‌وجوی گفتگوها…", "Search conversations...")} aria-label={t("جست‌وجوی گفتگوها", "Search conversations")} /></label>
              <motion.button type="button" className="nx-new-chat" disabled={creating} onClick={newChat} whileHover={{ scale: 1.03 }} whileTap={{ scale: 0.97 }} transition={nxSpring}><Plus size={16} />{t("گفتگوی جدید", "New Chat")}</motion.button>
            </div>
            <div className="nx-conv-list">
              {conversations.isPending ? <p className="nx-side-empty"><LoaderCircle size={15} className="assistant-spin" />{t("در حال بارگذاری…", "Loading conversations…")}</p> : conversations.isError ? <div className="nx-side-empty"><p>{t("تاریخچه بارگذاری نشد.", "Could not load history.")}</p><button type="button" onClick={() => void conversations.refetch()}>{t("تلاش دوباره", "Try again")}</button></div> : conversationGroups.length ? conversationGroups.map((group) => (
                <section className="nx-conv-group" key={group.key}>
                  <h3>{group.label}</h3>
                  {group.items.map((conversation) => (
                    <motion.div key={conversation.id} className={`nx-conv-row ${conversation.id === conversationId ? "is-selected" : ""}`} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={nxSpring}>
                      <button type="button" className="nx-conv-select" disabled={creating} onClick={() => chooseConversation(conversation.id)}>
                        <span className="nx-conv-icon"><Sparkles size={15} /></span>
                        <span className="nx-conv-copy"><strong>{conversation.title}</strong><small>{conversation.preview || t("گفتگوی جدید", "New conversation")}</small></span>
                        <time>{formatMessageTime(conversation.lastMessageAt, locale, timezone)}</time>
                      </button>
                      <button type="button" className="nx-conv-menu-btn" aria-label={t("گزینه‌های گفتگو", "Conversation options")} aria-expanded={conversationMenuId === conversation.id} onClick={() => setConversationMenuId((current) => current === conversation.id ? null : conversation.id)}><MoreHorizontal size={15} /></button>
                      {conversationMenuId === conversation.id && <div className="nx-conv-menu" role="menu">
                        <button type="button" role="menuitem" onClick={() => openRename(conversation.id, conversation.title)}><Pencil size={13} />{t("تغییر نام", "Rename")}</button>
                        <button type="button" role="menuitem" onClick={() => { setDialogError(null); setDeleteConversationId(conversation.id); setConversationMenuId(null); }}><Trash2 size={13} />{t("حذف گفتگو", "Delete conversation")}</button>
                      </div>}
                    </motion.div>
                  ))}
                </section>
              )) : <p className="nx-side-empty">{historyQuery ? t("گفتگویی با این عبارت پیدا نشد.", "No conversations match that search.") : t("هنوز گفتگویی ثبت نشده است.", "No conversations yet.")}</p>}
            </div>
            <footer className="nx-side-foot"><Sparkles size={14} /><span>{t("دستیار هوشمند فضای کاری تو", "Your workspace copilot")}</span></footer>
          </aside>

          <section className="nx-chat-main">
            <div className="nx-chat-head">
              <div className="nx-head-id">
                <span className="nx-head-badge" aria-hidden="true"><Sparkles size={15} /></span>
                <div className="nx-head-copy"><h1>NEXORA AI</h1></div>
                <span className="nx-head-divider" aria-hidden="true" />
                <div className={`nx-status ${busy ? "is-busy" : ""}`}><span />{busy ? t("در حال پاسخ‌گویی", "Working") : t("آماده پاسخ‌گویی", "Ready")}</div>
              </div>
              <div className="nx-head-tools">
                <div className="nx-history-wrap" ref={historyWrapRef}>
                  <button type="button" className="nx-history-btn" aria-label={t("تاریخچه", "History")} aria-expanded={historyOpen} aria-controls="assistant-conversation-sidebar" disabled={creating} onClick={() => setHistoryOpen(true)}><History size={15} />{t("تاریخچه", "History")}</button>
                </div>
                <button type="button" className={`nx-icon-btn is-bordered ${contextOpen ? "is-active" : ""}`} aria-label={t("نمایش زمینه فضای کاری", "Toggle workspace context")} title={t("زمینه فضای کاری", "Workspace context")} aria-expanded={contextOpen} onClick={() => setContextOpen((open) => !open)}><SlidersHorizontal size={16} /></button>
                <div className="nx-head-menu-wrap" ref={headMenuWrapRef}>
                  <button type="button" className="nx-icon-btn is-bordered" aria-label={t("گزینه‌های بیشتر", "More options")} title={t("گزینه‌های بیشتر", "More options")} aria-expanded={headMenuOpen} aria-haspopup="menu" onClick={() => setHeadMenuOpen((open) => !open)}><MoreHorizontal size={17} /></button>
                  {headMenuOpen && (
                    <div className="nx-head-menu" role="menu">
                      <Link href="/agent" role="menuitem" onClick={() => setHeadMenuOpen(false)}><WandSparkles size={15} />{t("اجرای مأموریت", "Run a mission")}</Link>
                      <button type="button" role="menuitem" disabled={creating} onClick={() => { setHeadMenuOpen(false); newChat(); }}><Plus size={15} />{t("گفتگوی جدید", "New chat")}</button>
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div ref={scrollRef} className="nx-chat-scroll" role="log" aria-live="polite" aria-relevant="additions text" onScroll={(event) => { const el = event.currentTarget; setShowScrollDown(el.scrollHeight - el.scrollTop - el.clientHeight > 260); }}>
              <div className="nx-thread">
                {messages.isPending && conversationId && <div className="nx-chat-loading"><span className="nx-dots"><i /><i /><i /></span>{t("در حال دریافت گفتگو…", "Loading conversation…")}</div>}
                {messages.isError && conversationId && <div className="nx-inline-error"><AlertCircle size={17} /><div><strong>{t("گفتگو بارگذاری نشد", "Conversation could not be loaded")}</strong><p>{messages.error.message}</p></div><button type="button" className="nx-btn-ghost" onClick={() => void messages.refetch()}>{t("تلاش دوباره", "Retry")}</button></div>}

                <AnimatePresence mode="wait">
                  {!conversationId && !pendingQuestion && (
                    <motion.div key="nx-welcome" className="nx-welcome" initial="hidden" animate="show" variants={nxStagger}>
                      <motion.div className="nx-welcome-orb" variants={nxFadeUp} aria-hidden="true"><Sparkles size={26} /></motion.div>
                      <motion.h2 className="nx-welcome-title" variants={nxFadeUp}>{t("فضای کاری تو، رو به جلو حرکت می‌کند", "Your workspace, moving forward.")}</motion.h2>
                      <motion.p className="nx-welcome-sub" variants={nxFadeUp}>{t("فکر کن، برنامه‌ریزی کن و کارها را انجام بده — همه در یک گفتگو.", "Think, plan, and get things done — all in one conversation.")}</motion.p>
                      <motion.div className="nx-welcome-strip" variants={nxFadeUp} aria-label={t("وضعیت اتصال فضای کاری", "Workspace connection status")}>
                        <span className={`nx-strip-item is-${activeWorkspace?.id ? "ready" : "checking"}`}><i />{t("فضای کاری متصل است", "Workspace connected")}</span>
                        {contextSources.filter((source) => ["projects", "calendar", "tasks"].includes(source.key)).map((source) => (
                          <span key={source.key} className={`nx-strip-item is-${source.state}`}><i />{source.label}</span>
                        ))}
                      </motion.div>
                      <motion.p className="nx-welcome-label" variants={nxFadeUp}>{t("با یک پیام شروع کن", "Start with a prompt")}</motion.p>
                      <motion.div className="nx-suggest-row" variants={nxStagger}>
                        {welcomeCards.map((card) => (
                          <motion.button key={card.label} type="button" className="nx-suggest-pill" disabled={busy} variants={nxFadeUp} whileHover={{ scale: 1.02 }} whileTap={{ scale: 0.97 }} transition={nxSpring} onClick={() => { setMessage(card.prompt); composerRef.current?.focus(); }}>{card.icon}<span>{card.label}</span></motion.button>
                        ))}
                      </motion.div>
                      {composerArea}
                      <motion.p className="nx-welcome-foot" variants={nxFadeUp}>{t("NEXORA · دستیار شخصی فضای کاری تو", "NEXORA · YOUR PERSONAL WORKSPACE ASSISTANT")}</motion.p>
                    </motion.div>
                  )}
                </AnimatePresence>

                {(messages.data ?? []).filter((item) => item.id !== regeneratingMessageId).map((item, index) => (
                  <motion.div key={item.id} className={`nx-row ${item.role === "user" ? "is-user" : "is-assistant"}`} initial={{ opacity: 0, y: 18, scale: 0.94 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ ...nxSpringBouncy, delay: Math.min(index * 0.03, 0.3) }}>
                    <div className="nx-msg">
                      <div className={item.role === "assistant" ? "nx-bubble-ai" : "nx-bubble-user"}>{item.role === "assistant" ? <AssistantMessage content={item.content} /> : <p dir="auto">{item.content}</p>}</div>
                      {item.role === "assistant" && item.semanticIntent && item.semanticIntent.route !== "general_assistance" && item.semanticIntent.confidence >= 0.66 && <div className="nx-intent-chip" title={t("این فقط برداشت اولیه از نوع درخواست است و مجوز اجرای عملیات محسوب نمی‌شود.", "This is an initial interpretation of the request, not authorization to execute an action.")}><Sparkles size={11} className="nx-intent-icon" /><span>{t("برداشت درخواست", "Detected request")}</span><strong>{semanticIntentDisplay(item.semanticIntent, t)}</strong>{item.semanticIntent.operation === "mixed" && <span className="nx-intent-multi">{t("چندمرحله‌ای", "Multi-step")}</span>}</div>}
                      {item.role === "assistant" && item.toolsUsed.length > 0 && <div className="nx-tools"><CheckCircle2 size={12} /><span className="nx-tools-label">{t("ابزارهای استفاده‌شده", "Tools used")}</span>{item.toolsUsed.slice(0, 3).map((tool, toolIndex) => <span className="nx-tool-chip" key={`${tool}-${toolIndex}`}>{toolDisplayLabel(tool, t)}</span>)}{item.toolsUsed.length > 3 && <span className="nx-tool-more">+{item.toolsUsed.length - 3}</span>}</div>}
                      {item.role === "assistant" && (
                        <div className="nx-msg-actions">
                          <button type="button" aria-label={t("کپی پاسخ", "Copy response")} onClick={() => void copyMessage(item.id, item.content)}>{copiedMessageId === item.id ? <Check size={14} /> : <Copy size={14} />}{copiedMessageId === item.id && <span>{t("کپی شد", "Copied")}</span>}</button>
                          {item.id === latestStoredMessage?.id && canRegenerateLastReply && <button type="button" disabled={busy} onClick={() => void regenerateLastResponse()}><RefreshCw size={14} />{t("تولید دوباره", "Regenerate")}</button>}
                        </div>
                      )}
                    </div>
                  </motion.div>
                ))}

                {pendingQuestion && viewedRun && (
                  <motion.div key={`nx-pending-user-${viewedRun.runId}`} data-run-id={viewedRun.runId} className="nx-row is-user" initial={{ opacity: 0, y: 18, scale: 0.94 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={nxSpringBouncy}>
                    <div className="nx-msg">
                      
                      <div className="nx-bubble-user"><p dir="auto">{pendingQuestion}</p></div>
                    </div>
                  </motion.div>
                )}

                {viewedRun && (streamedAnswer || viewedRun.status === "streaming") && (
                  <motion.div key={`nx-streaming-${viewedRun.runId}`} data-run-id={viewedRun.runId} className="nx-row is-assistant" initial={{ opacity: 0, y: 14, scale: 0.95 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={nxSpringBouncy}>
                    <div className="nx-msg">
                      
                      <div className="nx-bubble-ai">
                        {streamedAnswer ? <AssistantMessage content={streamedAnswer} /> : <div className="nx-thinking"><span className="nx-thinking-avatar" aria-hidden="true"><Sparkles size={13} /></span><span>{t("در حال بررسی زمینه و آماده‌سازی پاسخ…", "Thinking through your workspace context…")}</span><span className="nx-dots" aria-hidden="true"><i /><i /><i /></span></div>}
                        <span className="nx-stream-cursor" />
                      </div>
                    </div>
                  </motion.div>
                )}

                <AnimatePresence>
                  {chatFeedback && (
                    <motion.div key="nx-chat-feedback" role={chatFeedback.kind === "error" ? "alert" : "status"} className={`nx-feedback ${chatFeedback.kind === "error" ? "is-error" : "is-info"}`} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={nxSpring}>
                      <span>{chatFeedback.kind === "error" ? <AlertCircle size={16} /> : <CheckCircle2 size={16} />}</span><p>{chatFeedback.message}</p>
                      {chatFeedback.retryable && !busy && message.trim() && <button type="button" onClick={() => void submit()}>{t("تلاش دوباره", "Try again")}<ArrowRight size={13} /></button>}
                      <button type="button" aria-label={t("بستن پیام", "Dismiss message")} onClick={() => setChatFeedback(null)}><X size={14} /></button>
                    </motion.div>
                  )}
                  {actionFeedback && (
                    <motion.div key="nx-action-feedback" className={`nx-feedback ${actionFeedback.kind === "error" ? "is-error" : actionFeedback.kind === "success" ? "is-success" : "is-info"}`} role={actionFeedback.kind === "error" ? "alert" : "status"} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={nxSpring}>{actionFeedback.message}</motion.div>
                  )}
                </AnimatePresence>

                {(pendingActions.data ?? []).length > 0 && (
                  <motion.section className="nx-action-center" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={nxSpring}>
                    <div className="nx-action-center-head">
                      <span className="nx-action-center-icon"><CheckCircle2 size={17} /></span>
                      <div><strong>{t("مرکز بررسی تغییرات", "Action review")}</strong><small>{t("هیچ تغییری بدون تأیید تو اجرا نمی‌شود.", "Nothing is applied without your approval.")}</small></div>
                      <ProductBadge tone="amber">{pendingActions.data?.length}</ProductBadge>
                    </div>
                    {(pendingActions.data ?? []).map((action) => {
                      const details = actionDetailRows(action.args, action.preview, locale, timezone);
                      const isReviewing = reviewActionId === action.id;
                      return (
                        <motion.article className="nx-action-card" key={action.id} initial={{ opacity: 0, y: 16, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={nxSpringBouncy}>
                          <div className="nx-action-copy">
                            <div className="nx-action-title-row"><strong>{action.summary}</strong><ProductBadge tone={action.status === "executing" ? "blue" : "amber"}>{action.status === "executing" ? t("در حال اجرا", "Executing") : t("نیازمند تأیید", "Needs approval")}</ProductBadge></div>
                            <p>{t("پیشنهاد آماده شده؛ قبل از اجرا جزئیات را مرور کن.", "Prepared proposal. Review the details before applying it.")}</p>
                          </div>
                          <AnimatePresence initial={false}>
                            {isReviewing && (
                              <motion.div className="nx-action-details" key="details" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.28, ease: [0.4, 0, 0.2, 1] }}>
                                <div className="nx-detail-row"><span>{t("عملیات", "Operation")}</span><strong>{toolDisplayLabel(action.tool, t)}</strong></div>
                                {details.map(([key, value]) => <div className="nx-detail-row" key={key}><span>{key}</span><strong dir="auto">{value}</strong></div>)}
                                <div className="nx-detail-row"><span>{t("اعتبار پیشنهاد", "Expires")}</span><strong>{new Intl.DateTimeFormat(locale === "fa" ? "fa-IR" : "en-US", { dateStyle: "medium", timeStyle: "short", timeZone: timezone }).format(new Date(action.expiresAt))}</strong></div>
                              </motion.div>
                            )}
                          </AnimatePresence>
                          <div className="nx-action-btns">
                            <button type="button" className="nx-btn-ghost" onClick={() => setReviewActionId((current) => current === action.id ? null : action.id)}>{isReviewing ? t("بستن جزئیات", "Hide details") : t("مرور جزئیات", "Review details")}</button>
                            <button type="button" className="nx-btn-primary" disabled={action.status !== "pending" || approveAction.isPending || rejectAction.isPending} onClick={() => void resolveAction(action.id, "approve")}><Check size={14} />{approveAction.isPending && approveAction.variables === action.id ? t("در حال تأیید…", "Approving…") : t("تأیید و اجرا", "Approve & apply")}</button>
                            <button type="button" className="nx-btn-danger" disabled={action.status !== "pending" || approveAction.isPending || rejectAction.isPending} onClick={() => void resolveAction(action.id, "reject")}>{t("رد پیشنهاد", "Reject")}</button>
                          </div>
                        </motion.article>
                      );
                    })}
                  </motion.section>
                )}
                {pendingActions.isError && <div className="nx-inline-error"><AlertCircle size={16} /><span>{t("بارگذاری تغییرات پیشنهادی ناموفق بود.", "Could not load pending actions.")}</span><button type="button" className="nx-btn-ghost" onClick={() => void pendingActions.refetch()}>{t("تلاش دوباره", "Retry")}</button></div>}
                <div ref={messagesEndRef} />
              </div>
            </div>

            <AnimatePresence>
              {showScrollDown && (
                <motion.button key="nx-scroll-down" type="button" className="nx-scroll-down" aria-label={t("اسکرول به پایین", "Scroll to bottom")} onClick={() => scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" })} initial={{ opacity: 0, y: 8, scale: 0.9, x: "-50%" }} animate={{ opacity: 1, y: 0, scale: 1, x: "-50%" }} exit={{ opacity: 0, y: 8, scale: 0.9, x: "-50%" }} transition={nxSpring}><ArrowDown size={16} /></motion.button>
              )}
            </AnimatePresence>
            {!isEmptyChat && composerArea}
          </section>

          <AnimatePresence>
            {contextOpen && (
              <motion.aside key="nx-context" className="nx-context" aria-label={t("زمینه فضای کاری", "Workspace context")} initial={{ opacity: 0, x: 28 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 28 }} transition={nxSpring}>
                <div className="nx-context-head">
                  <div><strong>{t("زمینه فضای کاری", "Workspace context")}</strong><small>{t("منابعی که پاسخ‌ها از آن‌ها استفاده می‌کنند", "Sources answers can draw from")}</small></div>
                  <button type="button" className="nx-icon-btn" aria-label={t("بستن زمینه", "Close context")} onClick={() => setContextOpen(false)}><X size={15} /></button>
                </div>

                <section className="nx-context-card nx-context-hero">
                  <div className="nx-context-card-title"><span><WandSparkles size={16} /></span><h3>{t("منابع فضای کاری", "Workspace sources")}</h3></div>
                  <div className="nx-source-list">{contextSources.map((source) => <div key={source.key} className={`nx-source-chip is-${source.state}`}><i />{source.label}<small>{source.state === "ready" ? t("متصل", "Ready") : source.state === "checking" ? t("بررسی…", "Checking") : source.state === "not-connected" ? t("وصل نیست", "Not linked") : source.state === "needs-attention" ? t("اتصال مجدد", "Reconnect") : t("ناموفق", "Offline")}</small></div>)}</div>
                  <p className="nx-context-note">{calendarConnections.isSuccess ? t(`تقویم خارجی متصل: ${connectedCalendarCount} · منابع هر پاسخ بر اساس سؤال و دسترسی فضای کاری انتخاب می‌شوند.`, `External calendars connected: ${connectedCalendarCount}. Each answer uses only relevant sources available to this workspace.`) : t("وضعیت اتصال تقویم خارجی در حال بررسی است. منابع هر پاسخ بر اساس سؤال و دسترسی فضای کاری انتخاب می‌شوند.", "External calendar status is being checked. Each answer uses only relevant sources available to this workspace.")}</p>
                </section>

                <section className="nx-context-card">
                  <div className="nx-context-card-title"><span><FolderKanban size={16} /></span><h3>{t("پروژه فعال", "Active project")}</h3></div>
                  {projectContext.data ? <>
                    <div className="nx-context-project"><strong>{projectContext.data.project.name}</strong><ProductBadge tone={projectContext.data.project.status === "active" ? "green" : "neutral"}>{projectContext.data.project.status === "active" ? t("فعال", "Active") : projectContext.data.project.status}</ProductBadge></div>
                    <div className="nx-project-progress"><span>{projectContext.data.summary.completedTasks} / {projectContext.data.summary.totalTasks} {t("وظیفه تکمیل‌شده", "tasks completed")}</span><strong>{projectContext.data.summary.progressPercent}%</strong></div>
                    <ProgressTrack value={projectContext.data.summary.progressPercent} />
                  </> : projectContext.isError ? <div className="nx-context-error"><p>{t("اطلاعات پروژه دریافت نشد.", "Project details are unavailable.")}</p><button type="button" onClick={() => void projectContext.refetch()}>{t("تلاش دوباره", "Retry")}</button></div> : projectContext.isPending && activeProject ? <p className="nx-context-muted">{t("در حال دریافت اطلاعات پروژه…", "Loading project details…")}</p> : <p className="nx-context-muted">{t("پروژه فعالی برای نمایش وجود ندارد.", "No active project is available in this workspace.")}</p>}
                </section>

                <section className="nx-context-card">
                  <div className="nx-context-card-title"><span><CalendarClock size={16} /></span><h3>{t("موعدهای نزدیک", "Upcoming deadlines")}</h3><span className="nx-context-count">{deadlines.length}</span></div>
                  {projectContext.isError ? <p className="nx-context-muted">{t("موعدها در دسترس نیستند.", "Deadlines are unavailable.")}</p> : deadlines.length ? <div className="nx-deadline-list">{deadlines.map((item, index) => <div className="nx-deadline-row" key={item.id}><span className={`nx-deadline-dot dot-${index % 3}`} /><span className="nx-deadline-title">{item.title}</span><time>{formatProductDate(item.dueAt, locale, timezone)}</time></div>)}</div> : <p className="nx-context-muted">{t("موعد نزدیکی در پروژه فعال ثبت نشده است.", "No upcoming project deadlines were found.")}</p>}
                </section>

                <section className="nx-context-card">
                  <div className="nx-context-card-title"><span><Zap size={16} /></span><h3>{t("شروع سریع", "Quick starts")}</h3></div>
                  <div className="nx-quick-grid">
                    <button type="button" disabled={busy} onClick={() => { setMessage(t("یک وظیفه جدید برای من تعریف کن و قبل از ثبت جزئیاتش را پیشنهاد بده.", "Help me draft a new task and suggest its details before creating it.")); composerRef.current?.focus(); }}><span><Plus size={16} /></span><strong>{t("ایجاد وظیفه", "Create a task")}</strong><small>{t("ایده را به کار تبدیل کن", "Turn an idea into a task")}</small></button>
                    <button type="button" disabled={busy} onClick={() => { setMessage(t("برای کارهای مهمم یک بازه تمرکز مناسب پیشنهاد بده.", "Find a good focus block for my important tasks.")); composerRef.current?.focus(); }}><span><Clock3 size={16} /></span><strong>{t("زمان تمرکز", "Focus time")}</strong><small>{t("زمان مناسب برای تمرکز", "Find time for focused work")}</small></button>
                    <button type="button" disabled={busy} onClick={() => { setMessage(t("پیشرفت پروژه فعال را بررسی کن و اگر لازم است پیشنهاد اصلاح بده.", "Review the active project and suggest any needed adjustments.")); composerRef.current?.focus(); }}><span><Target size={16} /></span><strong>{t("به‌روزرسانی پروژه", "Project update")}</strong><small>{t("بررسی وضعیت و پیشرفت", "Review status and progress")}</small></button>
                    <button type="button" disabled={busy} onClick={() => { setMessage(t("یک گزارش کوتاه از وضعیت کارها و روند پیشرفتم تهیه کن.", "Give me a concise overview of my work and recent progress.")); composerRef.current?.focus(); }}><span><Users size={16} /></span><strong>{t("نمای کلی کارها", "Work overview")}</strong><small>{t("خلاصه وضعیت فضای کاری", "Get a workspace overview")}</small></button>
                  </div>
                </section>
              </motion.aside>
            )}
          </AnimatePresence>
        </motion.div>
      <Dialog open={Boolean(renameConversationId)} onClose={() => { setRenameConversationId(null); setDialogError(null); }} title={t("تغییر نام گفتگو", "Rename conversation")} description={t("یک عنوان کوتاه و قابل تشخیص انتخاب کن.", "Choose a short, recognizable title.")} size="sm" footer={<><button type="button" className="product-btn" onClick={() => { setRenameConversationId(null); setDialogError(null); }}>{t("انصراف", "Cancel")}</button><button type="submit" form="assistant-rename-form" className="product-btn primary" disabled={!renameTitle.trim() || renameConversation.isPending}>{renameConversation.isPending ? t("در حال ذخیره…", "Saving…") : t("ذخیره عنوان", "Save title")}</button></>}>
        <form id="assistant-rename-form" onSubmit={(event) => void saveConversationName(event)} className="assistant-rename-form"><label htmlFor="assistant-rename-title">{t("عنوان گفتگو", "Conversation title")}</label><input id="assistant-rename-title" value={renameTitle} maxLength={120} onChange={(event) => setRenameTitle(event.target.value)} autoFocus /><small>{renameTarget?.messageCount ?? 0} {t("پیام در این گفتگو", "messages in this conversation")}</small>{dialogError && <p className="assistant-dialog-error-v14" role="alert">{dialogError}</p>}</form>
      </Dialog>
      <ConfirmDialog open={Boolean(deleteConversationId)} onClose={() => { setDeleteConversationId(null); setDialogError(null); }} onConfirm={() => void confirmDeleteConversation()} title={t("حذف گفتگو؟", "Delete conversation?")} message={dialogError ? `${t(`گفتگوی «${deleteTarget?.title ?? ""}» و پیام‌های آن برای همیشه حذف می‌شوند.`, `“${deleteTarget?.title ?? ""}” and its messages will be permanently deleted.`)}\n${t("خطا:", "Error:")} ${dialogError}` : t(`گفتگوی «${deleteTarget?.title ?? ""}» و پیام‌های آن برای همیشه حذف می‌شوند.`, `“${deleteTarget?.title ?? ""}” and its messages will be permanently deleted.`)} confirmLabel={t("حذف گفتگو", "Delete conversation")} pending={deleteConversation.isPending} />
      </div>
    </MotionConfig>
  );
}
