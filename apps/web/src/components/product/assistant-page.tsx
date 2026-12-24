"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Mic, MicOff } from "lucide-react";
import { useSpeechRecognition } from "@/features/assistant/use-speech-recognition";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import {
  AlertCircle,
  ArrowRight,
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
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Send,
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
  useConversationMessages,
  useConversations,
  useCreateConversation,
  useDeleteConversation,
  usePendingActions,
  useRejectAction,
  useRenameConversation,
} from "@/features/ai/queries";
import {
  clearChatRun,
  conversationRunKey,
  getPendingOriginState,
  getChatRunState,
  resetChatRuns,
  startChatRun,
  stopChatRun,
  subscribeChatRun,
  type ChatRunState,
} from "@/features/assistant/chat-run-manager";
import { api } from "@/lib/api/client";
import type { PendingAction, Project, StoredChatMessage, ChatReply } from "@/lib/api/types";
import { useLanguage } from "@/components/i18n/language-provider";
import { useAuth } from "@/lib/auth/auth-context";
import { useWorkspace } from "@/components/workspace/workspace-provider";
import { todayIn, startOfLocalDay, addDays, localDate } from "@/lib/tz";
import { AssistantMessage } from "@/components/planner/assistant-message";
import { Dialog, ConfirmDialog } from "@/components/ui/dialog";
import { Avatar, formatProductDate, ProductBadge, ProgressTrack } from "./shared";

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

/**
 * The send that owns the shared pending address. Module scope on purpose: the pending
 * address must keep its owner across an unmount/remount, while an explicit New Chat
 * clears it so the next context never adopts the previous answer. The value is a full
 * run key, so it is already scoped by user and workspace.
 */
let pendingSendOwnerKey: string | null = null;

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
  const pendingActions = usePendingActions();
  const approveAction = useApproveAction();
  const rejectAction = useRejectAction();

  const [reviewActionId, setReviewActionId] = useState<string | null>(null);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [startFresh, setStartFresh] = useState(false);
  const [message, setMessage] = useState("");
  const [pendingQuestion, setPendingQuestion] = useState("");
  const [chatFeedback, setChatFeedback] = useState<{ kind: "info" | "error"; message: string; retryable?: boolean } | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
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
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const historyWrapRef = useRef<HTMLDivElement>(null);
  const previousWorkspaceIdRef = useRef<string | null>(null);
  const messages = useConversationMessages(conversationId);

  // The run lives outside React: navigation must not cancel it and a remount must
  // show the text that has already streamed in.
  const identity = `${user?.id ?? "anon"}:${activeWorkspace?.id ?? "none"}`;
  const runKey = conversationRunKey(identity, startFresh ? null : conversationId);
  const [runState, setRunState] = useState<ChatRunState>(() => getChatRunState(runKey));
  const streamedAnswer = runState.answer;
  const chatFeedbackShown = chatFeedback ?? runState.feedback;
  useEffect(() => subscribeChatRun(runKey, setRunState), [runKey]);
  useEffect(() => {
    // Read the run that belongs to the *current* key instead of a snapshot captured
    // for the previous one: switching to B must never be undone by A's late state.
    const current = getChatRunState(runKey);
    const pendingKey = conversationRunKey(identity, null);
    const inPendingContext = runKey === pendingKey && (startFresh || conversationId === null);
    // The pending address is released as soon as the run receives its real id, so the
    // id is adopted through the explicit adoption read (never through that address).
    const adopted = inPendingContext && pendingSendOwnerKey === runKey
      ? getPendingOriginState(pendingKey)
      : null;
    if (adopted?.conversationId && adopted.conversationId !== conversationId) {
      setConversationId(adopted.conversationId);
      setStartFresh(false);
    }
    if (current.phase === "settled" || current.phase === "stopped" || current.phase === "failed") {
      setPendingQuestion("");
      if (current.phase === "failed" && current.feedback) {
        setMessage(current.prompt);
      }
    }
    // A finished run keeps its answer until the server copy can replace it, otherwise
    // coming back to a conversation that finished in the background would show nothing.
    const persisted = (messages.data ?? []).some(
      (item) => item.role === "assistant" && item.content === current.answer,
    );
    if (current.phase === "settled" && persisted) clearChatRun(runKey);
  }, [runState, conversationId, runKey, messages.data, startFresh, identity]);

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
      const previousScope = `${user?.id ?? "anon"}:${previousWorkspaceIdRef.current}`;
      resetChatRuns((key) => key.startsWith(`${previousScope}:`));
      setRunState(getChatRunState(conversationRunKey(identity, null)));
      setConversationId(null);
      setStartFresh(false);
      setPendingQuestion("");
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

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: runState.active ? "smooth" : "auto", block: "end" });
  }, [messages.data, streamedAnswer, pendingQuestion, runState.active, chatFeedback]);

  useEffect(() => {
    const composer = composerRef.current;
    if (!composer) return;
    composer.style.height = "auto";
    composer.style.height = `${Math.min(composer.scrollHeight, 140)}px`;
  }, [message]);

  useEffect(() => {
    if (!historyOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!historyWrapRef.current?.contains(event.target as Node)) {
        setHistoryOpen(false);
        setConversationMenuId(null);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setHistoryOpen(false);
        setConversationMenuId(null);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [historyOpen]);

  // Leaving the page only unsubscribes: the run keeps its own lifetime.
  useEffect(() => () => { /* unsubscribe is handled by the subscription effect */ }, []);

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

  // Browser-native dictation: the transcript is appended to the draft and never sent
  // automatically, so the existing send/approval path stays untouched.
  const messageRef = useRef(message);
  messageRef.current = message;
  const creatingRef = useRef(false);
  const runStateRef = useRef(runState);
  runStateRef.current = runState;
  const [embeddedPreview] = useState(() => typeof window !== "undefined" && window.self !== window.top);
  const [autoSendDictation, setAutoSendDictation] = useState(false);
  const autoSendRef = useRef(false);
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
      // Optional: send the dictated turn as soon as the browser finishes transcribing.
      // It respects every existing guard, so a stopped or in-flight run is never disturbed.
      if (autoSendRef.current && !runStateRef.current.active && !creatingRef.current) void submit(undefined, next);
    },
  });

  async function submit(event?: FormEvent, override?: string) {
    event?.preventDefault();
    const value = (override ?? message).trim();
    if (!value || runState.active || createConversation.isPending) return;

    setMessage("");
    setChatFeedback(null);
    setPendingQuestion(value);
    if (!conversationId) pendingSendOwnerKey = runKey;
    startChatRun({
      key: runKey,
      prompt: value,
      conversationId: conversationId ?? null,
      createConversation: () => api.post<{ id: string }>("/ai/conversations", { title: value.slice(0, 70) }),
      send: async ({ conversationId: activeId, signal, onDelta }) => {
        await api.stream<ChatReply>("/ai/chat/stream", { conversationId: activeId, message: value }, onDelta, signal);
      },
      onSettled: () => {
        void queryClient.invalidateQueries({ queryKey: ["ai", "conversations"] });
        void queryClient.invalidateQueries({ queryKey: ["ai", "actions"] });
        if (conversationId) void queryClient.invalidateQueries({ queryKey: ["ai", "conversation-messages", conversationId] });
      },
    });
  }

  function stopResponse() {
    stopChatRun(runKey);
  }

  async function regenerateLastResponse() {
    if (!conversationId || !canRegenerateLastReply || !latestStoredMessage || !previousStoredMessage || busy) return;
    const prompt = previousStoredMessage.content;
    setRegeneratingMessageId(latestStoredMessage.id);
    setChatFeedback(null);
    startChatRun({
      key: runKey,
      prompt,
      conversationId,
      send: async ({ conversationId: activeId, signal, onDelta }) => {
        await api.stream<ChatReply>("/ai/chat/stream", { conversationId: activeId, regenerate: true, message: prompt }, onDelta, signal);
      },
      onSettled: () => {
        setRegeneratingMessageId(null);
        void queryClient.invalidateQueries({ queryKey: ["ai", "conversations"] });
        void queryClient.invalidateQueries({ queryKey: ["ai", "conversation-messages", conversationId] });
      },
    });
  }

  function newChat() {
    if (createConversation.isPending) return;
    pendingSendOwnerKey = null;
    setConversationId(null);
    setStartFresh(true);
    setMessage("");
    setPendingQuestion("");
    setChatFeedback(null);
    setActionFeedback(null);
    setReviewActionId(null);
    setCopiedMessageId(null);
    setHistoryOpen(false);
    setConversationMenuId(null);
    composerRef.current?.focus();
  }

  function chooseConversation(id: string) {
    if (createConversation.isPending) return;
    pendingSendOwnerKey = null;
    setConversationId(id);
    setStartFresh(false);
    setPendingQuestion("");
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
      if (conversationId === id) {
        setConversationId(null);
        setStartFresh(true);
        setPendingQuestion("");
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

  // A running response must never lock navigation; only an in-flight conversation
  // creation disables the navigation controls, and each action has its own state.
  // The page creates a conversation through api.post (not through the mutation hook), so
  // the hook's isPending is not a truthful "a creation is in flight" signal. The run itself
  // knows: it sits in `preparing` until the server returns the real id.
  const creatingConversation = createConversation.isPending || runState.phase === "preparing";
  creatingRef.current = creatingConversation;
  const busy = runState.active || creatingConversation;
  const canNavigate = !creatingConversation;

  return (
    <div className="product-page assistant-page assistant-page-v14 assistant-page-v15">
      <div className={`assistant-product-grid assistant-product-grid-v13 assistant-product-grid-v14 assistant-product-grid-v15 ${contextOpen ? "has-context" : ""}`}>
        <aside id="assistant-conversation-sidebar" className="assistant-conversation-sidebar assistant-conversation-sidebar-v15" aria-label={t("گفتگوهای قبلی", "Conversation history")}>
          <div className="assistant-conversation-sidebar-top">
            <label className="assistant-history-search"><Search size={14} /><input value={historyQuery} onChange={(event) => setHistoryQuery(event.target.value)} placeholder={t("جست‌وجوی گفتگوها…", "Search conversations...")} aria-label={t("جست‌وجوی گفتگوها", "Search conversations")} /></label>
            <button type="button" className="assistant-sidebar-new-chat" disabled={!canNavigate} onClick={newChat}><Plus size={16} />{t("گفتگوی جدید", "New Chat")}</button>
          </div>
          <div className="assistant-conversation-sidebar-list">
            {conversations.isPending ? <p className="assistant-history-empty"><LoaderCircle size={15} className="assistant-spin" />{t("در حال بارگذاری…", "Loading conversations…")}</p> : conversations.isError ? <div className="assistant-history-empty"><p>{t("تاریخچه بارگذاری نشد.", "Could not load history.")}</p><button type="button" onClick={() => void conversations.refetch()}>{t("تلاش دوباره", "Try again")}</button></div> : conversationGroups.length ? conversationGroups.map((group) => (
              <section className="assistant-conversation-group" key={group.key}>
                <h3>{group.label}</h3>
                {group.items.map((conversation) => (
                  <div key={conversation.id} className={`assistant-conversation-row ${conversation.id === conversationId ? "is-selected" : ""}`}>
                    <button type="button" className="assistant-conversation-row-select" disabled={!canNavigate} onClick={() => chooseConversation(conversation.id)}>
                      <span className="assistant-conversation-row-icon"><Sparkles size={15} /></span>
                      <span className="assistant-conversation-row-copy"><strong>{conversation.title}</strong><small>{conversation.preview || t("گفتگوی جدید", "New conversation")}</small></span>
                      <time>{formatMessageTime(conversation.lastMessageAt, locale, timezone)}</time>
                    </button>
                    <button type="button" className="assistant-conversation-row-menu-button" aria-label={t("گزینه‌های گفتگو", "Conversation options")} aria-expanded={conversationMenuId === conversation.id} onClick={() => setConversationMenuId((current) => current === conversation.id ? null : conversation.id)}><MoreHorizontal size={15} /></button>
                    {conversationMenuId === conversation.id && <div className="assistant-history-row-menu" role="menu">
                      <button type="button" role="menuitem" onClick={() => openRename(conversation.id, conversation.title)}><Pencil size={13} />{t("تغییر نام", "Rename")}</button>
                      <button type="button" role="menuitem" onClick={() => { setDialogError(null); setDeleteConversationId(conversation.id); setConversationMenuId(null); }}><Trash2 size={13} />{t("حذف گفتگو", "Delete conversation")}</button>
                    </div>}
                  </div>
                ))}
              </section>
            )) : <p className="assistant-history-empty">{historyQuery ? t("گفتگویی با این عبارت پیدا نشد.", "No conversations match that search.") : t("هنوز گفتگویی ثبت نشده است.", "No conversations yet.")}</p>}
          </div>
          <footer className="assistant-conversation-sidebar-footer"><Sparkles size={14} /><span>{t("دستیار هوشمند فضای کاری تو", "Your workspace copilot")}</span></footer>
        </aside>
        <section className="assistant-product-chat assistant-product-chat-v13 assistant-product-chat-v14">
          <div className="assistant-product-heading assistant-product-heading-v13 assistant-product-heading-v14">
            <div className="assistant-conversation-identity"><span className="assistant-conversation-mark"><Sparkles size={19} /></span><div><h1>NEXORA AI Assistant</h1><p>{t("دستیار شخصی تو برای برنامه‌ریزی و پیش‌بردن کارها.", "Your personal productivity partner.")}</p></div></div>
            <div className="assistant-chat-toolbar">
              <Link href="/agent" className="assistant-chat-icon-tool" aria-label={t("اجرای مأموریت", "Run a mission")} title={t("اجرای مأموریت", "Run a mission")}><WandSparkles size={16} /></Link>
              <div className="assistant-history-wrap" ref={historyWrapRef}>
                <button type="button" className={`assistant-chat-icon-tool assistant-history-button ${historyOpen ? "is-open" : ""}`} aria-label={t("تاریخچه", "History")} title={t("تاریخچه", "History")} aria-expanded={historyOpen} aria-controls="assistant-conversation-sidebar" disabled={!canNavigate} onClick={() => { setHistoryOpen((open) => !open); setConversationMenuId(null); document.getElementById("assistant-conversation-sidebar")?.scrollIntoView?.({ behavior: "smooth", block: "nearest" }); }}><History size={16} /></button>
              </div>
              <button type="button" className={`assistant-chat-icon-tool assistant-context-toggle ${contextOpen ? "is-active" : ""}`} aria-label={t("نمایش زمینه فضای کاری", "Toggle workspace context")} title={t("زمینه فضای کاری", "Workspace context")} aria-expanded={contextOpen} onClick={() => setContextOpen((open) => !open)}><FolderKanban size={16} /></button>
              <div className={`assistant-chat-status assistant-chat-status-v14 ${busy ? "is-busy" : ""}`}><span />{busy ? t("در حال پاسخ‌گویی", "Working") : t("آماده پاسخ‌گویی", "Ready")}</div>
            </div>
          </div>

          <div className="assistant-product-messages assistant-product-messages-v13 assistant-product-messages-v14" role="log" aria-live="polite" aria-relevant="additions text">
            {messages.isPending && conversationId && <div className="assistant-chat-loading"><span className="assistant-loading-dots"><i /><i /><i /></span>{t("در حال دریافت گفتگو…", "Loading conversation…")}</div>}
            {messages.isError && conversationId && <div className="assistant-inline-state assistant-inline-state-error"><AlertCircle size={17} /><div><strong>{t("گفتگو بارگذاری نشد", "Conversation could not be loaded")}</strong><p>{messages.error.message}</p></div><button type="button" className="product-btn" onClick={() => void messages.refetch()}>{t("تلاش دوباره", "Retry")}</button></div>}

            {!conversationId && !pendingQuestion && <div className="assistant-welcome-v13 assistant-welcome-v14">
              <span className="assistant-welcome-orb"><Sparkles size={25} /></span>
              <p className="assistant-welcome-eyebrow">NEXORA INTELLIGENCE</p>
              <h3>{t("از کجا شروع کنیم؟", "What would you like to work on?")}</h3>
              <p className="assistant-welcome-copy">{t("درباره وظایف، پروژه‌ها یا برنامه‌ات بپرس. NEXORA فقط از اطلاعاتی استفاده می‌کند که در فضای کاری به آن دسترسی دارد.", "Ask about your tasks, projects or schedule. NEXORA uses only the workspace information it can access.")}</p>
              <div className="assistant-welcome-prompts assistant-welcome-prompts-v14">{promptSuggestions.map((suggestion) => <button key={suggestion.label} type="button" disabled={!canNavigate} onClick={() => { setMessage(suggestion.prompt); composerRef.current?.focus(); }}><span>{suggestion.icon}</span><strong>{suggestion.label}</strong><ArrowRight size={14} /></button>)}</div>
            </div>}

            {(messages.data ?? []).filter((item) => item.id !== regeneratingMessageId).map((item) => <div key={item.id} className={`assistant-message-row assistant-message-row-v13 assistant-message-row-v14 ${item.role === "user" ? "is-user" : "is-assistant"}`}>
              {item.role === "assistant" && <Avatar name="NEXORA" className="assistant-bot-avatar" />}
              <div className="assistant-message-stack assistant-message-stack-v14">
                <div className="assistant-message-meta assistant-message-meta-v14"><strong>{item.role === "assistant" ? "NEXORA" : user?.name ?? t("شما", "You")}</strong><time>{formatMessageTime(item.createdAt, locale, timezone)}</time>{item.role === "assistant" && <button type="button" className="assistant-message-copy" aria-label={t("کپی پاسخ", "Copy response")} onClick={() => void copyMessage(item.id, item.content)}>{copiedMessageId === item.id ? <Check size={13} /> : <Copy size={13} />}{copiedMessageId === item.id && <span>{t("کپی شد", "Copied")}</span>}</button>}</div>
                <div className="assistant-message-bubble assistant-message-bubble-v13 assistant-message-bubble-v14">{item.role === "assistant" ? <AssistantMessage content={item.content} /> : <p dir="auto">{item.content}</p>}</div>
                {item.role === "assistant" && item.semanticIntent && item.semanticIntent.route !== "general_assistance" && item.semanticIntent.confidence >= 0.66 && <div className="mt-2 inline-flex max-w-full flex-wrap items-center gap-2 rounded-lg border border-line bg-surface-soft px-2.5 py-1.5 text-[10px] text-muted" title={t("این فقط برداشت اولیه از نوع درخواست است و مجوز اجرای عملیات محسوب نمی‌شود.", "This is an initial interpretation of the request, not authorization to execute an action.")}><Sparkles size={11} className="shrink-0 text-brand-600" /><span>{t("برداشت درخواست", "Detected request")}</span><strong className="font-semibold text-ink">{semanticIntentDisplay(item.semanticIntent, t)}</strong>{item.semanticIntent.operation === "mixed" && <span className="rounded bg-brand-50 px-1.5 py-0.5 text-brand-700">{t("چندمرحله‌ای", "Multi-step")}</span>}</div>}
                {item.role === "assistant" && item.toolsUsed.length > 0 && <div className="assistant-message-tools assistant-message-tools-v14"><CheckCircle2 size={12} /><span className="assistant-message-tools-label">{t("ابزارهای استفاده‌شده", "Tools used")}</span>{item.toolsUsed.slice(0, 3).map((tool, index) => <span className="assistant-tool-chip-v14" key={`${tool}-${index}`}>{toolDisplayLabel(tool, t)}</span>)}{item.toolsUsed.length > 3 && <span className="assistant-tool-more-v14">+{item.toolsUsed.length - 3}</span>}</div>}
                {item.role === "assistant" && item.id === latestStoredMessage?.id && canRegenerateLastReply && <div className="assistant-message-actions-v14"><button type="button" disabled={busy} onClick={() => void regenerateLastResponse()}><RefreshCw size={12} />{t("تولید دوباره", "Regenerate")}</button></div>}
              </div>
              {item.role === "user" && <Avatar name={user?.name} email={user?.email} className="assistant-user-avatar" />}
            </div>)}

            {pendingQuestion && <div className="assistant-message-row assistant-message-row-v13 assistant-message-row-v14 is-user"><div className="assistant-message-stack assistant-message-stack-v14"><div className="assistant-message-meta assistant-message-meta-v14"><strong>{user?.name ?? t("شما", "You")}</strong><time>{t("اکنون", "Just now")}</time></div><div className="assistant-message-bubble assistant-message-bubble-v13 assistant-message-bubble-v14"><p dir="auto">{pendingQuestion}</p></div></div><Avatar name={user?.name} email={user?.email} className="assistant-user-avatar" /></div>}

            {(streamedAnswer || runState.active) && <div className="assistant-message-row assistant-message-row-v13 assistant-message-row-v14 is-assistant"><Avatar name="NEXORA" className="assistant-bot-avatar" /><div className="assistant-message-stack assistant-message-stack-v14"><div className="assistant-message-meta assistant-message-meta-v14"><strong>NEXORA</strong><time>{t("اکنون", "Just now")}</time></div><div className="assistant-message-bubble assistant-message-bubble-v13 assistant-message-bubble-v14">{streamedAnswer ? <AssistantMessage content={streamedAnswer} /> : <div className="assistant-thinking-v13"><span className="assistant-loading-dots"><i /><i /><i /></span>{t("در حال بررسی زمینه و آماده‌سازی پاسخ…", "Thinking through your workspace context…")}</div>}<span className="assistant-stream-cursor" /></div></div></div>}

            {chatFeedbackShown && <div role={chatFeedbackShown.kind === "error" ? "alert" : "status"} className={`assistant-chat-feedback assistant-chat-feedback-${chatFeedbackShown.kind}`}><span>{chatFeedbackShown.kind === "error" ? <AlertCircle size={16} /> : <CheckCircle2 size={16} />}</span><p>{chatFeedbackShown.message}</p>{chatFeedbackShown.retryable && !busy && message.trim() && <button type="button" onClick={() => void submit()}>{t("تلاش دوباره", "Try again")}<ArrowRight size={13} /></button>}<button type="button" aria-label={t("بستن پیام", "Dismiss message")} onClick={() => setChatFeedback(null)}><X size={14} /></button></div>}

            {actionFeedback && <div className={`assistant-action-feedback assistant-action-feedback-${actionFeedback.kind}`} role={actionFeedback.kind === "error" ? "alert" : "status"}>{actionFeedback.message}</div>}
            {(pendingActions.data ?? []).length > 0 && <section className="assistant-action-center assistant-action-center-v14">
              <div className="assistant-action-center-heading"><span><CheckCircle2 size={17} /></span><div><strong>{t("مرکز بررسی تغییرات", "Action review")}</strong><small>{t("هیچ تغییری بدون تأیید تو اجرا نمی‌شود.", "Nothing is applied without your approval.")}</small></div><ProductBadge tone="amber">{pendingActions.data?.length}</ProductBadge></div>
              {(pendingActions.data ?? []).map((action) => {
                const details = actionDetailRows(action.args, action.preview, locale, timezone);
                const isReviewing = reviewActionId === action.id;
                return <article className="assistant-proposed-card assistant-proposed-card-v13 assistant-proposed-card-v14" key={action.id}>
                  <div className="assistant-proposed-copy"><div><strong>{action.summary}</strong><ProductBadge tone={action.status === "executing" ? "blue" : "amber"}>{action.status === "executing" ? t("در حال اجرا", "Executing") : t("نیازمند تأیید", "Needs approval")}</ProductBadge></div><p>{t("پیشنهاد آماده شده؛ قبل از اجرا جزئیات را مرور کن.", "Prepared proposal. Review the details before applying it.")}</p></div>
                  {isReviewing && <div className="assistant-action-details-v14"><div className="assistant-action-detail-row"><span>{t("عملیات", "Operation")}</span><strong>{toolDisplayLabel(action.tool, t)}</strong></div>{details.map(([key, value]) => <div className="assistant-action-detail-row" key={key}><span>{key}</span><strong dir="auto">{value}</strong></div>)}<div className="assistant-action-detail-row"><span>{t("اعتبار پیشنهاد", "Expires")}</span><strong>{new Intl.DateTimeFormat(locale === "fa" ? "fa-IR" : "en-US", { dateStyle: "medium", timeStyle: "short", timeZone: timezone }).format(new Date(action.expiresAt))}</strong></div></div>}
                  <div className="assistant-proposed-actions assistant-proposed-actions-v14"><button type="button" className="product-btn" onClick={() => setReviewActionId((current) => current === action.id ? null : action.id)}>{isReviewing ? t("بستن جزئیات", "Hide details") : t("مرور جزئیات", "Review details")}</button><button type="button" className="product-btn primary" disabled={action.status !== "pending" || approveAction.isPending || rejectAction.isPending} onClick={() => void resolveAction(action.id, "approve")}><Check size={14} />{approveAction.isPending && approveAction.variables === action.id ? t("در حال تأیید…", "Approving…") : t("تأیید و اجرا", "Approve & apply")}</button><button type="button" className="assistant-reject-action" disabled={action.status !== "pending" || approveAction.isPending || rejectAction.isPending} onClick={() => void resolveAction(action.id, "reject")}>{t("رد پیشنهاد", "Reject")}</button></div>
                </article>;
              })}
            </section>}
            {pendingActions.isError && <div className="assistant-inline-state assistant-inline-state-error"><AlertCircle size={16} /><span>{t("بارگذاری تغییرات پیشنهادی ناموفق بود.", "Could not load pending actions.")}</span><button type="button" onClick={() => void pendingActions.refetch()}>{t("تلاش دوباره", "Retry")}</button></div>}
            <div ref={messagesEndRef} />
          </div>

          <div className="assistant-composer-area assistant-composer-area-v14">
            <div className="assistant-prompt-chips assistant-prompt-chips-v14">{promptSuggestions.map((suggestion) => <button key={suggestion.label} type="button" disabled={!canNavigate} onClick={() => { setMessage(suggestion.prompt); composerRef.current?.focus(); }}><span>{suggestion.icon}</span>{suggestion.label}</button>)}</div>
            <form className="assistant-product-composer assistant-product-composer-v13 assistant-product-composer-v14" onSubmit={(event) => void submit(event)}>
              {dictation.supported && dictation.listening && (
                <span className="assistant-dictation-level" aria-hidden="true">
                  {[0.45, 1, 0.7].map((factor, index) => (
                    <span
                      key={index}
                      style={{ transform: `scaleY(${Math.max(0.15, dictation.level * factor)})` }}
                    />
                  ))}
                </span>
              )}
              {dictation.supported && (
                <button
                  type="button"
                  className="assistant-dictation-auto"
                  onClick={() => setDictationLang((current) => (current === "fa-IR" ? "en-US" : "fa-IR"))}
                  disabled={creatingConversation || dictation.listening}
                  aria-label={t("زبان دیکته", "Dictation language")}
                  title={t("زبان دیکته", "Dictation language")}
                >
                  {dictationLang === "fa-IR" ? "فارسی" : "EN"}
                </button>
              )}
              {dictation.supported && (
                <button
                  type="button"
                  className="assistant-dictation-auto"
                  onClick={() => setAutoSendDictation((current) => !current)}
                  disabled={creatingConversation}
                  aria-pressed={autoSendDictation}
                  aria-label={t("ارسال خودکار پس از دیکته", "Auto-send after dictation")}
                  title={t("ارسال خودکار پس از دیکته", "Auto-send after dictation")}
                >
                  {autoSendDictation ? t("خودکار", "Auto") : t("دستی", "Manual")}
                </button>
              )}
              {dictation.supported && (
                <button
                  type="button"
                  className={`assistant-dictation-button${dictation.listening ? " is-listening" : ""}`}
                  onClick={dictation.toggle}
                  disabled={creatingConversation}
                  aria-label={dictation.listening ? t("پایان دیکته", "Stop dictation") : t("دیکته صوتی", "Voice dictation")}
                  aria-pressed={dictation.listening}
                  title={dictation.listening ? t("پایان دیکته", "Stop dictation") : t("دیکته صوتی", "Voice dictation")}
                >
                  {dictation.listening ? <MicOff size={16} /> : <Mic size={16} />}
                </button>
              )}
              <textarea ref={composerRef} rows={1} value={message} onChange={(event) => { setMessage(event.target.value); if (chatFeedback) setChatFeedback(null); }} onKeyDown={handleComposerKeyDown} placeholder={t("پیامت را بنویس… مثلاً برنامه این هفته‌ام را تنظیم کن", "Message NEXORA… e.g. help me plan this week")} aria-label={t("پیام به دستیار", "Message the assistant")} disabled={creatingConversation} />
              {runState.active ? <button type="button" className="assistant-stop-button" onClick={stopResponse} aria-label={t("توقف پاسخ", "Stop response")} title={t("توقف پاسخ", "Stop response")}><Square size={14} fill="currentColor" /></button> : <button type="submit" disabled={!message.trim() || createConversation.isPending} aria-label={t("ارسال پیام", "Send message")} title={t("ارسال پیام", "Send message")}>{createConversation.isPending ? <LoaderCircle size={17} className="assistant-spin" /> : <Send size={17} />}</button>}
            </form>
            {(dictation.listening || dictation.interim || dictation.error) && (
              <div className="assistant-dictation-status" role="status" aria-live="polite">
                {dictation.error ? (
                  <span className="assistant-dictation-error" role="alert">
                    {dictationErrorMessage(dictation.error, t)}
                    {embeddedPreview ? t(" — این صفحه داخل قاب پیش‌نمایش است؛ میکروفن در تب جدید بهتر کار می‌کند.", " — this page is inside a preview frame; the microphone works better in a new tab.") : ""}
                  </span>
                ) : (
                  <>
                    <span className="assistant-dictation-dot" aria-hidden="true" />
                    <span>{dictation.interim || t("در حال شنیدن… صحبت کن", "Listening… speak now")}</span>
                  </>
                )}
              </div>
            )}
            <div className="assistant-composer-caption assistant-composer-caption-v14"><span>{t("Enter برای ارسال · Shift + Enter برای خط جدید", "Enter to send · Shift + Enter for a new line")}</span><span><Sparkles size={13} />{t("تغییرات فقط با تأیید تو اجرا می‌شوند", "Actions require your approval")}</span></div>
          </div>
        </section>

        {contextOpen && <aside className="assistant-context-panel assistant-context-panel-v13 assistant-context-panel-v14">
          <section className="assistant-context-hero assistant-context-hero-v14">
            <div className="assistant-context-hero-heading"><span><WandSparkles size={18} /></span><div><strong>{t("منابع فضای کاری", "Workspace sources")}</strong><small>{t("وضعیت دسترسی فرانت‌اند به داده‌ها", "Live connection status from this workspace")}</small></div></div>
            <div className="assistant-context-sources assistant-context-sources-v14">{contextSources.map((source) => <span key={source.key} className={`assistant-source-chip is-${source.state}`}><i />{source.label}<small>{source.state === "ready" ? t("متصل", "Ready") : source.state === "checking" ? t("بررسی…", "Checking") : source.state === "not-connected" ? t("وصل نیست", "Not linked") : source.state === "needs-attention" ? t("اتصال مجدد", "Reconnect") : t("ناموفق", "Offline")}</small></span>)}</div>
            <p className="assistant-context-footnote">{calendarConnections.isSuccess ? t(`تقویم خارجی متصل: ${connectedCalendarCount} · منابع هر پاسخ بر اساس سؤال و دسترسی فضای کاری انتخاب می‌شوند.`, `External calendars connected: ${connectedCalendarCount}. Each answer uses only relevant sources available to this workspace.`) : t("وضعیت اتصال تقویم خارجی در حال بررسی است. منابع هر پاسخ بر اساس سؤال و دسترسی فضای کاری انتخاب می‌شوند.", "External calendar status is being checked. Each answer uses only relevant sources available to this workspace.")}</p>
          </section>

          <section className="assistant-context-card assistant-context-card-v14">
            <div className="assistant-context-card-heading"><span><FolderKanban size={16} /></span><h3>{t("پروژه فعال", "Active project")}</h3></div>
            {projectContext.data ? <>
              <div className="assistant-context-project"><strong>{projectContext.data.project.name}</strong><ProductBadge tone={projectContext.data.project.status === "active" ? "green" : "neutral"}>{projectContext.data.project.status === "active" ? t("فعال", "Active") : projectContext.data.project.status}</ProductBadge></div>
              <div className="assistant-project-progress-copy"><span>{projectContext.data.summary.completedTasks} / {projectContext.data.summary.totalTasks} {t("وظیفه تکمیل‌شده", "tasks completed")}</span><strong>{projectContext.data.summary.progressPercent}%</strong></div>
              <ProgressTrack value={projectContext.data.summary.progressPercent} />
            </> : projectContext.isError ? <div className="assistant-context-error"><p>{t("اطلاعات پروژه دریافت نشد.", "Project details are unavailable.")}</p><button type="button" onClick={() => void projectContext.refetch()}>{t("تلاش دوباره", "Retry")}</button></div> : projectContext.isPending && activeProject ? <p className="assistant-context-muted">{t("در حال دریافت اطلاعات پروژه…", "Loading project details…")}</p> : <p className="assistant-context-muted">{t("پروژه فعالی برای نمایش وجود ندارد.", "No active project is available in this workspace.")}</p>}
          </section>

          <section className="assistant-context-card assistant-context-card-v14">
            <div className="assistant-context-card-heading"><span><CalendarClock size={16} /></span><h3>{t("موعدهای نزدیک", "Upcoming deadlines")}</h3><span className="assistant-context-card-count">{deadlines.length}</span></div>
            {projectContext.isError ? <p className="assistant-context-muted">{t("موعدها در دسترس نیستند.", "Deadlines are unavailable.")}</p> : deadlines.length ? <div className="assistant-deadline-list">{deadlines.map((item, index) => <div className="assistant-deadline-row assistant-deadline-row-v13" key={item.id}><span className={`assistant-deadline-dot dot-${index % 3}`} /><span className="assistant-deadline-title">{item.title}</span><time>{formatProductDate(item.dueAt, locale, timezone)}</time></div>)}</div> : <p className="assistant-context-muted">{t("موعد نزدیکی در پروژه فعال ثبت نشده است.", "No upcoming project deadlines were found.")}</p>}
          </section>

          <section className="assistant-context-card assistant-quick-actions-v13 assistant-context-card-v14">
            <div className="assistant-context-card-heading"><span><Zap size={16} /></span><h3>{t("شروع سریع", "Quick starts")}</h3></div>
            <div className="assistant-quick-action-grid assistant-quick-action-grid-v14">
              <button type="button" disabled={!canNavigate} onClick={() => { setMessage(t("یک وظیفه جدید برای من تعریف کن و قبل از ثبت جزئیاتش را پیشنهاد بده.", "Help me draft a new task and suggest its details before creating it.")); composerRef.current?.focus(); }}><span><Plus size={16} /></span><strong>{t("ایجاد وظیفه", "Create a task")}</strong><small>{t("ایده را به کار تبدیل کن", "Turn an idea into a task")}</small></button>
              <button type="button" disabled={!canNavigate} onClick={() => { setMessage(t("برای کارهای مهمم یک بازه تمرکز مناسب پیشنهاد بده.", "Find a good focus block for my important tasks.")); composerRef.current?.focus(); }}><span><Clock3 size={16} /></span><strong>{t("زمان تمرکز", "Focus time")}</strong><small>{t("زمان مناسب برای تمرکز", "Find time for focused work")}</small></button>
              <button type="button" disabled={!canNavigate} onClick={() => { setMessage(t("پیشرفت پروژه فعال را بررسی کن و اگر لازم است پیشنهاد اصلاح بده.", "Review the active project and suggest any needed adjustments.")); composerRef.current?.focus(); }}><span><Target size={16} /></span><strong>{t("به‌روزرسانی پروژه", "Project update")}</strong><small>{t("بررسی وضعیت و پیشرفت", "Review status and progress")}</small></button>
              <button type="button" disabled={!canNavigate} onClick={() => { setMessage(t("یک گزارش کوتاه از وضعیت کارها و روند پیشرفتم تهیه کن.", "Give me a concise overview of my work and recent progress.")); composerRef.current?.focus(); }}><span><Users size={16} /></span><strong>{t("نمای کلی کارها", "Work overview")}</strong><small>{t("خلاصه وضعیت فضای کاری", "Get a workspace overview")}</small></button>
            </div>
          </section>
        </aside>}
      </div>

      <Dialog open={Boolean(renameConversationId)} onClose={() => { setRenameConversationId(null); setDialogError(null); }} title={t("تغییر نام گفتگو", "Rename conversation")} description={t("یک عنوان کوتاه و قابل تشخیص انتخاب کن.", "Choose a short, recognizable title.")} size="sm" footer={<><button type="button" className="product-btn" onClick={() => { setRenameConversationId(null); setDialogError(null); }}>{t("انصراف", "Cancel")}</button><button type="submit" form="assistant-rename-form" className="product-btn primary" disabled={!renameTitle.trim() || renameConversation.isPending}>{renameConversation.isPending ? t("در حال ذخیره…", "Saving…") : t("ذخیره عنوان", "Save title")}</button></>}>
        <form id="assistant-rename-form" onSubmit={(event) => void saveConversationName(event)} className="assistant-rename-form"><label htmlFor="assistant-rename-title">{t("عنوان گفتگو", "Conversation title")}</label><input id="assistant-rename-title" value={renameTitle} maxLength={120} onChange={(event) => setRenameTitle(event.target.value)} autoFocus /><small>{renameTarget?.messageCount ?? 0} {t("پیام در این گفتگو", "messages in this conversation")}</small>{dialogError && <p className="assistant-dialog-error-v14" role="alert">{dialogError}</p>}</form>
      </Dialog>
      <ConfirmDialog open={Boolean(deleteConversationId)} onClose={() => { setDeleteConversationId(null); setDialogError(null); }} onConfirm={() => void confirmDeleteConversation()} title={t("حذف گفتگو؟", "Delete conversation?")} message={dialogError ? `${t(`گفتگوی «${deleteTarget?.title ?? ""}» و پیام‌های آن برای همیشه حذف می‌شوند.`, `“${deleteTarget?.title ?? ""}” and its messages will be permanently deleted.`)}\n${t("خطا:", "Error:")} ${dialogError}` : t(`گفتگوی «${deleteTarget?.title ?? ""}» و پیام‌های آن برای همیشه حذف می‌شوند.`, `“${deleteTarget?.title ?? ""}” and its messages will be permanently deleted.`)} confirmLabel={t("حذف گفتگو", "Delete conversation")} pending={deleteConversation.isPending} />
    </div>
  );
}
