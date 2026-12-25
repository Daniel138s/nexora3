import { containsTimeRange, extractCalendarBlockTitle, extractTaskTitle, parseCalendarWindow, parseDateOnlyDueAt } from "./chat-action-planner.js";
import { buildDialogueFrame, normalizeDialogueText, type DialogueMessage } from "./dialogue-intelligence.js";
import { classifySemanticIntent, type SemanticIntentFrame } from "./semantic-intent.js";
import type { ConversationUnderstanding } from "./conversation-understanding.js";
import {
  createGoalContext,
  extractDailyCapacityMinutes,
  extractGoalDuration,
  extractSkillLevel,
  parsePersistedGoals,
  resolveActiveGoalReference,
  updateGoalDailyCapacity,
  updateGoalSkillLevel,
  updateGoalDuration,
  type PersistedGoalContext,
} from "./goal-context.js";

export const DIALOGUE_STATE_SCHEMA_VERSION = 1 as const;
export const DIALOGUE_STATE_TTL_MS = 24 * 60 * 60 * 1000;
export const DIALOGUE_COMPLETED_STATE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const DIALOGUE_STATE_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

export type DialogueStateStatus =
  | "idle"
  | "processing"
  | "collecting"
  | "ready_for_execution"
  | "awaiting_approval"
  | "needs_retry"
  | "completed"
  | "cancelled"
  | "expired";

export type DialogueSlot = {
  value: string;
  source: "user" | "system" | "verified_action";
  confidence: number;
  updatedAt: string;
};

export type DialogueState = {
  schemaVersion: typeof DIALOGUE_STATE_SCHEMA_VERSION;
  status: DialogueStateStatus;
  intent: {
    route: SemanticIntentFrame["route"];
    domain: SemanticIntentFrame["domain"];
    action: SemanticIntentFrame["action"];
    operation: SemanticIntentFrame["operation"];
    confidence: number;
    originalRequest: string;
    startedAt: string;
  } | null;
  entities: {
    workspaceId: string;
    workspaceScope: "personal" | "team";
    taskId?: string;
    calendarBlockId?: string;
    goalId?: string;
    projectId?: string;
    routineId?: string;
    assigneeId?: string;
  };
  slots: Record<string, DialogueSlot>;
  missingSlots: string[];
  collectedAnswers: Array<{ slot: string; text: string; at: string }>;
  pendingOperation: {
    actionId: string;
    tool: string;
    status: "pending" | "executing" | "executed" | "failed" | "rejected";
    expiresAt: string;
  } | null;
  lastQuestion: { text: string; expectedSlot: string; askedAt: string } | null;
  lastUserMessage: string | null;
  lastAssistantMessage: string | null;
  turnCount: number;
  updatedAt: string;
  expiresAt: string;
  activeGoals?: PersistedGoalContext[];
};

export type DialogueActionSnapshot = {
  id: string;
  tool: string;
  status: string;
  expiresAt: Date;
  args: unknown;
  result?: unknown;
};

export type DeriveDialogueStateInput = {
  previous: DialogueState | null;
  messages: DialogueMessage[];
  assistantMessage?: string;
  pendingActions?: DialogueActionSnapshot[];
  verifiedEntities?: Partial<DialogueState["entities"]>;
  understanding?: ConversationUnderstanding | null;
  toolsUsed?: string[];
  workspaceId: string;
  workspaceScope: "personal" | "team";
  timezone: string;
  now: Date;
  phase: "processing" | "final" | "failed";
  conversationId?: string;
  activeGoalPlan?: { goalId: string; draftId: string; plan: Record<string, unknown> };
  activeGoalExecution?: { goalContextId: string; goalId: string; taskIds: string[]; scheduleProposalId?: string };
};

const VALID_STATUSES = new Set<DialogueStateStatus>([
  "idle", "processing", "collecting", "ready_for_execution", "awaiting_approval", "needs_retry", "completed", "cancelled", "expired",
]);
const CONTINUABLE_STATUSES = new Set<DialogueStateStatus>([
  "processing", "collecting", "ready_for_execution", "awaiting_approval", "needs_retry", "completed",
]);
const WRITE_TOOLS = new Set([
  "create_task", "update_task", "delete_task", "commit_schedule", "update_calendar_block", "delete_calendar_block",
  "propose_goal_plan", "propose_reschedule", "create_document", "create_routine", "update_routine", "delete_routine",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function validIsoDate(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function isContinuableState(state: DialogueState | null, now: Date): state is DialogueState {
  return Boolean(state && (CONTINUABLE_STATUSES.has(state.status) || (state.status === "idle" && (state.activeGoals?.length ?? 0) > 0))
    && Date.parse(state.expiresAt) > now.getTime());
}

function expectedSlot(question: string): string {
  const value = normalizeDialogueText(question);
  if (/(?:عنوان|اسم تسک|اسم کار|چه تسکی|(?:اسم(?:ش)?|نام(?:ش)?)\s*(?:چی|چه)\s*(?:باشه|بشه|باشد|چیه|چیست|بذارم|بگذارم)?|what (?:should i call|is the title)|task title|task name|name should)/iu.test(value)) return "title";
  if (/(?:(?:صبح|بامداد|ظهر|عصر|بعدازظهر|بعد از ظهر|شب|morning|afternoon|evening|night).{0,25}(?:یا|\/|or).{0,25}(?:صبح|بامداد|ظهر|عصر|بعدازظهر|بعد از ظهر|شب|morning|afternoon|evening|night)|چه روز|چه زمانی|چه تاریخی|تاریخ|فردا|ساعت|بازه|زمان شروع|زمان پایان|when|what date|what time|start time|end time|time range|am\s*(?:\/|or)\s*pm)/iu.test(value)) return "date_time";
  if (/(?:چقدر زمان|چه مدت|مدت زمان|duration|how long)/iu.test(value)) return "duration";
  if (/(?:کدام فضای کاری|کدام ورک.?اسپیس|کدام تیم|which workspace|which team|workspace should)/iu.test(value)) return "workspace";
  if (/(?:به چه کسی|چه کسی مسئول|مسئولش کی|who should|assign to|assignee)/iu.test(value)) return "assignee";
  if (/(?:کدام پروژه|چه پروژه|which project|project should)/iu.test(value)) return "project";
  return "unspecified";
}

function isQuestion(text: string): boolean {
  return /[؟?]\s*$/u.test(text.trim());
}

function isTemporalOnly(text: string): boolean {
  const value = normalizeDialogueText(text);
  if (containsTimeRange(value)) return true;
  return /^(?:(?:امروز|فردا|پس فردا|امشب|today|tomorrow|day after tomorrow|tonight)(?:\s+(?:(?:ساعت|at)\s*)?\d{1,2}(?::\d{2})?(?:\s*(?:am|pm|صبح|ظهر|عصر|شب))?)?|(?:صبح|ظهر|عصر|شب|morning|afternoon|evening|night)|(?:ساعت\s*)?\d{1,2}(?::\d{2})?(?:\s*(?:am|pm|صبح|ظهر|عصر|شب))?)$/iu.test(value);
}

function safeText(value: string, max = 1200): string {
  const trimmed = value.trim();
  return trimmed.length > max ? `${trimmed.slice(0, max)}…` : trimmed;
}

function actionEntityRefs(args: unknown, actionResult: unknown): Partial<DialogueState["entities"]> {
  const result: Partial<DialogueState["entities"]> = {};
  if (isRecord(args)) {
    if (typeof args.taskId === "string") result.taskId = args.taskId;
    if (typeof args.blockId === "string") result.calendarBlockId = args.blockId;
    if (Array.isArray(args.blocks)) {
      const taskIds = [...new Set(args.blocks.filter(isRecord).map((item) => item.taskId).filter((id): id is string => typeof id === "string"))];
      const [taskId] = taskIds;
      if (taskIds.length === 1 && taskId) result.taskId = taskId;
    }
    if (typeof args.goalId === "string") result.goalId = args.goalId;
    if (typeof args.projectId === "string") result.projectId = args.projectId;
    if (typeof args.routineId === "string") result.routineId = args.routineId;
    if (typeof args.assigneeId === "string") result.assigneeId = args.assigneeId;
  }
  if (isRecord(actionResult)) {
    const task = isRecord(actionResult.task) ? actionResult.task : undefined;
    const block = isRecord(actionResult.scheduleBlock) ? actionResult.scheduleBlock
      : isRecord(actionResult.calendarBlock) ? actionResult.calendarBlock : undefined;
    const goal = isRecord(actionResult.goal) ? actionResult.goal : undefined;
    const project = isRecord(actionResult.project) ? actionResult.project : undefined;
    if (typeof actionResult.taskId === "string") result.taskId = actionResult.taskId;
    else if (typeof task?.id === "string") result.taskId = task.id;
    else if (Array.isArray(actionResult.blocks)) {
      const taskIds = [...new Set(actionResult.blocks.filter(isRecord).map((item) => item.taskId).filter((id): id is string => typeof id === "string"))];
      const [taskId] = taskIds;
      if (taskIds.length === 1 && taskId) result.taskId = taskId;
    }
    if (typeof actionResult.blockId === "string") result.calendarBlockId = actionResult.blockId;
    else if (typeof block?.id === "string") result.calendarBlockId = block.id;
    else if (Array.isArray(actionResult.blocks) && actionResult.blocks.length === 1 && isRecord(actionResult.blocks[0]) && typeof actionResult.blocks[0].id === "string") {
      result.calendarBlockId = actionResult.blocks[0].id;
    }
    if (typeof actionResult.goalId === "string") result.goalId = actionResult.goalId;
    else if (typeof goal?.id === "string") result.goalId = goal.id;
    if (typeof actionResult.projectId === "string") result.projectId = actionResult.projectId;
    else if (typeof project?.id === "string") result.projectId = project.id;
    if (typeof actionResult.routineId === "string") result.routineId = actionResult.routineId;
  }
  return result;
}

/**
 * Validate JSON loaded from PostgreSQL before it can influence routing or prompts.
 * Unknown JSON payload versions are ignored so a malformed/new payload can fall
 * back to persisted messages. The repository separately blocks DB-column version
 * mismatches to prevent an older API replica from overwriting a newer state.
 */
export function parseDialogueState(value: unknown, now = new Date()): DialogueState | null {
  if (!isRecord(value) || value.schemaVersion !== DIALOGUE_STATE_SCHEMA_VERSION) return null;
  if (typeof value.status !== "string" || !VALID_STATUSES.has(value.status as DialogueStateStatus)) return null;
  if (!validIsoDate(value.updatedAt) || !validIsoDate(value.expiresAt) || Date.parse(value.expiresAt) <= now.getTime()) return null;
  if (!isRecord(value.entities) || typeof value.entities.workspaceId !== "string" || (value.entities.workspaceScope !== "personal" && value.entities.workspaceScope !== "team")) return null;
  if (!isRecord(value.slots) || !Array.isArray(value.missingSlots) || !Array.isArray(value.collectedAnswers)) return null;
  if (value.intent !== null && (!isRecord(value.intent) || typeof value.intent.originalRequest !== "string" || typeof value.intent.action !== "string" || typeof value.intent.operation !== "string")) return null;
  if (value.pendingOperation !== null && value.pendingOperation !== undefined) {
    if (!isRecord(value.pendingOperation) || typeof value.pendingOperation.actionId !== "string" || typeof value.pendingOperation.tool !== "string") return null;
  }
  if (value.lastQuestion !== null && value.lastQuestion !== undefined) {
    if (!isRecord(value.lastQuestion) || typeof value.lastQuestion.text !== "string" || typeof value.lastQuestion.expectedSlot !== "string") return null;
  }

  const slots: Record<string, DialogueSlot> = {};
  for (const [key, raw] of Object.entries(value.slots)) {
    if (!isRecord(raw) || typeof raw.value !== "string" || typeof raw.source !== "string" || !validIsoDate(raw.updatedAt)) continue;
    if (!(["user", "system", "verified_action"] as string[]).includes(raw.source)) continue;
    const confidence = typeof raw.confidence === "number" && Number.isFinite(raw.confidence) ? Math.max(0, Math.min(1, raw.confidence)) : 0.5;
    slots[key] = { value: safeText(raw.value, 500), source: raw.source as DialogueSlot["source"], confidence, updatedAt: raw.updatedAt };
  }

  const intentValue = value.intent;
  const intent: DialogueState["intent"] = isRecord(intentValue)
    ? {
        route: intentValue.route === "workspace_change" || intentValue.route === "workspace_insight" || intentValue.route === "planning" ? intentValue.route : "general_assistance",
        domain: typeof intentValue.domain === "string" ? intentValue.domain as SemanticIntentFrame["domain"] : "general",
        action: typeof intentValue.action === "string" ? intentValue.action as SemanticIntentFrame["action"] : "unknown",
        operation: typeof intentValue.operation === "string" ? intentValue.operation as SemanticIntentFrame["operation"] : "unknown",
        confidence: typeof intentValue.confidence === "number" ? Math.max(0, Math.min(1, intentValue.confidence)) : 0,
        originalRequest: typeof intentValue.originalRequest === "string" ? safeText(intentValue.originalRequest, 2000) : "",
        startedAt: validIsoDate(intentValue.startedAt) ? intentValue.startedAt : value.updatedAt,
      }
    : null;

  const entities: DialogueState["entities"] = {
    workspaceId: value.entities.workspaceId,
    workspaceScope: value.entities.workspaceScope,
    ...(typeof value.entities.taskId === "string" ? { taskId: value.entities.taskId } : {}),
    ...(typeof value.entities.calendarBlockId === "string" ? { calendarBlockId: value.entities.calendarBlockId } : {}),
    ...(typeof value.entities.goalId === "string" ? { goalId: value.entities.goalId } : {}),
    ...(typeof value.entities.projectId === "string" ? { projectId: value.entities.projectId } : {}),
    ...(typeof value.entities.routineId === "string" ? { routineId: value.entities.routineId } : {}),
    ...(typeof value.entities.assigneeId === "string" ? { assigneeId: value.entities.assigneeId } : {}),
  };

  const pendingValue = value.pendingOperation;
  const pendingOperation: DialogueState["pendingOperation"] = isRecord(pendingValue)
    ? {
        actionId: String(pendingValue.actionId),
        tool: String(pendingValue.tool),
        status: (["pending", "executing", "executed", "failed", "rejected"] as string[]).includes(String(pendingValue.status))
          ? pendingValue.status as NonNullable<DialogueState["pendingOperation"]>["status"] : "pending",
        expiresAt: validIsoDate(pendingValue.expiresAt) ? pendingValue.expiresAt : value.expiresAt,
      }
    : null;

  const questionValue = value.lastQuestion;
  const lastQuestion: DialogueState["lastQuestion"] = isRecord(questionValue)
    ? {
        text: safeText(String(questionValue.text), 500),
        expectedSlot: String(questionValue.expectedSlot),
        askedAt: validIsoDate(questionValue.askedAt) ? questionValue.askedAt : value.updatedAt,
      }
    : null;

  const answers = value.collectedAnswers
    .filter(isRecord)
    .filter((answer) => typeof answer.slot === "string" && typeof answer.text === "string" && validIsoDate(answer.at))
    .slice(-8)
    .map((answer) => ({ slot: safeText(String(answer.slot), 40), text: safeText(String(answer.text), 500), at: String(answer.at) }));

  return {
    schemaVersion: DIALOGUE_STATE_SCHEMA_VERSION,
    status: value.status as DialogueStateStatus,
    intent,
    entities,
    activeGoals: parsePersistedGoals(value.activeGoals),
    slots,
    missingSlots: value.missingSlots.filter((slot): slot is string => typeof slot === "string").slice(0, 12),
    collectedAnswers: answers,
    pendingOperation,
    lastQuestion,
    lastUserMessage: typeof value.lastUserMessage === "string" ? safeText(value.lastUserMessage, 1200) : null,
    lastAssistantMessage: typeof value.lastAssistantMessage === "string" ? safeText(value.lastAssistantMessage, 1200) : null,
    turnCount: typeof value.turnCount === "number" && Number.isFinite(value.turnCount) ? Math.max(0, Math.floor(value.turnCount)) : 0,
    updatedAt: value.updatedAt,
    expiresAt: value.expiresAt,
  };
}

/**
 * Restore the original request and the most recent clarification prompt when
 * the persisted message window no longer contains them. Only referential turns
 * can inherit this state; a new standalone request never does.
 */
export function augmentMessagesWithDialogueState(
  messages: DialogueMessage[],
  state: DialogueState | null,
  now = new Date(),
): DialogueMessage[] {
  if (!isContinuableState(state, now) || !state.intent || messages.length < 1) return messages;
  const current = messages.at(-1);
  if (!current || current.role !== "user" || !state.intent) return messages;
  const frame = buildDialogueFrame(messages);
  const sameRetry = Boolean(state.lastUserMessage && normalizeDialogueText(state.lastUserMessage) === normalizeDialogueText(current.content)
    && (state.status === "needs_retry" || state.status === "processing"));
  const approvalConfirmation = state.pendingOperation?.status === "pending"
    && /^(?:آره|اره|بله|باشه|حتما|حتماً|اوکی|تأیید|تایید|yes|yeah|yep|sure|ok|okay|go ahead)$/iu.test(normalizeDialogueText(current.content));
  const continuation = frame.referencesPreviousContext || frame.turnKind === "short_reply" || frame.turnKind === "confirmation"
    || frame.turnKind === "correction" || frame.turnKind === "continuation" || sameRetry || approvalConfirmation;
  if (!continuation || frame.turnKind === "new_topic") return messages;

  const base = messages.slice(0, -1);
  const recentBase = base.slice(-6);
  const normalizedOriginal = normalizeDialogueText(state.intent.originalRequest);
  const hasRecentOriginal = recentBase.some((message) => message.role === "user" && normalizeDialogueText(message.content) === normalizedOriginal);
  const assistantContextText = state.lastQuestion?.text ?? state.lastAssistantMessage;
  const hasRecentAssistantContext = Boolean(assistantContextText && recentBase.some(
    (message) => message.role === "assistant" && message.content === assistantContextText,
  ));
  let augmentedBase = base;
  // Append a compact synthetic context pair near the latest turn if either item
  // has fallen outside the bounded history window. Remove older copies first so
  // the restored sequence remains original-request -> assistant-context -> reply.
  if (!hasRecentOriginal || (assistantContextText && !hasRecentAssistantContext)) {
    augmentedBase = base.filter((message) =>
      !(message.role === "user" && normalizeDialogueText(message.content) === normalizedOriginal)
      && !(assistantContextText && message.role === "assistant" && message.content === assistantContextText),
    );
    augmentedBase = [...augmentedBase, { role: "user", content: state.intent.originalRequest }];
    if (assistantContextText) augmentedBase.push({ role: "assistant", content: assistantContextText });
  }
  return [...augmentedBase, current];
}

/**
 * Full goal plans can reach ~200k chars (12 milestones x 15 tasks with long
 * descriptions). Injecting one into every later turn of the conversation
 * blew the gateway input ceiling (AI_CONTEXT_TOO_LARGE) even though the
 * user's own message was short. The prompt context therefore carries a
 * compact plan summary — structure and counts, never task descriptions;
 * the authoritative plan lives in the Planner draft.
 */
function compactGoalPlanForPrompt(plan: Record<string, unknown> | null) {
  if (!plan) return null;
  const milestones = Array.isArray(plan.milestones) ? plan.milestones : [];
  const taskCountOf = (milestone: unknown) =>
    isRecord(milestone) && Array.isArray(milestone.tasks) ? milestone.tasks.length : 0;
  return {
    title: typeof plan.title === "string" ? plan.title.slice(0, 160) : null,
    deadline: typeof plan.deadline === "string" ? plan.deadline : null,
    successCriteria: typeof plan.successCriteria === "string" ? plan.successCriteria.slice(0, 300) : null,
    milestoneCount: milestones.length,
    taskCount: milestones.reduce((sum, milestone) => sum + taskCountOf(milestone), 0),
    keyResultCount: Array.isArray(plan.keyResults) ? plan.keyResults.length : 0,
    milestones: milestones.slice(0, 12).map((milestone) => isRecord(milestone) ? {
      title: typeof milestone.title === "string" ? milestone.title.slice(0, 160) : null,
      dueDate: typeof milestone.dueDate === "string" ? milestone.dueDate : null,
      taskCount: taskCountOf(milestone),
    } : null),
  };
}

export function dialogueStatePromptContext(state: DialogueState | null, now = new Date()): Record<string, unknown> | null {
  if (!isContinuableState(state, now) || (!state.intent && !(state.activeGoals?.length))) return null;
  return {
    status: state.status,
    originalRequest: state.intent?.originalRequest ?? null,
    activeGoals: (state.activeGoals ?? []).map((goal) => ({
      id: goal.id,
      title: goal.title,
      description: goal.description,
      desiredOutcome: goal.desiredOutcome,
      subject: goal.subject,
      targetDurationDays: goal.targetDurationDays,
      planWeeks: goal.planWeeks,
      startDate: goal.startDate,
      targetDate: goal.targetDate,
      availableDailyMinutes: goal.availableDailyMinutes,
      currentSkillLevel: goal.currentSkillLevel,
      constraints: goal.constraints.slice(0, 20).map((constraint) => constraint.slice(0, 300)),
      planStatus: goal.planStatus,
      planDraftId: goal.planDraftId,
      appliedGoalId: goal.appliedGoalId,
      scheduleProposalId: goal.scheduleProposalId,
      planSummary: compactGoalPlanForPrompt(goal.plan),
      associatedTasks: goal.associatedTasks.slice(0, 100),
      associatedTaskCount: goal.associatedTasks.length,
      associatedCalendarEvents: goal.associatedCalendarEvents.slice(0, 100),
      associatedCalendarEventCount: goal.associatedCalendarEvents.length,
      schedulingStatus: goal.schedulingStatus,
      userApprovalStatus: goal.userApprovalStatus,
      stage: goal.stage,
      confidence: goal.confidence,
      provenance: goal.provenance,
    })),
    intent: state.intent ? {
      route: state.intent.route,
      domain: state.intent.domain,
      action: state.intent.action,
      operation: state.intent.operation,
      confidence: state.intent.confidence,
    } : null,
    workspace: { id: state.entities.workspaceId, scope: state.entities.workspaceScope },
    verifiedEntities: {
      ...(state.entities.taskId ? { taskId: state.entities.taskId } : {}),
      ...(state.entities.calendarBlockId ? { calendarBlockId: state.entities.calendarBlockId } : {}),
      ...(state.entities.goalId ? { goalId: state.entities.goalId } : {}),
      ...(state.entities.projectId ? { projectId: state.entities.projectId } : {}),
      ...(state.entities.routineId ? { routineId: state.entities.routineId } : {}),
      ...(state.entities.assigneeId ? { assigneeId: state.entities.assigneeId } : {}),
    },
    collectedSlots: Object.fromEntries(Object.entries(state.slots).map(([key, slot]) => [key, String(slot.value).slice(0, 300)])),
    missingSlots: state.missingSlots,
    pendingOperation: state.pendingOperation ? {
      actionId: state.pendingOperation.actionId,
      tool: state.pendingOperation.tool,
      status: state.pendingOperation.status,
      expiresAt: state.pendingOperation.expiresAt,
    } : null,
    collectedAnswers: state.collectedAnswers.slice(-10).map((answer) => ({ ...answer, text: answer.text.slice(0, 300) })),
    lastQuestion: state.lastQuestion,
  };
}

export function deriveDialogueState(input: DeriveDialogueStateInput): DialogueState {
  const { now, timezone, workspaceId, workspaceScope } = input;
  const messages = input.messages;
  const userMessages = messages.filter((message) => message.role === "user");
  const currentUser = userMessages.at(-1)?.content ?? "";
  const userTurnMessages = messages.slice(0, Math.max(0, messages.map((message) => message.role).lastIndexOf("user") + 1));
  const frame = buildDialogueFrame(userTurnMessages);
  const previous = isContinuableState(input.previous, now) ? input.previous : null;
  const sameWorkspace = Boolean(previous
    && previous.entities.workspaceId === workspaceId
    && previous.entities.workspaceScope === workspaceScope);
  let activeGoals = sameWorkspace ? [...(previous?.activeGoals ?? [])] : [];
  const recognizedGoal = createGoalContext({ text: currentUser, now, ...(input.conversationId ? { conversationId: input.conversationId } : {}) });
  if (recognizedGoal) {
    const existingIndex = activeGoals.findIndex((goal) => normalizeDialogueText(goal.subject) === normalizeDialogueText(recognizedGoal.subject));
    if (existingIndex >= 0) {
      const existing = activeGoals[existingIndex]!;
      activeGoals[existingIndex] = {
        ...existing,
        ...recognizedGoal,
        id: existing.id,
        availableDailyMinutes: existing.availableDailyMinutes,
        plan: null,
        planDraftId: null,
        planStatus: "not_generated",
        associatedTasks: existing.associatedTasks,
        associatedCalendarEvents: existing.associatedCalendarEvents,
        updatedAt: now.toISOString(),
      };
    } else {
      activeGoals = [...activeGoals, recognizedGoal].slice(-5);
    }
  }
  const referencedGoal = resolveActiveGoalReference(activeGoals, currentUser).goal;
  if (referencedGoal && extractGoalDuration(currentUser)) {
    activeGoals = activeGoals.map((goal) => goal.id === referencedGoal.id ? updateGoalDuration(goal, currentUser, now) : goal);
  }
  if (referencedGoal && extractDailyCapacityMinutes(currentUser) !== null) {
    activeGoals = activeGoals.map((goal) => goal.id === referencedGoal.id
      ? updateGoalDailyCapacity(goal, currentUser, now)
      : goal);
  }
  if (referencedGoal && extractSkillLevel(currentUser) !== null) {
    activeGoals = activeGoals.map((goal) => goal.id === referencedGoal.id
      ? updateGoalSkillLevel(goal, currentUser, now)
      : goal);
  }
  if (input.activeGoalPlan) {
    activeGoals = activeGoals.map((goal) => goal.id === input.activeGoalPlan!.goalId ? {
      ...goal,
      plan: input.activeGoalPlan!.plan,
      planDraftId: input.activeGoalPlan!.draftId,
      planStatus: "draft",
      stage: "review",
      userApprovalStatus: "plan_review",
      updatedAt: now.toISOString(),
    } : goal);
  }
  if (input.activeGoalExecution) {
    activeGoals = activeGoals.map((goal) => goal.id === input.activeGoalExecution!.goalContextId ? {
      ...goal,
      planStatus: "applied",
      appliedGoalId: input.activeGoalExecution!.goalId,
      associatedTasks: input.activeGoalExecution!.taskIds.slice(0, 100),
      ...(input.activeGoalExecution!.scheduleProposalId ? { scheduleProposalId: input.activeGoalExecution!.scheduleProposalId } : {}),
      stage: input.activeGoalExecution!.scheduleProposalId ? "scheduling" : "task_decomposition",
      schedulingStatus: input.activeGoalExecution!.scheduleProposalId ? "proposal_ready" : goal.schedulingStatus,
      userApprovalStatus: input.activeGoalExecution!.scheduleProposalId ? "calendar_review" : "approved",
      updatedAt: now.toISOString(),
    } : goal);
  }
  const sameRetry = Boolean(previous?.lastUserMessage && normalizeDialogueText(previous.lastUserMessage) === normalizeDialogueText(currentUser)
    && (previous.status === "needs_retry" || previous.status === "processing"));
  const approvalConfirmation = Boolean(previous?.pendingOperation?.status === "pending"
    && /^(?:(?:آره|اره|بله|باشه|حتما|حتماً|اوکی|تأیید|تایید|yes|yeah|yep|sure|ok|okay|go ahead)|(?:من\s*)?(?:قبلا\s*)?(?:تأیید|تایید)(?:ش)?\s*کردم(?:\s+که)?|(?:i\s+)?already\s+approved)(?:[.!؟?\s]*)$/iu.test(normalizeDialogueText(currentUser)));
  const continuation = Boolean(previous && frame.turnKind !== "new_topic" && (
    frame.referencesPreviousContext || frame.turnKind === "short_reply" || frame.turnKind === "confirmation"
    || frame.turnKind === "correction" || frame.turnKind === "continuation" || sameRetry || approvalConfirmation
  ));
  const originalRequest = continuation && previous?.intent ? previous.intent.originalRequest : currentUser;
  const originalNorm = normalizeDialogueText(originalRequest);
  const originalIndex = userMessages.findIndex((message) => normalizeDialogueText(message.content) === originalNorm);
  const relevantUserMessages = continuation
    ? (originalIndex >= 0 ? userMessages.slice(originalIndex) : [
        { role: "user" as const, content: originalRequest },
        ...userMessages.slice(-4).filter((message) => normalizeDialogueText(message.content) !== originalNorm),
      ])
    : userMessages.slice(-1);
  const combinedUserText = relevantUserMessages.map((message) => message.content).join("\n");
  const deterministicSemantic = classifySemanticIntent(combinedUserText);
  const currentTurnSemantic = classifySemanticIntent(currentUser);
  const understanding = input.understanding ?? null;
  const understandingCanDriveState = Boolean(
    understanding
    && understanding.confidence >= 0.72
    && understanding.route !== "follow_up",
  );
  const semantic: SemanticIntentFrame = understandingCanDriveState && understanding
    ? {
        version: 1,
        route: understanding.route === "follow_up" ? deterministicSemantic.route : understanding.route,
        domain: understanding.domains.length > 1 ? "mixed" : understanding.domains[0] ?? "general",
        domains: [...understanding.domains],
        action: understanding.action,
        actions: [understanding.action],
        operation: understanding.operation,
        confidence: understanding.confidence,
        explicitMutation: (understanding.operation === "write" || understanding.operation === "mixed")
          && understanding.explicitness === "explicit",
        instructional: understanding.turnKind === "question" && understanding.action === "explain",
        hasTemporalReference: Boolean(understanding.slots.dateExpression || understanding.slots.timeRange),
        requiresClarification: understanding.missingSlots.length > 0
          || understanding.explicitness === "ambiguous"
          || (["create", "update", "delete", "complete", "assign", "schedule", "reschedule"].includes(understanding.action)
            && understanding.explicitness !== "explicit"),
        evidence: ["model-assisted-conversation-understanding"],
      }
    : deterministicSemantic;
  const slots: Record<string, DialogueSlot> = continuation && previous ? { ...previous.slots } : {};
  const setSlot = (key: string, value: string, source: DialogueSlot["source"], confidence: number) => {
    slots[key] = { value: safeText(value, 500), source, confidence, updatedAt: now.toISOString() };
  };


  const currentTaskTitle = extractTaskTitle(currentUser);
  const taskTitle = extractTaskTitle(combinedUserText);
  const calendarTitle = extractCalendarBlockTitle(combinedUserText);
  if (continuation && previous?.lastQuestion?.expectedSlot === "title" && currentUser && !isTemporalOnly(currentUser)) {
    const normalized = normalizeDialogueText(currentUser);
    const directAnswer = currentTaskTitle ?? (frame.turnKind !== "correction"
      && normalized.length >= 2
      && normalized.length <= 120
      && !/^(?:آره|اره|بله|باشه|yes|no|خیر)$/iu.test(normalized)
      ? currentUser
      : undefined);
    if (directAnswer) setSlot("title", directAnswer, "user", currentTaskTitle ? 0.96 : 0.82);
  } else if (taskTitle) setSlot("title", taskTitle, "user", 0.96);
  else if (calendarTitle) setSlot("title", calendarTitle, "user", 0.94);

  const dueAt = parseDateOnlyDueAt(combinedUserText, now, timezone);
  if (dueAt) {
    setSlot("dueAt", dueAt.toISOString(), "user", 0.92);
    setSlot("date", dueAt.toISOString(), "user", 0.92);
  }
  if (containsTimeRange(combinedUserText)) {
    const fallbackDate = continuation && previous?.slots.dueAt?.value
      ? new Date(previous.slots.dueAt.value)
      : continuation && previous?.slots.startsAt?.value
        ? new Date(previous.slots.startsAt.value)
        : undefined;
    const validFallback = fallbackDate && Number.isFinite(fallbackDate.getTime()) ? fallbackDate : undefined;
    const window = parseCalendarWindow(combinedUserText, now, timezone, validFallback);
    if (window && "startsAt" in window) {
      setSlot("startsAt", window.startsAt.toISOString(), "user", 0.94);
      setSlot("endsAt", window.endsAt.toISOString(), "user", 0.94);
      setSlot("time_range", `${window.startsAt.toISOString()}/${window.endsAt.toISOString()}`, "user", 0.94);
      setSlot("date", window.startsAt.toISOString(), "user", 0.94);
    }
  }
  // Persist only model-extracted values that are grounded in an actual user
  // message. A slot extracted from an earlier message may fill a missing value,
  // but it must not overwrite an existing value unless the latest user message
  // itself contains the supporting evidence (a correction).
  if (understanding && understanding.confidence >= 0.72) {
    const normalizedUserMessages = relevantUserMessages.map((message) => normalizeDialogueText(message.content));
    const latestUserText = normalizeDialogueText(currentUser);
    const applyGroundedSlot = (
      key: string,
      slot: ConversationUnderstanding["slots"][keyof ConversationUnderstanding["slots"]],
    ) => {
      if (!slot) return;
      const evidence = normalizeDialogueText(slot.evidence);
      if (evidence.length < 2 || !normalizedUserMessages.some((message) => message.includes(evidence))) return;
      if (!latestUserText.includes(evidence) && slots[key]) return;
      setSlot(key, slot.value, "user", Math.min(0.99, Math.max(0.7, understanding.confidence)));
    };
    applyGroundedSlot("title", understanding.slots.taskTitle);
    applyGroundedSlot("calendarTitle", understanding.slots.calendarTitle);
    applyGroundedSlot("goalTitle", understanding.slots.goalTitle);
    applyGroundedSlot("projectTitle", understanding.slots.projectTitle);
    applyGroundedSlot("dateExpression", understanding.slots.dateExpression);
    applyGroundedSlot("timeRangeExpression", understanding.slots.timeRange);
    applyGroundedSlot("normalizedTimeRange24", understanding.slots.normalizedTimeRange24);
    applyGroundedSlot("dayPart", understanding.slots.dayPart);
    applyGroundedSlot("targetReference", understanding.slots.targetReference);
    applyGroundedSlot("assigneeName", understanding.slots.assigneeName);
  }


  if (continuation && previous?.lastQuestion && previous.lastQuestion.expectedSlot !== "unspecified" && currentUser) {
    const expected = previous.lastQuestion.expectedSlot;
    if (!slots[expected] && expected !== "title") setSlot(expected, currentUser, "user", 0.78);
  }
  setSlot("timezone", timezone, "system", 1);
  setSlot("workspaceId", workspaceId, "system", 1);
  setSlot("workspaceScope", workspaceScope, "system", 1);

  const missingSlots: string[] = [];
  const isTaskCreation = semantic.domains.includes("task") && semantic.action === "create";
  const isCalendarWrite = semantic.domains.includes("calendar") && semantic.explicitMutation
    && ["create", "schedule", "update", "reschedule"].includes(semantic.action);
  if (isTaskCreation && !slots.title) missingSlots.push("title");
  if (isCalendarWrite) {
    if (!slots.title) missingSlots.push("title");
    if (!slots.date && !slots.dueAt && !slots.startsAt) missingSlots.push("date");
    if (!slots.time_range && (!slots.startsAt || !slots.endsAt)) missingSlots.push("time_range");
  }
  if (continuation && previous) {
    for (const missing of previous.missingSlots) {
      if (!slots[missing] && !missingSlots.includes(missing)) missingSlots.push(missing);
    }
  }
  if (understandingCanDriveState && understanding) {
    for (const missing of understanding.missingSlots) {
      if (!missingSlots.includes(missing)) missingSlots.push(missing);
    }
  }

  let assistantText = input.assistantMessage?.trim() ?? "";
  const assistantQuestion = assistantText && isQuestion(assistantText)
    ? { text: safeText(assistantText, 500), expectedSlot: expectedSlot(assistantText), askedAt: now.toISOString() }
    : null;
  const lastQuestion = input.phase === "processing"
    ? (continuation ? previous?.lastQuestion ?? null : null)
    : assistantQuestion;
  const availableActions = (input.pendingActions ?? [])
    .filter((item) => ["pending", "executing", "executed", "failed", "rejected"].includes(item.status));
  const latestAssistantTurn = [...messages].reverse().find((message) => message.role === "assistant");
  // An empty pendingActionIds array is meaningful: the assistant asked a
  // clarification question for a new request, not about an older pending write.
  const hasActionScope = Array.isArray(latestAssistantTurn?.pendingActionIds);
  const actionScope = latestAssistantTurn?.pendingActionIds ?? [];
  const scopedActions = hasActionScope
    ? availableActions.filter((item) => actionScope.includes(item.id))
    : availableActions;
  const actionFromCurrentTool = scopedActions.find((item) => input.toolsUsed?.includes(item.tool));
  const activeScopedActions = scopedActions.filter((item) => item.status === "pending" || item.status === "executing");
  const latestAssistantText = normalizeDialogueText(latestAssistantTurn?.content ?? "");
  const assistantPreparedApproval = /(?:آماده.{0,35}تأیید|منتظر\s*تأیید|ready.{0,30}approval|awaiting\s+approval|pending\s+approval)/iu.test(latestAssistantText);
  const uniqueActiveScopedAction = activeScopedActions.length === 1 ? activeScopedActions[0] : undefined;
  const previousOperationAction = continuation && previous?.pendingOperation
    ? scopedActions.find((item) => item.id === previous.pendingOperation?.actionId)
    : undefined;
  const action = input.phase === "processing" && !continuation
    ? undefined
    : actionFromCurrentTool
      ?? (uniqueActiveScopedAction && (hasActionScope || assistantPreparedApproval) ? uniqueActiveScopedAction : undefined)
      ?? previousOperationAction;
  if (action?.tool === "create_task" && isRecord(action.args) && typeof action.args.title === "string") {
    const actionTitle = action.args.title;
    const userTitle = slots.title;
    // Keep the original provenance when the queued action carries the same
    // title the user supplied. The action confirms the pending operation; it
    // does not change who provided the title. Only use verified_action when
    // no matching user-grounded title is available in the active dialogue.
    const matchesUserTitle = userTitle?.source === "user"
      && normalizeDialogueText(userTitle.value) === normalizeDialogueText(actionTitle);
    if (!matchesUserTitle) setSlot("title", actionTitle, "verified_action", 1);
  }
  // An approval is executed between chat turns. On the next follow-up, the
  // conversation's latest assistant response may not include the old action
  // in pendingActions anymore. Retain its verified completed identity so a
  // harmless question about that task does not downgrade the dialogue to
  // needs_retry merely because the original request was a write.
  const retainExecutedOperation = !action
    && continuation
    && previous?.pendingOperation?.status === "executed"
    && !currentTurnSemantic.explicitMutation;
  const pendingOperation: DialogueState["pendingOperation"] = action
    ? {
        actionId: action.id,
        tool: action.tool,
        status: action.status as NonNullable<DialogueState["pendingOperation"]>["status"],
        expiresAt: action.expiresAt.toISOString(),
      }
    : retainExecutedOperation && previous?.pendingOperation
      ? previous.pendingOperation
      : null;
  if (action?.tool === "commit_schedule" && isRecord(action.args) && typeof action.args.proposalId === "string") {
    const proposalId = action.args.proposalId;
    if (action.status === "pending" || action.status === "executing") {
      activeGoals = activeGoals.map((goal) => goal.scheduleProposalId === proposalId ? {
        ...goal,
        schedulingStatus: "awaiting_confirmation",
        userApprovalStatus: "calendar_review",
        stage: "scheduling",
      } : goal);
    } else if (action.status === "executed") {
      const result = isRecord(action.result) ? action.result : {};
      const blocks = Array.isArray(result.blocks) ? result.blocks.filter(isRecord) : [];
      const eventIds = blocks.map((block) => block.id).filter((id): id is string => typeof id === "string");
      const scheduledTaskIds = new Set(blocks.map((block) => block.taskId).filter((id): id is string => typeof id === "string"));
      activeGoals = activeGoals.map((goal) => goal.scheduleProposalId === proposalId ? {
        ...goal,
        associatedCalendarEvents: [...new Set([...goal.associatedCalendarEvents, ...eventIds])].slice(-100),
        schedulingStatus: goal.associatedTasks.length > 0 && scheduledTaskIds.size >= goal.associatedTasks.length ? "scheduled" : "partially_scheduled",
        userApprovalStatus: "approved",
        stage: "execution",
        updatedAt: now.toISOString(),
      } : goal);
    } else if (action.status === "failed" || action.status === "rejected") {
      activeGoals = activeGoals.map((goal) => goal.scheduleProposalId === proposalId ? {
        ...goal,
        schedulingStatus: "proposal_ready",
        userApprovalStatus: action.status === "rejected" ? "rejected" : "calendar_review",
        stage: "scheduling",
        updatedAt: now.toISOString(),
      } : goal);
    }
  }
  const entities: DialogueState["entities"] = {
    workspaceId,
    workspaceScope,
    ...(continuation && previous ? {
      ...(previous.entities.taskId ? { taskId: previous.entities.taskId } : {}),
      ...(previous.entities.calendarBlockId ? { calendarBlockId: previous.entities.calendarBlockId } : {}),
      ...(previous.entities.goalId ? { goalId: previous.entities.goalId } : {}),
      ...(previous.entities.projectId ? { projectId: previous.entities.projectId } : {}),
      ...(previous.entities.routineId ? { routineId: previous.entities.routineId } : {}),
      ...(previous.entities.assigneeId ? { assigneeId: previous.entities.assigneeId } : {}),
    } : {}),
    ...(action ? actionEntityRefs(action.args, action.result) : {}),
    ...(input.verifiedEntities ?? {}),
  };

  const intent: DialogueState["intent"] = semantic.operation !== "unknown" || semantic.route !== "general_assistance"
    ? {
        route: semantic.route,
        domain: semantic.domain,
        action: semantic.action,
        operation: semantic.operation,
        confidence: semantic.confidence,
        originalRequest: safeText(originalRequest, 2000),
        startedAt: continuation && previous?.intent ? previous.intent.startedAt : now.toISOString(),
      }
    : continuation && previous?.intent ? previous.intent : null;

  let status: DialogueStateStatus;
  if (input.phase === "processing") status = intent ? "processing" : "idle";
  else if (input.phase === "failed") status = intent ? "needs_retry" : "idle";
  else if (pendingOperation?.status === "pending" || pendingOperation?.status === "executing") status = "awaiting_approval";
  else if (pendingOperation?.status === "executed") status = "completed";
  else if (pendingOperation?.status === "failed" || pendingOperation?.status === "rejected") status = "needs_retry";
  else if (missingSlots.length > 0) status = "collecting";
  else if (intent && input.toolsUsed?.some((tool) => WRITE_TOOLS.has(tool))) status = "completed";
  // A verified, completed write remains completed when the user asks a
  // follow-up question about that same entity. Do not downgrade its durable
  // execution state merely because the follow-up is classified as a task
  // reference rather than a clean read intent.
  else if (continuation
    && !currentTurnSemantic.explicitMutation
    && (currentTurnSemantic.operation === "read" || currentTurnSemantic.operation === "unknown")
    && (previous?.status === "completed" || previous?.pendingOperation?.status === "executed" || previous?.intent?.operation === "read")
    && !(input.pendingActions ?? []).some((item) => item.status === "pending" || item.status === "executing")) status = "completed";
  else if (intent?.operation === "write" || intent?.operation === "mixed") status = "needs_retry";
  else if (intent?.operation === "planning" && (input.toolsUsed?.length ?? 0) > 0) status = "completed";
  else if (intent?.operation === "read" && intent.domain !== "general") status = "completed";
  else status = "idle";

  const collectedAnswers = continuation && previous ? [...previous.collectedAnswers] : [];
  if (continuation && previous?.lastQuestion && currentUser) {
    const answer = { slot: previous.lastQuestion.expectedSlot, text: safeText(currentUser, 500), at: now.toISOString() };
    if (!collectedAnswers.some((item) => item.slot === answer.slot && item.text === answer.text)) collectedAnswers.push(answer);
  }

  const activeExpiry = status === "awaiting_approval" && pendingOperation
    ? new Date(pendingOperation.expiresAt)
    : new Date(now.getTime() + (status === "completed" || status === "idle" ? DIALOGUE_COMPLETED_STATE_TTL_MS : DIALOGUE_STATE_TTL_MS));
  const expiresAt = activeExpiry.getTime() > now.getTime() ? activeExpiry.toISOString() : new Date(now.getTime() + DIALOGUE_STATE_TTL_MS).toISOString();

  return {
    schemaVersion: DIALOGUE_STATE_SCHEMA_VERSION,
    status,
    intent,
    entities,
    activeGoals,
    slots,
    missingSlots: missingSlots.slice(0, 12),
    collectedAnswers: collectedAnswers.slice(-8),
    pendingOperation,
    lastQuestion,
    lastUserMessage: currentUser ? safeText(currentUser, 1200) : null,
    lastAssistantMessage: assistantText ? safeText(assistantText, 1200) : (continuation ? previous?.lastAssistantMessage ?? null : null),
    turnCount: continuation && previous ? previous.turnCount + 1 : 1,
    updatedAt: now.toISOString(),
    expiresAt,
  };
}
