import { z, type ZodType } from "zod";
import { AppError } from "../../common/errors/app-error.js";
import { addDays, localDate, moveLocalTimeRangeToDate, toLocalIsoDate } from "../../common/utils/time.js";
import { instantSchema, isoDateSchema } from "../../common/http/schemas.js";
import { prisma, type Prisma } from "../../infrastructure/prisma.js";
import { createProjectSchema, projectPrioritySchema, projectStatusSchema } from "../projects/project.schema.js";
import { createProject, updateProject } from "../projects/project.service.js";
import { createBlocks, deleteBlock, getBlock, updateBlock } from "../schedule/schedule.service.js";
import { commitMyWorkSchedulePlan, createMyWorkScheduleBlocks, getMyWorkNextActions, proposeMyWorkReschedule, proposeMyWorkSchedule } from "../my-work/scheduling.service.js";
import { listMyWorkCalendar, listMyWorkItems } from "../my-work/my-work.service.js";
import { blockInputSchema } from "../schedule/schedule.schema.js";
import { createTask, createTaskWithSchedule, deleteTask, listTasks, updateTask } from "../tasks/task.service.js";
import { taskPrioritySchema, taskStatusSchema } from "../tasks/task.schema.js";
import { createGoal, createKeyResult, createMilestone, deleteGoal, deleteKeyResult, deleteMilestone, getGoal, updateGoal, updateKeyResultValue, updateMilestone } from "../goals/goal.service.js";
import { createGoalSchema, createKeyResultSchema, createMilestoneSchema, updateGoalSchema, updateMilestoneSchema } from "../goals/goal.schema.js";
import { createReminder, listReminders } from "../reminders/reminder.service.js";
import { createFocusSession, listFocusSessions, updateFocusSession } from "../focus/focus.service.js";
import { createFocusSessionSchema, updateFocusSessionSchema } from "../focus/focus.schema.js";
import { listNotifications, markAllNotificationsRead, markNotificationRead } from "../notifications/notification.service.js";
import { createReminderSchema } from "../reminders/reminder.schema.js";
import { getDashboard } from "../dashboard/dashboard.service.js";
import { listMembers } from "../workspaces/workspace.service.js";
import { getPersonalWorkspaceId, getWorkspaceAccess } from "../workspaces/workspace-access.js";
import { applyDraft, createGoalPlanDraft, listDrafts } from "./draft.service.js";
import { createDocument, getDocument, listDocuments, updateDocument } from "../documents/document.service.js";
import { getTeamCapacity, getTeamIntelligence, getWorkspaceOverview } from "../analytics/analytics.service.js";
import { getProjectTimeline } from "../projects/project-planning.service.js";
import { createTaskRecurrence } from "../recurrence/task-recurrence.service.js";
import { createTaskRecurrenceSchema } from "../recurrence/task-recurrence.schema.js";
import { archiveRoutine, createRoutine, updateRoutine } from "../routines/routine.service.js";
import { createRoutineSchema, updateRoutineSchema } from "../routines/routine.schema.js";
import { searchWorkspace } from "../search/search.service.js";
import type { ToolDefinition } from "./provider.js";
import { normalizeDialogueText } from "./dialogue-intelligence.js";

/**
 * Tools the assistant may use. Rules enforced here, not by the model:
 *  - the model can only call tools listed in this registry,
 *  - arguments are validated with Zod before anything runs,
 *  - every tool receives the authenticated user plus a server-verified workspace id,
 *    so it cannot cross workspace boundaries,
 *  - "write" tools never execute directly: they become pending actions that
 *    the user must approve.
 */

export type ToolExecutionContext = {
  /** Stable across retries of the same approved action. */
  idempotencyKey: string;
  /** Version observed when an update/delete proposal was created. */
  expectedTaskVersion?: number;
};

export type Tool<S extends ZodType = ZodType> = {
  name: string;
  description: string;
  mode: "read" | "write";
  schema: S;
  execute: (
    userId: string,
    args: z.output<S>,
    workspaceId?: string,
    executionContext?: ToolExecutionContext,
  ) => Promise<unknown>;
  /** Human-readable summary shown in the approval prompt. */
  summarize: (args: z.output<S>) => string;
};

function defineTool<S extends ZodType>(tool: Tool<S>): Tool {
  return tool as unknown as Tool;
}

const listTasksArgs = z.object({
  q: z.string().trim().min(1).max(100).optional(),
  status: taskStatusSchema.optional(),
  priority: taskPrioritySchema.optional(),
  overdue: z.boolean().optional(),
  limit: z.number().int().min(1).max(50).optional(),
});

const progressArgs = z.object({ goalId: z.uuid().optional() });
const goalIntelligenceArgs = z.object({ goalId: z.uuid() }).strict();
const proposeGoalPlanArgs = z.object({
  goal: z.string().trim().min(5).max(2000),
  deadline: isoDateSchema.optional(),
  targetDurationDays: z.number().int().min(1).max(3650).optional(),
  milestoneWeeks: z.number().int().min(1).max(12).optional(),
  goalContextId: z.uuid().optional(),
  currentLevel: z.string().trim().max(500).optional(),
  constraints: z.string().trim().max(2000).optional(),
  weeklyHours: z.number().min(1).max(100).optional(),
  period: z.enum(["weekly", "monthly", "quarterly", "yearly", "custom"]).optional(),
  answers: z.array(z.object({ question: z.string().trim().max(500), answer: z.string().trim().max(1000) })).max(5).optional(),
}).strict().superRefine((args, ctx) => {
  if (!args.deadline && !args.targetDurationDays && !args.milestoneWeeks) {
    ctx.addIssue({ code: "custom", path: ["deadline"], message: "Use only a user-stated deadline or duration; do not invent one." });
  }
});

const nextActionsArgs = z.object({
  horizonDays: z.number().int().min(1).max(14).optional(),
}).strict();
const proposeScheduleArgs = z.object({
  horizonDays: z.number().int().min(1).max(30).optional(),
  taskIds: z.array(z.uuid()).min(1).max(100).optional(),
}).strict();
const proposeRescheduleArgs = z.object({
  horizonDays: z.number().int().min(1).max(30).optional(),
  taskIds: z.array(z.uuid()).min(1).max(100).optional(),
  reason: z.enum(["too_busy", "unexpected_work", "low_energy", "dependency", "unclear", "other"]).optional(),
  notes: z.string().trim().max(500).optional(),
}).strict();
const aiCalendarBlockSchema = blockInputSchema.refine((block) => Boolean(block.title || block.taskId), {
  message: "A calendar block needs a title or an existing taskId",
});
const commitScheduleArgs = z.object({
  proposalId: z.uuid().optional(),
  scenarioId: z.enum(["balanced", "lighter_load", "longer_focus"]).optional(),
  workspaceTarget: z.enum(["personal", "selected"]).optional(),
  blocks: z.array(aiCalendarBlockSchema).min(1).max(50).optional(),
}).strict().superRefine((value, ctx) => {
  if (value.proposalId) {
    if (!value.scenarioId) ctx.addIssue({ code: "custom", path: ["scenarioId"], message: "scenarioId is required when applying a My Work proposal" });
    if (value.blocks) ctx.addIssue({ code: "custom", path: ["blocks"], message: "Do not send manual blocks with proposalId" });
    if (value.workspaceTarget) ctx.addIssue({ code: "custom", path: ["workspaceTarget"], message: "workspaceTarget applies only to manual blocks" });
  } else if (!value.blocks) {
    ctx.addIssue({ code: "custom", path: ["blocks"], message: "Manual calendar commits require at least one block" });
  }
});
const listMyWorkTasksArgs = z.object({
  q: z.string().trim().min(1).max(100).optional(),
  status: z.enum(["open", "all", "todo", "in_progress", "done", "cancelled"]).optional(),
  priority: taskPrioritySchema.optional(),
  source: z.enum(["personal", "team"]).optional(),
  overdue: z.boolean().optional(),
  limit: z.number().int().min(1).max(30).optional(),
}).strict().superRefine((value, ctx) => {
  if (value.overdue && value.status && value.status !== "open") {
    ctx.addIssue({ code: "custom", path: ["overdue"], message: "overdue can only be combined with the open status filter" });
  }
});
const listGoalsArgs = z.object({
  status: z.enum(["active", "paused", "completed", "abandoned"]).optional(),
  limit: z.number().int().min(1).max(30).optional(),
});
const listProjectsArgs = z.object({
  status: z.enum(["active", "archived"]).optional(),
  limit: z.number().int().min(1).max(30).optional(),
});
const projectTimelineArgs = z.object({ projectId: z.uuid(), from: instantSchema.optional(), to: instantSchema.optional() }).refine((value) => !value.from || !value.to || value.from < value.to, { message: "from must be earlier than to", path: ["to"] });
const listRoutinesArgs = z.object({ activeOnly: z.boolean().optional() });
const updateRoutineToolArgs = z.object({ routineId: z.string().uuid(), updates: updateRoutineSchema });
const deleteRoutineArgs = z.object({ routineId: z.string().uuid() });
const calendarArgs = z.object({
  from: instantSchema,
  to: instantSchema,
  limit: z.number().int().min(1).max(60).optional(),
}).refine((value) => value.to > value.from, { message: "to must be after from", path: ["to"] })
  .refine((value) => value.to.getTime() - value.from.getTime() <= 31 * 24 * 60 * 60 * 1000, {
    message: "The calendar range cannot exceed 31 days",
    path: ["to"],
  });
const focusInsightsArgs = z.object({ days: z.number().int().min(7).max(90).optional() });

const createTaskArgs = z.object({
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().max(2000).optional(),
  priority: taskPrioritySchema.optional(),
  startAt: instantSchema.optional(),
  dueAt: instantSchema.optional(),
  calendarBlock: z.object({ startsAt: instantSchema, endsAt: instantSchema }).strict().optional(),
  estimatedMinutes: z.number().int().min(1).max(1440).optional(),
  projectId: z.uuid().optional(),
  projectMilestoneId: z.uuid().optional(),
  goalId: z.uuid().optional(),
  milestoneId: z.uuid().optional(),
  assigneeId: z.uuid().optional(),
  parentTaskId: z.uuid().optional(),
  labelIds: z.array(z.uuid()).max(30).optional(),
  dependencyIds: z.array(z.uuid()).max(20).optional(),
}).superRefine((value, ctx) => {
  if (value.startAt && value.dueAt && value.startAt.getTime() >= value.dueAt.getTime()) {
    ctx.addIssue({ code: "custom", path: ["dueAt"], message: "Task end time must be later than its start time" });
  }
  if (value.calendarBlock) {
    if (value.calendarBlock.endsAt.getTime() <= value.calendarBlock.startsAt.getTime()) {
      ctx.addIssue({ code: "custom", path: ["calendarBlock", "endsAt"], message: "Calendar block end must be later than its start" });
    }
    if (value.startAt && value.startAt.getTime() !== value.calendarBlock.startsAt.getTime()) {
      ctx.addIssue({ code: "custom", path: ["calendarBlock", "startsAt"], message: "Calendar block must use the task start time" });
    }
    if (value.dueAt && value.dueAt.getTime() !== value.calendarBlock.endsAt.getTime()) {
      ctx.addIssue({ code: "custom", path: ["calendarBlock", "endsAt"], message: "Calendar block must use the task end time" });
    }
  }
});

const deleteTaskArgs = z.object({ taskId: z.uuid() }).strict();

const updateTaskArgs = z.object({
  taskId: z.uuid(),
  title: z.string().trim().min(1).max(120).optional(),
  status: taskStatusSchema.optional(),
  priority: taskPrioritySchema.optional(),
  startAt: instantSchema.nullable().optional(),
  dueAt: instantSchema.nullable().optional(),
  estimatedMinutes: z.number().int().min(1).max(1440).nullable().optional(),
  projectId: z.uuid().nullable().optional(),
  projectMilestoneId: z.uuid().nullable().optional(),
  assigneeId: z.uuid().nullable().optional(),
  parentTaskId: z.uuid().nullable().optional(),
  labelIds: z.array(z.uuid()).max(30).optional(),
  dependencyIds: z.array(z.uuid()).max(20).optional(),
});

const updateCalendarBlockArgs = z.object({
  blockId: z.uuid(),
  title: z.string().trim().min(1).max(160).optional(),
  startsAt: instantSchema.optional(),
  endsAt: instantSchema.optional(),
  targetDate: isoDateSchema.optional(),
  targetDay: z.enum(["today", "tomorrow", "day_after_tomorrow"]).optional(),
  status: z.enum(["planned", "completed", "missed", "cancelled"]).optional(),
}).strict().superRefine((value, ctx) => {
  const hasStart = value.startsAt !== undefined;
  const hasEnd = value.endsAt !== undefined;
  if (hasStart !== hasEnd) {
    ctx.addIssue({ code: "custom", path: [hasStart ? "endsAt" : "startsAt"], message: "startsAt and endsAt must be supplied together" });
  }
  if ((value.targetDate || value.targetDay) && (hasStart || hasEnd)) {
    ctx.addIssue({ code: "custom", path: ["targetDate"], message: "Use targetDate/targetDay to preserve the existing local clock range, or supply an explicit startsAt/endsAt range, not both" });
  }
  if (value.targetDate && value.targetDay) {
    ctx.addIssue({ code: "custom", path: ["targetDay"], message: "Supply targetDate or targetDay, not both" });
  }
  if (hasStart && hasEnd && value.endsAt!.getTime() <= value.startsAt!.getTime()) {
    ctx.addIssue({ code: "custom", path: ["endsAt"], message: "Calendar block end must be later than its start" });
  }
  if (!value.title && !hasStart && !value.targetDate && !value.targetDay && !value.status) {
    ctx.addIssue({ code: "custom", path: ["blockId"], message: "At least one calendar change is required" });
  }
});
const deleteCalendarBlockArgs = z.object({ blockId: z.uuid() }).strict();

function formatIsoDate(value: { year: number; month: number; day: number }): string {
  return `${value.year}-${String(value.month).padStart(2, "0")}-${String(value.day).padStart(2, "0")}`;
}

const updateProjectArgs = z.object({
  projectId: z.uuid(),
  name: z.string().trim().min(1).max(160).optional(),
  description: z.string().trim().max(5000).nullable().optional(),
  status: projectStatusSchema.optional(),
  priority: projectPrioritySchema.optional(),
  ownerId: z.uuid().nullable().optional(),
  color: z.string().trim().regex(/^#[0-9a-fA-F]{6}$|^(slate|red|orange|amber|green|teal|blue|indigo|violet|pink)$/).nullable().optional(),
  startAt: instantSchema.nullable().optional(),
  dueAt: instantSchema.nullable().optional(),
  position: z.number().int().min(0).max(1_000_000).optional(),
}).refine((value) => Object.keys(value).some((key) => key !== "projectId"), { message: "At least one project field is required" });

function plainTextToDocumentContent(body: string) {
  const paragraphs = body.split(/\n{2,}/).map((text) => text.trim()).filter(Boolean);
  return {
    type: "doc",
    content: paragraphs.map((text) => ({ type: "paragraph", content: [{ type: "text", text }] })),
  };
}

async function resolveAccessibleTaskWorkspaceId(userId: string, taskId: string): Promise<string> {
  const task = await prisma.task.findFirst({
    where: { id: taskId, workspace: { members: { some: { userId } } } },
    select: { workspaceId: true },
  });
  if (!task) throw AppError.notFound("Task");
  return task.workspaceId;
}

/**
 * Snapshot the task version into an approval row. Called inside the same
 * transaction that creates AiPendingAction so the proposal cannot be detached
 * from the version it was prepared against.
 */
export async function captureTaskVersionForAction(
  tx: Prisma.TransactionClient,
  userId: string,
  toolName: string,
  rawArgs: unknown,
): Promise<number | undefined> {
  if (toolName !== "update_task" && toolName !== "delete_task") return undefined;
  if (!rawArgs || typeof rawArgs !== "object" || Array.isArray(rawArgs)) {
    throw AppError.badRequest("Task action arguments are invalid.");
  }
  const taskId = (rawArgs as Record<string, unknown>).taskId;
  if (typeof taskId !== "string") throw AppError.badRequest("Task action requires a task identifier.");
  const task = await tx.task.findFirst({
    where: { id: taskId, workspace: { members: { some: { userId } } } },
    select: { version: true },
  });
  if (!task) throw AppError.notFound("Task");
  return task.version;
}

function taskMutationOptions(executionContext?: ToolExecutionContext) {
  if (!executionContext) return {};
  return {
    idempotencyKey: executionContext.idempotencyKey,
    ...(executionContext.expectedTaskVersion !== undefined
      ? { expectedVersion: executionContext.expectedTaskVersion }
      : {}),
    source: "ai",
  };
}

function extractDocumentText(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(extractDocumentText).filter(Boolean).join(" ");
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (typeof record.text === "string") return record.text;
    return Object.values(record).map(extractDocumentText).filter(Boolean).join(" ");
  }
  return "";
}

async function goalContextFor(userId: string, workspaceId?: string) {
  const selectedWorkspaceId = workspaceId ?? await getPersonalWorkspaceId(userId);
  return getWorkspaceAccess(userId, selectedWorkspaceId);
}

/** Resolve the server-verified workspace id for services that require one. */
async function workspaceIdFor(userId: string, workspaceId?: string): Promise<string> {
  return (await getWorkspaceAccess(userId, workspaceId)).id;
}

const TOOLS: Tool[] = [
  defineTool({
    name: "search_workspace",
    description: "Search the selected workspace by text query across tasks, projects, active documents and members. Use when the user mentions a name or title you must locate, or asks where something is. Returns matches with entity ids — pass a returned id to the matching detail or mutation tool (e.g. update_document, get_project_timeline) instead of guessing ids. For a focused task or document search, prefer list_tasks/search_documents.",
    mode: "read",
    schema: z.object({ query: z.string().trim().min(2).max(100), limit: z.number().int().min(1).max(20).optional() }),
    execute: async (userId, args, workspaceId) => searchWorkspace(userId, workspaceId ?? await getPersonalWorkspaceId(userId), { q: args.query, limit: args.limit ?? 8 }),
    summarize: (args) => `Search workspace for: ${args.query}`,
  }),
  defineTool({
    name: "get_team_analytics",
    description: "Read overview metrics, team capacity, or team intelligence for the selected workspace. Use intelligence for next-seven-day capacity forecast, unassigned task allocation suggestions (managers only), and non-ranking delivery signals.",
    mode: "read",
    schema: z.object({ view: z.enum(["overview", "capacity", "intelligence"]).default("overview") }),
    execute: async (userId, args, workspaceId) => {
      const selectedWorkspaceId = workspaceId ?? await getPersonalWorkspaceId(userId);
      if (args.view === "intelligence") {
        const intelligence = await getTeamIntelligence(userId, selectedWorkspaceId);
        return {
          ...intelligence,
          members: intelligence.members.map((member) => ({
            ...member,
            user: { id: member.user.id, name: member.user.name, timezone: member.user.timezone },
          })),
        };
      }
      if (args.view !== "capacity") return getWorkspaceOverview(userId, selectedWorkspaceId);
      const capacity = await getTeamCapacity(userId, selectedWorkspaceId);
      return {
        members: capacity.members.map((member) => ({
          ...member,
          user: { name: member.user.name, timezone: member.user.timezone },
        })),
        unassigned: capacity.unassigned,
      };
    },
    summarize: (args) => `Read workspace ${args.view} analytics`,
  }),
  defineTool({
    name: "search_documents",
    description: "Search active documents in the selected workspace by title. Returns document IDs and content snippets for grounded answers. Returns document ids and snippets — pass a document id to update_document.",
    mode: "read",
    schema: z.object({ query: z.string().trim().min(1).max(100), limit: z.number().int().min(1).max(20).optional() }),
    execute: async (userId, args, workspaceId) => {
      const selectedWorkspaceId = workspaceId ?? await getPersonalWorkspaceId(userId);
      const { items } = await listDocuments(userId, selectedWorkspaceId, { page: 1, pageSize: args.limit ?? 10, q: args.query, archived: false });
      const full = await Promise.all(items.map((item) => getDocument(userId, selectedWorkspaceId, item.id)));
      return full.map((doc) => ({ id: doc.id, title: doc.title, snippet: extractDocumentText(doc.content).slice(0, 1600), updatedAt: doc.updatedAt }));
    },
    summarize: (args) => `Search documents: ${args.query}`,
  }),
  defineTool({
    name: "create_document",
    description: "Propose creating a new document in the selected workspace (approval required; nothing is saved until the user approves). Use when the user asks you to write up notes, a brief or a document. Do not use for tasks or calendar blocks, or when the user only wants the text in chat. Returns the new documentId after execution.",
    mode: "write",
    schema: z.object({ title: z.string().trim().min(1).max(180), body: z.string().trim().min(1).max(20000) }),
    execute: async (userId, args, workspaceId) => {
      const selectedWorkspaceId = workspaceId ?? await getPersonalWorkspaceId(userId);
      const document = await createDocument(userId, selectedWorkspaceId, { title: args.title, content: plainTextToDocumentContent(args.body) });
      return { documentId: document.id, title: document.title };
    },
    summarize: (args) => `Create document: ${args.title}`,
  }),
  defineTool({
    name: "update_document",
    description: "Propose updating a document's title and/or body in the selected workspace (approval required). Use only with a documentId returned by search_documents/search_workspace or verified conversation state — never invent an id. To find the right document first, call search_documents.",
    mode: "write",
    schema: z.object({ documentId: z.uuid(), title: z.string().trim().min(1).max(180).optional(), body: z.string().trim().min(1).max(20000).optional() }).refine((value) => value.title !== undefined || value.body !== undefined),
    execute: async (userId, args, workspaceId) => {
      const selectedWorkspaceId = workspaceId ?? await getPersonalWorkspaceId(userId);
      const updated = await updateDocument(userId, selectedWorkspaceId, args.documentId, {
        ...(args.title !== undefined ? { title: args.title } : {}),
        ...(args.body !== undefined ? { content: plainTextToDocumentContent(args.body) } : {}),
      });
      return { documentId: updated.id, title: updated.title, updatedAt: updated.updatedAt };
    },
    summarize: (args) => `Update document: ${args.documentId}`,
  }),
  defineTool({
    name: "list_workspace_members",
    description: "List workspace members with IDs, names and roles, plus the total count. Supports a name query. Use this before assigning a task to a teammate; the server verifies the selected member ID. Pass a returned member id as assigneeId to create_task or update_task; never invent member ids.",
    mode: "read",
    schema: z.object({ limit: z.number().int().min(1).max(100).optional(), countOnly: z.boolean().optional(), query: z.string().trim().min(2).max(100).optional() }),
    execute: async (userId, args, workspaceId) => {
      const selectedWorkspaceId = workspaceId ?? await getPersonalWorkspaceId(userId);
      const allMembers = await listMembers(userId, selectedWorkspaceId);
      const members = args.query
        ? allMembers.filter((member) => normalizeDialogueText(member.name ?? "").includes(normalizeDialogueText(args.query!)))
        : allMembers;
      if (args.countOnly) return { total: members.length, items: [], sampleMayBeTruncated: false };
      const items = members.slice(0, args.limit ?? 50).map((member) => ({ id: member.id, name: member.name, role: member.role }));
      return { items, total: members.length, sampleMayBeTruncated: members.length > items.length };
    },
    summarize: () => "List workspace members",
  }),
  defineTool({
    name: "get_my_work_next_actions",
    description: "Read-only personal-work recommendation backed by the unified My Work deterministic planner. Use this for advice such as what the user should focus on, what to do first, or what work fits today. It considers unscheduled personal tasks plus tasks assigned to the user across accessible teams, deadlines, priorities, dependencies, the user's timezone and availability, existing internal and external calendar commitments, daily capacity, conservative duration calibration and linked-goal context. Returns current/upcoming calendar commitments separately from newly proposed feasible action blocks, including linked-goal context, remaining-capacity metrics and explicit reasons for tasks that do not fit. Treat existing commitments as already scheduled; do not describe proposed blocks as applied. This tool does not persist a proposal, create calendar blocks or change tasks. For a today-specific request use horizonDays=1; otherwise default to 7.",
    mode: "read",
    schema: nextActionsArgs,
    execute: async (userId, args) => getMyWorkNextActions(userId, { horizonDays: args.horizonDays ?? 7 }),
    summarize: (args) => `Recommend feasible next actions over ${args.horizonDays ?? 7} day(s)`,
  }),
  defineTool({
    name: "list_my_work_tasks",
    description: "List the authenticated user's work across ALL accessible workspaces: personal tasks plus team tasks assigned to this user. This is the canonical cross-workspace view for personal planning. It never includes other teammates' unassigned or privately owned tasks. Use this when the user asks about their own workload across teams. Returns ids, titles, status, priority, due dates and scheduled state across workspaces — pass task ids to propose_schedule, update_task or delete_task for the exact task.",
    mode: "read",
    schema: listMyWorkTasksArgs,
    summarize: () => "List my work across personal and team workspaces",
    execute: async (userId, args) => {
      const result = await listMyWorkItems(userId, {
        page: 1,
        pageSize: args.limit ?? 20,
        status: args.status ?? "open",
        sort: "dueAt",
        order: "asc",
        ...(args.q ? { q: args.q } : {}),
        ...(args.priority ? { priority: args.priority } : {}),
        ...(args.source ? { source: args.source } : {}),
        ...(args.overdue ? { overdue: true } : {}),
      });
      return {
        items: result.items.map((task) => ({
          id: task.id,
          title: task.title,
          status: task.status,
          priority: task.priority,
          dueAt: task.dueAt,
          estimatedMinutes: task.estimatedMinutes,
          source: task.source,
          workspace: { id: task.workspace.id, name: task.workspace.name, role: task.workspace.role },
          project: task.project ? { id: task.project.id, name: task.project.name } : null,
          dependencies: task.dependencies.map((dependency) => ({ id: dependency.id, title: dependency.title, status: dependency.status })),
          scheduledState: task.scheduledState,
          permissions: task.permissions,
        })),
        total: result.meta.total,
        sampleMayBeTruncated: result.meta.total > result.items.length,
      };
    },
  }),
  defineTool({
    name: "list_tasks",
    description: "Search or list tasks in the selected workspace. Use q to find a task by title or keywords before scheduling, updating or assigning it; optionally filter by status, priority or overdue state. Returns task ids, titles, status, priority, dates and assignee/project ids — reuse those ids with update_task, delete_task, propose_schedule or commit_schedule for the exact task instead of re-listing or guessing.",
    mode: "read",
    schema: listTasksArgs,
    summarize: () => "List tasks",
    execute: async (userId, args, workspaceId) => {
      const { items, meta } = await listTasks(userId, {
        page: 1,
        pageSize: args.limit ?? 20,
        sort: "dueAt",
        order: "asc",
        ...(args.q ? { q: args.q } : {}),
        ...(args.status ? { status: args.status } : {}),
        ...(args.priority ? { priority: args.priority } : {}),
        ...(args.overdue ? { overdue: true } : {}),
      }, workspaceId);
      return { items: items.map((t) => ({
        id: t.id,
        title: t.title,
        status: t.status,
        priority: t.priority,
        startAt: t.startAt,
        dueAt: t.dueAt,
        estimatedMinutes: t.estimatedMinutes,
        assignee: t.assignee ? { id: t.assignee.id, name: t.assignee.name } : null,
        project: t.project ? { id: t.project.id, name: t.project.name } : null,
      })), total: meta.total, sampleMayBeTruncated: meta.total > items.length };
    },
  }),
  defineTool({
    name: "list_goals",
    description: "Read goals in the selected workspace, including level, period, owner, deadlines, weighted Key Results, success criteria and linked task/milestone counts. Use this before advising on goal progress or choosing which goal to prioritize. Returns goal ids — pass a goal id to goal_intelligence or get_progress for deeper analysis. To change goal structure use create_goal/update_goal/delete_goal, add measurable sub-targets with create_key_result, and dated checkpoints with create_milestone.",
    mode: "read",
    schema: listGoalsArgs,
    summarize: () => "List goals",
    execute: async (userId, args, workspaceId) => {
      const selectedWorkspaceId = workspaceId ?? await getPersonalWorkspaceId(userId);
      const where = { workspaceId: selectedWorkspaceId, ...(args.status ? { status: args.status } : {}) };
      const findGoals = () => prisma.goal.findMany({
        where,
        orderBy: [{ deadline: "asc" }, { updatedAt: "desc" }],
        take: args.limit ?? 15,
        select: {
          id: true,
          title: true,
          description: true,
          successCriteria: true,
          blockers: true,
          status: true,
          startDate: true,
          deadline: true,
          level: true,
          period: true,
          ownerId: true,
          keyResults: { orderBy: { position: "asc" }, take: 20, select: { id: true, title: true, startValue: true, currentValue: true, targetValue: true, unit: true, direction: true, weight: true } },
          milestones: {
            orderBy: { position: "asc" },
            take: 12,
            select: { id: true, title: true, dueDate: true, status: true },
          },
          _count: { select: { tasks: true, milestones: true } },
        },
      });
      const [goals, total] = args.limit === 1
        ? await Promise.all([findGoals(), prisma.goal.count({ where })])
        : [await findGoals(), undefined];
      return {
        items: goals.map((goal) => ({ ...goal, deadline: goal.deadline?.toISOString() ?? null })),
        ...(total !== undefined ? { total } : {}),
        sampleMayBeTruncated: total !== undefined ? total > goals.length : goals.length === (args.limit ?? 15),
      };
    },
  }),
  defineTool({
    name: "list_projects",
    description: "Read projects in the selected workspace and their task counts. Use this before recommending work related to an existing project. Returns project ids — pass an id to get_project_timeline, or as projectId when creating or updating tasks.",
    mode: "read",
    schema: listProjectsArgs,
    summarize: () => "List projects",
    execute: async (userId, args, workspaceId) => {
      const selectedWorkspaceId = workspaceId ?? (await prisma.workspace.findFirstOrThrow({ where: { ownerId: userId, type: "personal" }, select: { id: true } })).id;
      const where = { workspaceId: selectedWorkspaceId, ...(args.status ? { status: args.status } : {}) };
      const findProjects = () => prisma.project.findMany({
        where,
        orderBy: { updatedAt: "desc" },
        take: args.limit ?? 15,
        select: {
          id: true,
          name: true,
          description: true,
          status: true,
          priority: true,
          dueAt: true,
          updatedAt: true,
          _count: { select: { tasks: true } },
        },
      });
      const [projects, total] = args.limit === 1
        ? await Promise.all([findProjects(), prisma.project.count({ where })])
        : [await findProjects(), undefined];
      return {
        items: projects,
        ...(total !== undefined ? { total } : {}),
        sampleMayBeTruncated: total !== undefined ? total > projects.length : projects.length === (args.limit ?? 15),
      };
    },
  }),
  defineTool({
    name: "get_project_timeline",
    description: "Read a project's milestones, tasks, dependencies, dates and completion progress in the selected workspace. Use this before making project delivery or sequencing recommendations. Requires a projectId from list_projects or search_workspace. Returns milestones, tasks, dependencies and progress for delivery/sequencing questions.",
    mode: "read",
    schema: projectTimelineArgs,
    summarize: (args) => `Read project timeline ${args.projectId}`,
    execute: async (userId, args, workspaceId) => {
      const selectedWorkspaceId = workspaceId ?? await getPersonalWorkspaceId(userId);
      return getProjectTimeline(userId, selectedWorkspaceId, args.projectId, { ...(args.from ? { from: args.from } : {}), ...(args.to ? { to: args.to } : {}) });
    },
  }),
  defineTool({
    name: "list_routines",
    description: "Read the user's recurring routines and habits, including frequency, time of day, and duration. Use this before suggesting changes to daily or weekly habits. Returns routine ids — pass an id to update_routine or delete_routine; never guess ids.",
    mode: "read",
    schema: listRoutinesArgs,
    summarize: () => "List routines",
    execute: async (userId, args) => {
      const routines = await prisma.routine.findMany({
        where: { userId, ...(args.activeOnly === false ? {} : { isActive: true }) },
        orderBy: [{ isActive: "desc" }, { updatedAt: "desc" }],
        take: 25,
        select: {
          id: true,
          title: true,
          description: true,
          frequency: true,
          interval: true,
          weekdays: true,
          dayOfMonth: true,
          timeOfDay: true,
          durationMinutes: true,
          isActive: true,
        },
      });
      return { items: routines, sampleMayBeTruncated: routines.length === 25 };
    },
  }),
  defineTool({
    name: "create_routine",
    description: "Create a recurring personal activity and generate its upcoming calendar occurrences. Use this for repeated study, exercise, focus, meals (breakfast, lunch or dinner), breaks or habit sessions across multiple days (for example every day this week). This is a recurring routine/calendar commitment, not a set of independent task records. The user must approve before it is created. Always use an exact user-grounded startDate, endDate, timeOfDay and durationMinutes; do not infer missing times or dates.",
    mode: "write",
    schema: createRoutineSchema,
    summarize: (args) => `Create recurring routine "${args.title}" (${args.frequency})`,
    execute: async (userId, args) => {
      const routine = await createRoutine(userId, args);
      return {
        routineId: routine.id,
        title: routine.title,
        frequency: routine.frequency,
        interval: routine.interval,
        weekdays: routine.weekdays,
        startDate: routine.startDate.toISOString().slice(0, 10),
        endDate: routine.endDate?.toISOString().slice(0, 10) ?? null,
        timeOfDay: routine.timeOfDay,
        durationMinutes: routine.durationMinutes,
        upcomingOccurrences: routine.upcomingOccurrences.map((item) => ({
          id: item.id,
          occurrenceDate: item.occurrenceDate.toISOString().slice(0, 10),
          startsAt: item.startsAt?.toISOString() ?? null,
          endsAt: item.endsAt?.toISOString() ?? null,
          status: item.status,
          calendarBlockId: item.scheduleBlock?.id ?? null,
          calendarConflict: item.calendarConflict,
        })),
      };
    },
  }),
  defineTool({
    name: "update_routine",
    description: "Update an existing recurring personal routine by its exact routineId. Schedule changes regenerate future planned occurrences and their calendar blocks; completed history is preserved. Use only a routineId returned by list_routines or verified conversation state. The user must approve the change.",
    mode: "write",
    schema: updateRoutineToolArgs,
    summarize: (args) => `Update recurring routine ${args.routineId}`,
    execute: async (userId, args) => {
      const routine = await updateRoutine(userId, args.routineId, args.updates);
      return {
        routineId: routine.id,
        title: routine.title,
        frequency: routine.frequency,
        interval: routine.interval,
        weekdays: routine.weekdays,
        startDate: routine.startDate.toISOString().slice(0, 10),
        endDate: routine.endDate?.toISOString().slice(0, 10) ?? null,
        timeOfDay: routine.timeOfDay,
        durationMinutes: routine.durationMinutes,
        upcomingOccurrences: routine.upcomingOccurrences.map((item) => ({
          id: item.id,
          occurrenceDate: item.occurrenceDate.toISOString().slice(0, 10),
          startsAt: item.startsAt?.toISOString() ?? null,
          endsAt: item.endsAt?.toISOString() ?? null,
          status: item.status,
          calendarBlockId: item.scheduleBlock?.id ?? null,
          calendarConflict: item.calendarConflict,
        })),
      };
    },
  }),
  defineTool({
    name: "delete_routine",
    description: "Archive an existing recurring personal routine by its exact routineId. This stops future occurrences and removes future planned calendar blocks while retaining historical occurrences. Never use a guessed or model-invented ID. The user must approve.",
    mode: "write",
    schema: deleteRoutineArgs,
    summarize: (args) => `Archive recurring routine ${args.routineId}`,
    execute: async (userId, args) => {
      const routine = await prisma.routine.findFirst({ where: { id: args.routineId, userId }, select: { title: true } });
      await archiveRoutine(userId, args.routineId);
      return { routineId: args.routineId, title: routine?.title ?? "Recurring routine", archived: true };
    },
  }),
  defineTool({
    name: "get_calendar",
    description: "Read schedule blocks and connected events in the selected workspace for a requested ISO-8601 time range. Use this for workspace-only meetings or events. For personal tasks or commitments across multiple workspaces, use get_my_work_calendar instead. Identify blocks by their returned id (and linked task id) before calling update_calendar_block, delete_calendar_block or commit_schedule.",
    mode: "read",
    schema: calendarArgs,
    summarize: () => "Check calendar",
    execute: async (userId, args, workspaceId) => {
      const selectedWorkspaceId = workspaceId ?? await getPersonalWorkspaceId(userId);
      const [blocks, externalEvents] = await Promise.all([
        prisma.scheduleBlock.findMany({
          where: {
            userId,
            workspaceId: selectedWorkspaceId,
            startsAt: { lt: args.to },
            endsAt: { gt: args.from },
            status: { in: ["planned", "completed"] },
          },
          orderBy: { startsAt: "asc" },
          take: args.limit ?? 40,
          select: {
            id: true, title: true, startsAt: true, endsAt: true, status: true,
            task: { select: { id: true, title: true, status: true } },
          },
        }),
        prisma.calendarExternalEvent.findMany({
          where: {
            connection: { userId, workspaceId: selectedWorkspaceId, status: "active" },
            status: { not: "cancelled" },
            startAt: { lt: args.to },
            endAt: { gt: args.from },
          },
          orderBy: { startAt: "asc" },
          take: args.limit ?? 40,
          select: { id: true, title: true, startAt: true, endAt: true, status: true, isAllDay: true, location: true, connection: { select: { provider: true, accountEmail: true } } },
        }),
      ]);
      const items = [
        ...blocks.map((block) => ({ kind: "schedule_block" as const, id: block.id, title: block.title, startsAt: block.startsAt.toISOString(), endsAt: block.endsAt.toISOString(), status: block.status, task: block.task })),
        ...externalEvents.map((event) => ({ kind: "external_event" as const, id: event.id, title: event.title, startsAt: event.startAt.toISOString(), endsAt: event.endAt.toISOString(), status: event.status, isAllDay: event.isAllDay, location: event.location, provider: event.connection.provider })),
      ].sort((a, b) => a.startsAt.localeCompare(b.startsAt)).slice(0, args.limit ?? 40);
      return { items, sampleMayBeTruncated: blocks.length + externalEvents.length >= (args.limit ?? 40) };
    },
  }),
  defineTool({
    name: "get_my_work_calendar",
    description: "Read the authenticated user's calendar across ALL personal and team workspaces, including every schedule block owned by the user and events from all active external calendar connections. Use this before proposing exact times for personal tasks or cross-workspace work; it prevents conflicts hidden in another workspace. Identify blocks by their returned id (and linked task id) before calling update_calendar_block, delete_calendar_block or commit_schedule.",
    mode: "read",
    schema: calendarArgs,
    summarize: () => "Check my work calendar across workspaces",
    execute: async (userId, args) => listMyWorkCalendar(userId, { from: args.from, to: args.to, ...(args.limit === undefined ? {} : { limit: args.limit }) }),
  }),
  defineTool({
    name: "get_focus_insights",
    description: "Analyze the current user's completed focus sessions in the selected workspace, including ratings, session lengths, distractions, and strongest time windows. Use this before recommending focus hours or session lengths. Use for questions about focus patterns, productive hours or session history — not for current tasks or calendar availability.",
    mode: "read",
    schema: focusInsightsArgs,
    summarize: () => "Review focus history",
    execute: async (userId, args, workspaceId) => {
      const days = args.days ?? 30;
      const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
      const selectedWorkspaceId = workspaceId ?? await getPersonalWorkspaceId(userId);
      const sessions = await prisma.focusSession.findMany({
        where: { userId, workspaceId: selectedWorkspaceId, mode: "focus", status: "completed", startedAt: { gte: since } },
        orderBy: { startedAt: "desc" },
        take: 150,
        select: { startedAt: true, elapsedSeconds: true, qualityRating: true, distractionCount: true },
      });
      const rated = sessions.filter((session) => session.qualityRating !== null);
      const average = (values: number[]) => values.length
        ? Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(2))
        : null;
      return {
        periodDays: days,
        completedSessionsInSample: sessions.length,
        ratedSessionsInSample: rated.length,
        sampleMayBeTruncated: sessions.length === 150,
        averageQualityRating: average(rated.map((session) => session.qualityRating ?? 0)),
        averageDurationMinutes: average(sessions.map((session) => session.elapsedSeconds / 60)),
        averageDistractions: average(sessions.map((session) => session.distractionCount)),
        recentSessions: sessions.slice(0, 20).map((session) => ({
          startedAt: session.startedAt.toISOString(),
          elapsedMinutes: Math.round(session.elapsedSeconds / 60),
          qualityRating: session.qualityRating,
          distractionCount: session.distractionCount,
        })),
      };
    },
  }),
  defineTool({
    name: "propose_goal_plan",
    description: "Prepare a reviewable goal plan draft in the selected workspace. Requires a user-stated future deadline or duration; never invent a deadline. It creates only a draft of measurable Key Results, milestones and suggested tasks. The actual goal/tasks are created only when the user approves apply_goal_plan with the returned draftId (or approves the draft in Planner). After the user applies the draft in Planner, its tasks become schedulable with propose_schedule/commit_schedule. Do not call again once a usable draft exists unless the user asks to regenerate or the constraints changed." ,
    mode: "read",
    schema: proposeGoalPlanArgs,
    summarize: (args) => `Prepare a reviewable plan for: ${args.goal.slice(0, 80)}`,
    execute: async (userId, args, workspaceId) => {
      const now = new Date();
      const selectedWorkspaceId = workspaceId ?? await getPersonalWorkspaceId(userId);
      const access = await getWorkspaceAccess(userId, selectedWorkspaceId);
      const today = formatIsoDate(localDate(now, access.timezone));
      const durationDays = args.targetDurationDays ?? (args.milestoneWeeks ? args.milestoneWeeks * 7
        : args.deadline ? Math.max(1, Math.round((Date.parse(args.deadline) - Date.parse(today)) / 86_400_000)) : null);
      if (!args.deadline && !durationDays) throw AppError.badRequest("Specify a deadline or duration before planning.");
      const deadline = args.deadline ?? formatIsoDate(addDays(localDate(now, access.timezone), durationDays!));
      const draft = await createGoalPlanDraft(userId, { ...args, deadline }, now, selectedWorkspaceId);
      const plan = draft.plan as Record<string, unknown> & { title?: string; keyResults?: unknown[]; milestones?: Array<{ tasks?: unknown[] }> };
      return {
        draftId: draft.id,
        goalContextId: args.goalContextId ?? null,
        status: draft.status,
        plan,
        title: plan.title,
        keyResults: plan.keyResults?.length ?? 0,
        milestones: plan.milestones?.length ?? 0,
        tasks: plan.milestones?.reduce((sum, milestone) => sum + (milestone.tasks?.length ?? 0), 0) ?? 0,
        warnings: draft.warnings,
        approval: "review_required",
        nextStep: "Review this draft in Planner. Applying it creates the goal, milestones and tasks; no calendar blocks are created until a separate schedule proposal is reviewed and approved.",
      };
    },
  }),
  defineTool({
    name: "goal_intelligence",
    description: "Analyze one goal using its weighted Key Results, deadline, milestones and linked work. Return evidence-based pacing requirements, measurable gaps and risks before recommending changes. Use this for questions about goal feasibility, risk, progress or what to do next. Requires a goalId from list_goals. Use before judging feasibility, risk or pacing of that goal.",
    mode: "read",
    schema: goalIntelligenceArgs,
    summarize: () => "Analyze goal feasibility and Key Result progress",
    execute: async (userId, args, workspaceId) => {
      const goal = await getGoal(userId, args.goalId, workspaceId);
      const now = new Date();
      const selectedWorkspaceId = workspaceId ?? await getPersonalWorkspaceId(userId);
      const timezone = (await getWorkspaceAccess(userId, selectedWorkspaceId)).timezone;
      const todayLocal = toLocalIsoDate(now, timezone);
      const deadlineLocal = goal.deadline ? toLocalIsoDate(goal.deadline, timezone) : null;
      const daysRemaining = deadlineLocal ? Math.max(0, Math.round((Date.parse(`${deadlineLocal}T00:00:00Z`) - Date.parse(`${todayLocal}T00:00:00Z`)) / 86_400_000)) : null;
      const weeksRemaining = daysRemaining === null ? null : Math.max(1 / 7, daysRemaining / 7);
      const percent = goal.progress?.percent ?? 0;
      const requiredWeeklyPoints = weeksRemaining === null ? null : Math.round(((100 - percent) / weeksRemaining) * 10) / 10;
      const keyResults = goal.keyResults.map((kr) => ({
        id: kr.id, title: kr.title, unit: kr.unit, direction: kr.direction,
        startValue: kr.startValue, currentValue: kr.currentValue, targetValue: kr.targetValue,
        progressPercent: kr.progressPercent, weight: kr.weight,
        remainingAmount: kr.direction === "increase" ? Math.max(0, kr.targetValue - kr.currentValue)
          : kr.direction === "decrease" ? Math.max(0, kr.currentValue - kr.targetValue)
            : Math.abs(kr.targetValue - kr.currentValue),
        dueDate: kr.dueDate,
      }));
      const riskFactors: string[] = [];
      if (!goal.deadline) riskFactors.push("No goal deadline is defined; schedule feasibility cannot be estimated.");
      if (keyResults.length === 0) riskFactors.push("No measurable Key Results exist; progress currently relies on task/milestone fallback.");
      if (goal.progress?.overdueTasks) riskFactors.push(`${goal.progress.overdueTasks} linked tasks are overdue.`);
      if (goal.progress?.health === "at_risk" || goal.progress?.health === "overdue") riskFactors.push(`Current goal health is ${goal.progress.health}.`);
      if (keyResults.some((kr) => kr.progressPercent < 50 && kr.dueDate && toLocalIsoDate(new Date(kr.dueDate), timezone) < todayLocal)) riskFactors.push("At least one Key Result is behind its own due date.");
      const recommendedActions = [
        ...(keyResults.length === 0 ? ["Define 2-5 measurable Key Results with baselines, targets and weights."] : []),
        ...(goal.progress?.overdueTasks ? ["Review overdue linked tasks and use the unified rescheduling proposal before adding new work."] : []),
        ...(goal.progress?.health === "at_risk" || goal.progress?.health === "overdue" ? ["Reassess remaining scope against available capacity and adjust milestones or deadline with owner approval."] : []),
        ...(goal.children.length === 0 ? ["Break the goal into subordinate outcomes or milestones where the scope is large."] : []),
      ];
      return {
        goal: { id: goal.id, title: goal.title, level: goal.level, period: goal.period, status: goal.status, startDate: goal.startDate, deadline: goal.deadline },
        progress: goal.progress,
        daysRemaining,
        requiredWeeklyProgressPoints: requiredWeeklyPoints,
        keyResults,
        milestoneSummary: { total: goal.milestones.length, completed: goal.milestones.filter((m) => m.status === "done").length },
        linkedProjects: goal.projectLinks.map((link) => link.project),
        childGoals: goal.children,
        riskFactors,
        recommendedActions,
        caveat: "Pacing is a transparent heuristic based on current progress and calendar days remaining, not a trained predictive model.",
      };
    },
  }),
  defineTool({
    name: "get_progress",
    description: "Read progress: with goalId (from list_goals) that goal's progress and health; without, an overview of goals/projects/tasks progress in the selected workspace. Use for 'how am I doing' questions; use goal_intelligence when the user asks specifically why a goal is at risk or whether it is feasible.",
    mode: "read",
    schema: progressArgs,
    summarize: () => "Read progress",
    execute: async (userId, args, workspaceId) => {
      if (args.goalId) {
        const goal = await getGoal(userId, args.goalId, workspaceId);
        return { title: goal.title, deadline: goal.deadline, level: goal.level, period: goal.period, progress: goal.progress, keyResults: goal.keyResults };
      }
      const dashboard = await getDashboard(userId, new Date(), workspaceId);
      return { tasks: dashboard.tasks, goals: dashboard.goals };
    },
  }),
  defineTool({
    name: "propose_schedule",
    description: "Planning operation (does not write calendar blocks): generate one unified My Work schedule across the user's personal workspace and every team workspace where they have a schedulable assigned task. It considers all existing calendar commitments and personal capacity, not only the currently selected workspace. If the user names one or more specific tasks, pass their exact IDs in taskIds; omit taskIds only when planning the whole workload. Returns a persisted proposalId (expires in 30 minutes), scenario comparison and exact proposed blocks. It does not create recovery blocks or change task ownership/status. To apply a scenario, call commit_schedule with proposalId and scenarioId; user approval is still required. Returns proposalId plus scenario options — apply the chosen scenario with commit_schedule(proposalId, scenarioId) after user approval.",
    mode: "read",
    schema: proposeScheduleArgs,
    summarize: () => "Generate a unified personal and team work schedule",
    execute: async (userId, args) => {
      const result = await proposeMyWorkSchedule(userId, {
        horizonDays: args.horizonDays ?? 14,
        ...(args.taskIds ? { taskIds: args.taskIds } : {}),
      });
      const recommended = result.proposal.scenarios.find((scenario) => scenario.id === result.proposal.recommendedScenarioId);
      return {
        proposalId: result.id,
        expiresAt: result.expiresAt.toISOString(),
        scopeSummary: result.proposal.scopeSummary,
        taskSummary: result.proposal.taskSummary,
        recommendedScenarioId: result.proposal.recommendedScenarioId,
        recommendationReason: result.proposal.recommendationReason,
        scenarioComparison: result.proposal.scenarios.map((scenario) => ({
          id: scenario.id,
          title: scenario.title,
          score: scenario.score,
          metrics: scenario.metrics,
          tradeoffs: scenario.tradeoffs,
        })),
        blocks: (recommended?.proposal.blocks ?? []).slice(0, 40).map((block) => ({
          taskId: block.taskId,
          title: block.title,
          startsAt: block.startsAt,
          endsAt: block.endsAt,
        })),
        unscheduled: recommended?.proposal.unscheduled ?? [],
        warnings: recommended?.proposal.warnings ?? [],
        safeguards: result.proposal.safeguards,
        personalization: result.proposal.personalization,
      };
    },
  }),
  defineTool({
    name: "propose_reschedule",
    description: "Planning operation (does not create or move calendar blocks): recover open work that has missed schedule blocks or passed deadlines across the user's personal workspace and every team workspace where they have a schedulable assigned task. It runs the existing calendar housekeeping sweep to mark elapsed planned blocks as missed, and reports how many block statuses were normalized. It uses the same unified planning snapshot, existing calendar commitments, deadlines, dependencies and personal capacity. Past deadlines are explicitly marked overdue; any proposed new slot is a recovery plan, not a claim that the original deadline can still be met. Optionally pass exact taskIds when the user named specific tasks and a grounded reason such as too_busy, unexpected_work, low_energy, dependency, unclear or other. Returns a persisted proposalId, task-level recovery actions and scenario comparison. It does not create recovery blocks or change task ownership/status. To apply a scenario, call commit_schedule with only proposalId and scenarioId; user approval is still required. Returns a recovery proposal (proposalId + scenarios) — apply with commit_schedule(proposalId, scenarioId) after user approval.",
    mode: "read",
    schema: proposeRescheduleArgs,
    summarize: () => "Prepare an adaptive recovery plan for missed work",
    execute: async (userId, args) => {
      const result = await proposeMyWorkReschedule(userId, {
        horizonDays: args.horizonDays ?? 14,
        ...(args.taskIds ? { taskIds: args.taskIds } : {}),
        ...(args.reason ? { reason: args.reason } : {}),
        ...(args.notes ? { notes: args.notes } : {}),
      });
      const recommended = result.proposal.scenarios.find((scenario) => scenario.id === result.proposal.recommendedScenarioId);
      return {
        proposalId: result.id,
        expiresAt: result.expiresAt.toISOString(),
        recommendedScenarioId: result.proposal.recommendedScenarioId,
        recommendationReason: result.proposal.recommendationReason,
        recoverySummary: result.proposal.rescheduling,
        scenarioComparison: result.proposal.scenarios.map((scenario) => ({
          id: scenario.id,
          title: scenario.title,
          score: scenario.score,
          metrics: scenario.metrics,
          tradeoffs: scenario.tradeoffs,
          recovery: scenario.rescheduling,
        })),
        blocks: (recommended?.proposal.blocks ?? []).slice(0, 40).map((block) => ({
          taskId: block.taskId,
          title: block.title,
          startsAt: block.startsAt,
          endsAt: block.endsAt,
        })),
        unscheduled: recommended?.proposal.unscheduled ?? [],
        warnings: recommended?.proposal.warnings ?? [],
        safeguards: result.proposal.safeguards,
      };
    },
  }),
  defineTool({
    name: "commit_schedule",
    description: "Prepare a calendar write for user approval. For a unified My Work proposal, pass only proposalId and scenarioId from propose_schedule or propose_reschedule; the server revalidates the original cross-workspace snapshot, permissions, availability, capacity and conflicts before creating blocks. For an explicitly requested exact task time, check get_my_work_calendar; task-linked blocks may target any personal task or team task assigned to the user across accessible workspaces. For standalone personal focus blocks such as study, exercise or breaks, check get_my_work_calendar and set workspaceTarget=personal. For a workspace/team meeting or event, check get_calendar and set workspaceTarget=selected. Manual standalone blocks default to the personal workspace unless selected is explicitly requested. This tool only creates a pending action; no calendar change occurs until user approval. For manual blocks, link existing work with its taskId instead of duplicating block titles.",
    mode: "write",
    schema: commitScheduleArgs,
    summarize: (args) => args.proposalId
      ? `Apply My Work schedule proposal (${args.scenarioId})`
      : `Add ${args.blocks?.length ?? 0} block${args.blocks?.length === 1 ? "" : "s"} to calendar`,
    execute: async (userId, args, workspaceId) => {
      if (args.proposalId) {
        const result = await commitMyWorkSchedulePlan(userId, args.proposalId, args.scenarioId!);
        return {
          proposalId: result.proposalId,
          scenarioId: result.scenarioId,
          count: result.blocks.length,
          summary: result.summary,
          blocks: result.blocks.map((block) => ({
            id: block.id,
            title: block.title,
            taskId: block.taskId,
            workspaceId: block.workspaceId,
            startsAt: block.startsAt.toISOString(),
            endsAt: block.endsAt.toISOString(),
            status: block.status,
          })),
        };
      }
      const manualOptions = {
        acceptedProposal: true,
        // Manual exact-time blocks are explicit user choices. Preserve that
        // choice outside default work hours while still enforcing conflicts,
        // future-time and daily-capacity policy.
        allowOutsideAvailability: true,
        ...(args.scenarioId ? { scenarioId: args.scenarioId } : {}),
      };
      const hasTaskLinkedBlocks = args.blocks!.some((block) => block.taskId);
      const manualWorkspaceId = args.workspaceTarget === "selected"
        ? workspaceId
        : args.workspaceTarget === "personal" || !hasTaskLinkedBlocks
          ? await getPersonalWorkspaceId(userId)
          : workspaceId;
      const created = args.scenarioId || !hasTaskLinkedBlocks
        ? await createBlocks(userId, args.blocks!, manualOptions, manualWorkspaceId)
        : await createMyWorkScheduleBlocks(userId, args.blocks!, workspaceId, new Date(), { allowOutsideAvailability: true });
      return {
        count: created.length,
        blocks: created.map((block) => ({
          id: block.id,
          title: block.title,
          taskId: block.taskId,
          workspaceId: block.workspaceId,
          startsAt: block.startsAt.toISOString(),
          endsAt: block.endsAt.toISOString(),
          status: block.status,
        })),
      };
    },
  }),
  defineTool({
    name: "create_task",
    description: "Create a task in the selected workspace from an explicit user request. Extract a concise actionable title from the user's wording. If the user supplies an exact start/end time range, set both startAt and dueAt to those instants in the user's timezone and treat the range as a calendar commitment: include calendarBlock with the same startsAt and endsAt. The server also enforces this normalization when the model omits calendarBlock, and creates the task plus linked calendar block atomically after one user approval. If the user supplies only a deadline (without a start/end range), set dueAt only and do not invent a calendar block. Include estimatedMinutes and priority only when the user provided enough information. Never invent missing dates, times, estimates, project IDs or assignees. The result is a pending action and requires user approval. If the task must also appear on the calendar at exact times, pass calendarBlock with the same instants instead of a separate commit_schedule call. Resolve assigneeId via list_workspace_members and projectId via list_projects — never invent ids.",
    mode: "write",
    schema: createTaskArgs,
    summarize: (args) => args.calendarBlock
      ? `Create task "${args.title}" and add it to the calendar`
      : `Create task "${args.title}"`,
    execute: async (userId, args, workspaceId, executionContext) => {
      const mutationOptions = taskMutationOptions(executionContext);
      const taskInput = {
        title: args.title,
        status: "todo" as const,
        priority: args.priority ?? "medium",
        energyRequirement: "medium" as const,
        focusRequirement: "medium" as const,
        splitAllowed: true,
        ...(args.description !== undefined ? { description: args.description } : {}),
        ...(args.startAt ? { startAt: args.startAt } : {}),
        ...(args.dueAt ? { dueAt: args.dueAt } : {}),
        ...(args.estimatedMinutes !== undefined ? { estimatedMinutes: args.estimatedMinutes } : {}),
        ...(args.projectId ? { projectId: args.projectId } : {}),
        ...(args.projectMilestoneId ? { projectMilestoneId: args.projectMilestoneId } : {}),
        ...(args.goalId ? { goalId: args.goalId } : {}),
        ...(args.milestoneId ? { milestoneId: args.milestoneId } : {}),
        ...(args.assigneeId ? { assigneeId: args.assigneeId } : {}),
        ...(args.parentTaskId ? { parentTaskId: args.parentTaskId } : {}),
        labelIds: args.labelIds ?? [],
        dependencyIds: args.dependencyIds ?? [],
      };
      if (args.calendarBlock) {
        const result = await createTaskWithSchedule(userId, taskInput, args.calendarBlock, workspaceId, mutationOptions);
        return {
          task: {
            id: result.task.id,
            title: result.task.title,
            status: result.task.status,
            priority: result.task.priority,
            startAt: result.task.startAt?.toISOString() ?? null,
            dueAt: result.task.dueAt?.toISOString() ?? null,
          },
          calendarBlock: {
            id: result.scheduleBlock.id,
            taskId: result.scheduleBlock.taskId,
            title: result.scheduleBlock.title,
            startsAt: result.scheduleBlock.startsAt.toISOString(),
            endsAt: result.scheduleBlock.endsAt.toISOString(),
            status: result.scheduleBlock.status,
          },
        };
      }
      const task = await createTask(userId, taskInput, workspaceId, mutationOptions);
      // Keep taskId for existing dialogue-state consumers and also return the
      // canonical task summary so clients can verify the exact persisted entity.
      return {
        taskId: task.id,
        task: {
          id: task.id,
          title: task.title,
          status: task.status,
          priority: task.priority,
          startAt: task.startAt?.toISOString() ?? null,
          dueAt: task.dueAt?.toISOString() ?? null,
        },
      };
    },
  }),
  defineTool({
    name: "update_calendar_block",
    description: "Prepare an approval-gated update or move for one existing INTERNAL NEXORA calendar block. First call get_my_work_calendar (or get_calendar for a workspace-only item) and use the exact returned schedule_block id; never use an external_event id. For a date-only move, supply targetDay (today, tomorrow, day_after_tomorrow) or targetDate (YYYY-MM-DD); the server preserves the block's local start/end clock times in the user's timezone. For a time change, supply both startsAt and endsAt as ISO instants. If the user says remove it from the calendar AND put/move it to another date, this is a MOVE: call update_calendar_block, not delete_calendar_block and not create a replacement. A linked task is retained; when its startAt/dueAt exactly mirrored the block, the server updates those fields in the same transaction. Requires user approval. Only internal blocks returned by get_my_work_calendar/get_calendar (kind schedule_block) can be changed here; external connected events are read-only — explain that instead of guessing.",
    mode: "write",
    schema: updateCalendarBlockArgs,
    summarize: (args) => `Update calendar block ${args.blockId}${args.targetDay ? ` to ${args.targetDay}` : args.targetDate ? ` to ${args.targetDate}` : ""}`,
    execute: async (userId, args, workspaceId) => {
      const selectedWorkspaceId = workspaceId ?? await getPersonalWorkspaceId(userId);
      const existing = await getBlock(userId, args.blockId, selectedWorkspaceId);
      const patch: {
        title?: string;
        startsAt?: Date;
        endsAt?: Date;
        status?: "planned" | "completed" | "missed" | "cancelled";
      } = {};
      if (args.title !== undefined) patch.title = args.title;
      if (args.status !== undefined) patch.status = args.status;
      if (args.startsAt && args.endsAt) {
        patch.startsAt = args.startsAt;
        patch.endsAt = args.endsAt;
      } else if (args.targetDate || args.targetDay) {
        const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { timezone: true } });
        const today = localDate(new Date(), user.timezone);
        const targetDate = args.targetDate ?? formatIsoDate(addDays(today, args.targetDay === "day_after_tomorrow" ? 2 : args.targetDay === "tomorrow" ? 1 : 0));
        const moved = moveLocalTimeRangeToDate(existing.startsAt, existing.endsAt, targetDate, user.timezone);
        patch.startsAt = moved.startsAt;
        patch.endsAt = moved.endsAt;
      }
      // A user explicitly moving an existing block has already chosen its
      // clock time. Preserve that choice across dates while still enforcing
      // future-time, overlap, dependency and daily-capacity safeguards.
      const updated = await updateBlock(userId, args.blockId, patch, selectedWorkspaceId, { allowOutsideAvailability: true });
      return {
        blockId: updated.id,
        title: updated.title,
        taskId: updated.taskId,
        startsAt: updated.startsAt.toISOString(),
        endsAt: updated.endsAt.toISOString(),
        status: updated.status,
        moved: updated.startsAt.getTime() !== existing.startsAt.getTime() || updated.endsAt.getTime() !== existing.endsAt.getTime(),
      };
    },
  }),
  defineTool({
    name: "delete_calendar_block",
    description: "Prepare deletion of one existing INTERNAL NEXORA calendar block only; this does not delete its linked task. First call get_my_work_calendar (or get_calendar for a workspace-only item), match the user's exact title/date/time and use the returned schedule_block id. Never use an external_event id. Deletion requires user approval. If the user asks to remove an item and move it to another date in the same request, use update_calendar_block instead of deletion. Only internal blocks returned by get_my_work_calendar/get_calendar (kind schedule_block) can be deleted here; external connected events are read-only.",
    mode: "write",
    schema: deleteCalendarBlockArgs,
    summarize: (args) => `Remove calendar block ${args.blockId}`,
    execute: async (userId, args, workspaceId) => {
      const selectedWorkspaceId = workspaceId ?? await getPersonalWorkspaceId(userId);
      const existing = await getBlock(userId, args.blockId, selectedWorkspaceId);
      await deleteBlock(userId, args.blockId, selectedWorkspaceId);
      return {
        blockId: existing.id,
        title: existing.title,
        taskId: existing.taskId,
        deleted: true,
      };
    },
  }),
  defineTool({
    name: "create_task_recurrence",
    description: "Propose making an existing task recur daily, weekly or monthly in its workspace (approval required). Resolve the exact taskId with list_tasks/list_my_work_tasks first — never guess ids. Do not use for personal habits such as daily study or exercise; those are create_routine, not task recurrences.",
    mode: "write",
    schema: z.object({ taskId: z.uuid(), recurrence: createTaskRecurrenceSchema }).strict(),
    summarize: (args) => `Create a ${args.recurrence.frequency} recurrence for task ${args.taskId}`,
    execute: async (userId, args, workspaceId) => {
      const selectedWorkspaceId = workspaceId ?? await getPersonalWorkspaceId(userId);
      const recurrence = await createTaskRecurrence(userId, selectedWorkspaceId, args.taskId, args.recurrence);
      return { recurrenceId: recurrence.id, taskId: args.taskId, nextRunAt: recurrence.nextRunAt.toISOString() };
    },
  }),
  defineTool({
    name: "delete_task",
    description: "Propose permanently deleting one task in a workspace the user can access. Use list_tasks for the selected workspace or list_my_work_tasks for the user's personal + assigned-team work to resolve the exact task ID. The server rechecks membership and rejects deletion if the task is a prerequisite for open tasks. Requires explicit user approval. Resolve the exact taskId with list_tasks/list_my_work_tasks first; if several tasks match, ask the user which one.",
    mode: "write",
    schema: deleteTaskArgs,
    summarize: (args) => `Delete task ${args.taskId}`,
    execute: async (userId, args, _workspaceId, executionContext) => {
      const taskWorkspaceId = await resolveAccessibleTaskWorkspaceId(userId, args.taskId);
      await deleteTask(userId, args.taskId, taskWorkspaceId, taskMutationOptions(executionContext));
      return { taskId: args.taskId, deleted: true };
    },
  }),
  defineTool({
    name: "update_task",
    description: "Propose changing a task's title, status, priority, schedule, project, assignee, parent, labels, or prerequisites in a workspace the user can access. Use list_tasks for the selected workspace or list_my_work_tasks for personal + assigned-team work; the server rechecks membership for the task ID. Requires user approval. Resolve the exact taskId with list_tasks/list_my_work_tasks first; if several tasks match, ask the user which one.",
    mode: "write",
    schema: updateTaskArgs,
    summarize: (args) => `Update task ${args.taskId}`,
    execute: async (userId, args, _workspaceId, executionContext) => {
      const { taskId, ...patch } = args;
      const taskWorkspaceId = await resolveAccessibleTaskWorkspaceId(userId, taskId);
      const task = await updateTask(userId, taskId, patch, taskWorkspaceId, taskMutationOptions(executionContext));
      return { taskId: task.id, status: task.status, version: task.version };
    },
  }),
  defineTool({
    name: "update_project",
    description: "Propose updating a project's details, priority, owner, dates, color, or archive status in the selected workspace. Requires user approval. Resolve the projectId with list_projects/search_workspace first — never guess ids.",
    mode: "write",
    schema: updateProjectArgs,
    summarize: (args) => `Update project ${args.projectId}`,
    execute: async (userId, args, workspaceId) => {
      const { projectId, ...patch } = args;
      const project = await updateProject(userId, projectId, patch, workspaceId);
      return { projectId: project.id, status: project.status };
    },
  }),
  defineTool({
    name: "create_project",
    description: "Propose creating a project in the selected workspace (approval required). Use when the user asks to create or start a project. Do not use for a task inside an existing project — use create_task with projectId from list_projects instead. Returns the new project id after execution.",
    mode: "write",
    schema: createProjectSchema,
    summarize: (args) => `Create project "${(args as { name: string }).name}"`,
    execute: async (userId, args, workspaceId) => {
      const project = await createProject(userId, args as z.output<typeof createProjectSchema>, workspaceId);
      return { projectId: project.id };
    },
  }),
  defineTool({
    name: "list_goal_plan_drafts",
    description: "List goal-plan and replan drafts (proposed plans not yet applied) with ids, kind, status and titles. Use when the user asks about a prepared plan draft or to find which draft to apply next; pass a returned draft id to apply_goal_plan. Drafts are created by propose_goal_plan and applied here or in Planner.",
    mode: "read",
    schema: z.object({ status: z.enum(["draft", "applied", "rejected"]).optional(), limit: z.number().int().min(1).max(20).optional() }).strict(),
    execute: async (userId, args) => {
      const { items, meta } = await listDrafts(userId, { status: args.status, page: 1, pageSize: args.limit ?? 10 });
      return {
        items: items.map((draft) => ({
          id: draft.id,
          kind: draft.kind,
          status: draft.status,
          goalId: draft.goalId,
          title: (draft.plan as { title?: string } | null)?.title ?? null,
          createdAt: draft.createdAt,
        })),
        total: meta.total,
      };
    },
    summarize: () => "List goal-plan drafts",
  }),
  defineTool({
    name: "apply_goal_plan",
    description: "Apply a goal-plan draft (approval required): creates the goal, its Key Results, milestones and tasks from the draft in the selected workspace. Omit draftId to apply the user's latest open goal-plan draft. Use after propose_goal_plan when the user wants the plan turned into a real goal and tasks; call list_goal_plan_drafts first to see the open drafts and their ids; scheduling those tasks into the calendar is a separate next step (propose_schedule/commit_schedule). Returns the created goalId and counts.",
    mode: "write",
    schema: z.object({ draftId: z.uuid().optional() }).strict(),
    execute: async (userId, args, workspaceId) => {
      const selectedWorkspaceId = workspaceId ?? await getPersonalWorkspaceId(userId);
      let draftId = args.draftId;
      if (!draftId) {
        const candidates = await prisma.aiDraft.findMany({
          where: { userId, kind: { in: ["goal_plan", "replan"] }, status: "draft" },
          orderBy: { createdAt: "desc" },
          take: 10,
          select: { id: true, input: true },
        });
        const match = candidates.find((draft) => {
          const input = draft.input as { workspaceId?: string } | null;
          return !input?.workspaceId || input.workspaceId === selectedWorkspaceId;
        });
        if (!match) throw AppError.badRequest("No open goal-plan draft to apply. Prepare one with propose_goal_plan first.");
        draftId = match.id;
      }
      const result = await applyDraft(userId, draftId);
      return { draftId, ...(result as Record<string, unknown>) };
    },
    summarize: () => "Apply the goal-plan draft (create goal, milestones and tasks)",
  }),
  defineTool({
    name: "list_pending_actions",
    description: "List approval-pending actions in the selected workspace (changes prepared earlier that wait for the user's go-ahead). Use when the user asks what is waiting, refers to an earlier prepared change ('that task you prepared'), or before approving/rejecting/editing one. Returns action ids, tool names, summaries and the exact stored arguments — pass an id to approve_pending_action (user explicitly confirmed) or reject_pending_action (user cancelled, or you will replace it with a corrected version built from these args).",
    mode: "read",
    schema: z.object({ status: z.enum(["pending", "executing", "executed", "rejected", "failed"]).optional(), limit: z.number().int().min(1).max(50).optional() }).strict(),
    execute: async (userId, args, workspaceId) => {
      const selectedWorkspaceId = workspaceId ?? await getPersonalWorkspaceId(userId);
      const rows = await prisma.aiPendingAction.findMany({
        where: { userId, workspaceId: selectedWorkspaceId, status: args.status ?? "pending" },
        orderBy: { createdAt: "desc" },
        take: args.limit ?? 20,
        select: { id: true, tool: true, status: true, args: true, createdAt: true },
      });
      return {
        items: rows.map((row) => {
          let summary = row.tool;
          try { summary = getTool(row.tool)?.summarize(row.args as never) ?? row.tool; } catch { summary = row.tool; }
          return { id: row.id, tool: row.tool, status: row.status, summary, args: row.args, createdAt: row.createdAt };
        }),
      };
    },
    summarize: () => "List actions waiting for approval",
  }),
  defineTool({
    name: "create_goal",
    description: "Propose creating a goal in the selected workspace (approval required). Use when the user asks to define/set a goal without necessarily wanting a full plan; for a milestone/task breakdown use propose_goal_plan instead. Copy deadline/startDate only from what the user stated — never invent dates. Returns the new goal id; pass it to create_key_result/create_milestone or goal_intelligence.",
    mode: "write",
    schema: createGoalSchema,
    execute: async (userId, args, workspaceId) => {
      const goal = await createGoal(userId, args, await goalContextFor(userId, workspaceId));
      return { goalId: goal.id, title: goal.title, status: goal.status };
    },
    summarize: (args) => `Create goal "${args.title}"`,
  }),
  defineTool({
    name: "update_goal",
    description: "Propose updating a goal's title, description, deadline, level, period, status or linked projects (approval required). Resolve goalId with list_goals/search_workspace first — never guess ids. Only send fields the user actually asked to change; pass deadline as YYYY-MM-DD only when the user stated it.",
    mode: "write",
    schema: z.object({ goalId: z.uuid(), updates: updateGoalSchema }).strict(),
    execute: async (userId, args, workspaceId) => {
      const goal = await updateGoal(userId, args.goalId, args.updates, await goalContextFor(userId, workspaceId));
      return { goalId: goal.id, title: goal.title, status: goal.status, deadline: goal.deadline };
    },
    summarize: (args) => `Update goal ${args.goalId}`,
  }),
  defineTool({
    name: "delete_goal",
    description: "Propose deleting a goal and its Key Results/milestones (approval required; this is destructive). Resolve goalId with list_goals first and confirm ambiguity with the user; never guess ids. Archiving/pausing is usually update_goal with status instead — ask or prefer that when the user only wants to pause.",
    mode: "write",
    schema: z.object({ goalId: z.uuid() }).strict(),
    execute: async (userId, args, workspaceId) => {
      await deleteGoal(userId, args.goalId, await goalContextFor(userId, workspaceId));
      return { goalId: args.goalId, deleted: true };
    },
    summarize: (args) => `Delete goal ${args.goalId}`,
  }),
  defineTool({
    name: "create_key_result",
    description: "Propose adding a measurable Key Result to a goal (approval required). Resolve goalId with list_goals first. A Key Result needs a unit, direction (increase/decrease/maintain), startValue and targetValue from the user's stated measure — do not invent metrics the user did not describe. Returns the new key result id; record progress with update_key_result_value and remove it with delete_key_result.",
    mode: "write",
    schema: z.object({ goalId: z.uuid(), keyResult: createKeyResultSchema }).strict(),
    execute: async (userId, args, workspaceId) => {
      const created = await createKeyResult(userId, args.goalId, args.keyResult, await goalContextFor(userId, workspaceId));
      return { keyResultId: created.id, goalId: args.goalId, title: created.title, currentValue: created.currentValue, targetValue: created.targetValue };
    },
    summarize: (args) => `Add Key Result "${args.keyResult.title}"`,
  }),
  defineTool({
    name: "update_key_result_value",
    description: "Propose recording new progress on a Key Result: sets its currentValue (with an optional note) and recomputes goal progress (approval required). Use when the user reports progress like 'this Key Result reached 40%'. Resolve goalId/keyResultId from list_goals first; never invent the current value.",
    mode: "write",
    schema: z.object({ goalId: z.uuid(), keyResultId: z.uuid(), currentValue: z.number().finite(), note: z.string().trim().max(1000).optional() }).strict(),
    execute: async (userId, args, workspaceId) => {
      const updated = await updateKeyResultValue(userId, args.goalId, args.keyResultId, { currentValue: args.currentValue, note: args.note }, await goalContextFor(userId, workspaceId));
      return { keyResultId: args.keyResultId, goalId: args.goalId, currentValue: updated.currentValue, progressPercent: (updated as { progressPercent?: number }).progressPercent ?? null };
    },
    summarize: (args) => `Update Key Result progress to ${args.currentValue}`,
  }),
  defineTool({
    name: "delete_key_result",
    description: "Propose removing a Key Result from a goal (approval required). Resolve goalId/keyResultId with list_goals first; ask when ambiguous and never guess ids.",
    mode: "write",
    schema: z.object({ goalId: z.uuid(), keyResultId: z.uuid() }).strict(),
    execute: async (userId, args, workspaceId) => {
      await deleteKeyResult(userId, args.goalId, args.keyResultId, await goalContextFor(userId, workspaceId));
      return { goalId: args.goalId, keyResultId: args.keyResultId, deleted: true };
    },
    summarize: (args) => `Delete Key Result ${args.keyResultId}`,
  }),
  defineTool({
    name: "create_milestone",
    description: "Propose adding a milestone to a goal (approval required). Resolve goalId with list_goals first. Use dueDate only when the user stated a date; milestones carry the goal's intermediate checkpoints, while tasks carry the actual work items.",
    mode: "write",
    schema: z.object({ goalId: z.uuid(), milestone: createMilestoneSchema }).strict(),
    execute: async (userId, args, workspaceId) => {
      const created = await createMilestone(userId, args.goalId, args.milestone, await goalContextFor(userId, workspaceId));
      return { milestoneId: created.id, goalId: args.goalId, title: created.title, dueDate: created.dueDate };
    },
    summarize: (args) => `Add milestone "${args.milestone.title}"`,
  }),
  defineTool({
    name: "update_milestone",
    description: "Propose updating a milestone's title, due date or status (approval required). Resolve goalId/milestoneId with list_goals first — list_goals returns milestone ids per goal. Only send fields the user asked to change.",
    mode: "write",
    schema: z.object({ goalId: z.uuid(), milestoneId: z.uuid(), updates: updateMilestoneSchema }).strict(),
    execute: async (userId, args, workspaceId) => {
      const updated = await updateMilestone(userId, args.goalId, args.milestoneId, args.updates, await goalContextFor(userId, workspaceId));
      return { milestoneId: args.milestoneId, goalId: args.goalId, title: updated.title, status: updated.status };
    },
    summarize: (args) => `Update milestone ${args.milestoneId}`,
  }),
  defineTool({
    name: "delete_milestone",
    description: "Propose removing a milestone from a goal (approval required). Resolve goalId/milestoneId with list_goals first; ask when ambiguous and never guess ids.",
    mode: "write",
    schema: z.object({ goalId: z.uuid(), milestoneId: z.uuid() }).strict(),
    execute: async (userId, args, workspaceId) => {
      await deleteMilestone(userId, args.goalId, args.milestoneId, await goalContextFor(userId, workspaceId));
      return { goalId: args.goalId, milestoneId: args.milestoneId, deleted: true };
    },
    summarize: (args) => `Delete milestone ${args.milestoneId}`,
  }),
  defineTool({
    name: "list_reminders",
    description: "List scheduled reminders in the selected workspace with due times and linked tasks. Use when the user asks what reminders exist or what is due soon; pass a task id to create_reminder to attach a new reminder to that task.",
    mode: "read",
    schema: z.object({ status: z.enum(["scheduled", "sent", "dismissed", "cancelled"]).optional(), limit: z.number().int().min(1).max(100).optional() }).strict(),
    execute: async (userId, args, workspaceId) => {
      const selectedWorkspaceId = workspaceId ?? await getPersonalWorkspaceId(userId);
      const items = await listReminders(userId, { status: args.status, limit: args.limit ?? 20 }, selectedWorkspaceId);
      return { items };
    },
    summarize: () => "List reminders",
  }),
  defineTool({
    name: "create_reminder",
    description: "Propose creating a reminder at an exact instant (approval required). Use when the user asks to be reminded ('یادم بنداز...') rather than to block calendar time; for a time block/activity use commit_schedule or create_routine. dueAt must be a full ISO instant derived from the user's stated date/time — ask one question when the time is missing instead of guessing. Optionally link a taskId resolved via list_tasks.",
    mode: "write",
    schema: createReminderSchema,
    execute: async (userId, args, workspaceId) => {
      const selectedWorkspaceId = workspaceId ?? await getPersonalWorkspaceId(userId);
      const reminder = await createReminder(userId, args, selectedWorkspaceId);
      return { reminderId: reminder.id, title: reminder.title, dueAt: reminder.dueAt, status: reminder.status };
    },
    summarize: (args) => `Create reminder "${args.title}"`,
  }),

  defineTool({
    name: "list_focus_sessions",
    description: "List the user's focus sessions in the selected workspace, newest first, with mode, planned minutes, elapsed time, status and any linked task. Use when the user asks about their focus/deep-work history or how much focused work they did. Returns session ids — pass one to update_focus_session to pause, resume, complete or rate it. For aggregate trends use get_focus_insights instead.",
    mode: "read",
    schema: z.object({ limit: z.number().int().min(1).max(100).optional() }).strict(),
    summarize: () => "List focus sessions",
    execute: async (userId, args, workspaceId) => {
      const selectedWorkspaceId = await workspaceIdFor(userId, workspaceId);
      const sessions = await listFocusSessions(userId, { limit: args.limit ?? 30 }, selectedWorkspaceId);
      return sessions.map((session) => ({
        id: session.id, title: session.title, mode: session.mode, status: session.status,
        plannedMinutes: session.plannedMinutes, startedAt: session.startedAt, endedAt: session.endedAt,
        task: session.task ? { id: session.task.id, title: session.task.title } : null,
      }));
    },
  }),

  defineTool({
    name: "create_focus_session",
    description: "Propose starting a timed focus session in the selected workspace (approval required). Use when the user asks to start a focus/deep-work session, possibly linked to a task. plannedMinutes comes from the user (never invent it); resolve taskId via list_my_work_tasks/list_tasks when a task is named. Returns the new session id — manage it afterwards with update_focus_session.",
    mode: "write",
    schema: createFocusSessionSchema,
    summarize: (args) => `Start focus session "${(args as { title: string }).title}"`,
    execute: async (userId, args, workspaceId) => {
      const session = await createFocusSession(userId, args as z.output<typeof createFocusSessionSchema>, workspaceId);
      return { focusSessionId: session.id, status: session.status };
    },
  }),

  defineTool({
    name: "update_focus_session",
    description: "Propose a focus-session action (approval required): pause, resume, complete, timer_elapsed, abandon, or rate (rating 1-5 with optional distractionCount). Use when the user asks to pause/finish/rate a focus session. Resolve the session id with list_focus_sessions first — never invent ids. Returns the updated session id and status.",
    mode: "write",
    schema: z.discriminatedUnion("action", [
      z.object({ sessionId: z.uuid(), action: z.literal("pause") }).strict(),
      z.object({ sessionId: z.uuid(), action: z.literal("resume") }).strict(),
      z.object({ sessionId: z.uuid(), action: z.literal("complete") }).strict(),
      z.object({ sessionId: z.uuid(), action: z.literal("timer_elapsed") }).strict(),
      z.object({ sessionId: z.uuid(), action: z.literal("abandon") }).strict(),
      z.object({ sessionId: z.uuid(), action: z.literal("rate"), rating: z.number().int().min(1).max(5), distractionCount: z.number().int().min(0).max(100).optional() }).strict(),
    ]),
    summarize: (args) => `Update focus session (${(args as { action: string }).action})`,
    execute: async (userId, args, workspaceId) => {
      const { sessionId, ...input } = args as { sessionId: string } & z.output<typeof updateFocusSessionSchema>;
      const selectedWorkspaceId = await workspaceIdFor(userId, workspaceId);
      const session = await updateFocusSession(userId, sessionId, input, selectedWorkspaceId);
      return { focusSessionId: session.id, status: session.status };
    },
  }),

  defineTool({
    name: "list_notifications",
    description: "List workspace notifications addressed to the user (newest first), optionally only unread ones, with the unread count. Use when the user asks what notifications/alerts they have or whether anything needs attention. Returns notification ids — pass one to mark_notification_read. This reads only; nothing is marked read by listing.",
    mode: "read",
    schema: z.object({ unreadOnly: z.boolean().optional(), page: z.number().int().min(1).optional(), pageSize: z.number().int().min(1).max(100).optional() }).strict(),
    summarize: () => "List notifications",
    execute: async (userId, args, workspaceId) => {
      const selectedWorkspaceId = await workspaceIdFor(userId, workspaceId);
      const result = await listNotifications(userId, selectedWorkspaceId, {
        unreadOnly: args.unreadOnly ?? false,
        page: args.page ?? 1,
        pageSize: args.pageSize ?? 20,
      });
      return { notifications: result.items, meta: result.meta };
    },
  }),

  defineTool({
    name: "mark_notification_read",
    description: "Propose marking one workspace notification as read (approval required). Use when the user asks to dismiss or mark a specific notification read. Resolve the notification id with list_notifications first — never invent ids. Returns the notification id; use mark_all_notifications_read when the user wants the whole inbox cleared.",
    mode: "write",
    schema: z.object({ notificationId: z.uuid() }).strict(),
    summarize: () => "Mark notification read",
    execute: async (userId, args, workspaceId) => {
      const selectedWorkspaceId = await workspaceIdFor(userId, workspaceId);
      const notification = await markNotificationRead(userId, selectedWorkspaceId, (args as { notificationId: string }).notificationId);
      return { notificationId: notification.id, readAt: notification.readAt };
    },
  }),

  defineTool({
    name: "mark_all_notifications_read",
    description: "Propose marking every workspace notification for the user as read (approval required). Use when the user asks to clear/mark all notifications. There is no per-item choice — every unread notification in the selected workspace is marked. Returns how many notifications were updated.",
    mode: "write",
    schema: z.object({}).strict(),
    summarize: () => "Mark all notifications read",
    execute: async (userId, _args, workspaceId) => {
      const selectedWorkspaceId = await workspaceIdFor(userId, workspaceId);
      const result = await markAllNotificationsRead(userId, selectedWorkspaceId);
      return result;
    },
  }),

  // v18.93: chat approval/cancellation is agent-driven. These write tools are
  // executed directly by the chat runtime's approval path (same locks/expiry/
  // audit as the Action Review buttons) and are never queued as pending
  // actions themselves; the registry execute is a backstop that must never run.
  defineTool({
    name: "approve_pending_action",
    description: "Approve and execute one pending action prepared earlier (identical execution to the Approve & apply button). Use ONLY when the user explicitly confirms in this conversation that a prepared change should go ahead (e.g. «تایید میدم، انجامش بده» or 'yes, apply it'). Resolve the exact actionId with list_pending_actions first — never guess ids; if several actions are pending and the user did not say which, name them and ask one question instead of approving. Returns the executed action with its result.",
    mode: "write",
    schema: z.object({ actionId: z.uuid() }).strict(),
    summarize: () => "Approve pending action",
    execute: async () => {
      throw AppError.unprocessable("approve_pending_action is executed by the chat runtime, not the approval queue.");
    },
  }),

  defineTool({
    name: "reject_pending_action",
    description: "Reject one pending prepared action so it will not be applied (identical to rejecting it in Action review). Use when the user cancels a prepared change, or when the user wants it changed: reject the outdated pending action, then prepare a corrected replacement with the proper create/update tool using the args from list_pending_actions. Resolve the exact actionId with list_pending_actions first — never guess ids.",
    mode: "write",
    schema: z.object({ actionId: z.uuid() }).strict(),
    summarize: () => "Reject pending action",
    execute: async () => {
      throw AppError.unprocessable("reject_pending_action is executed by the chat runtime, not the approval queue.");
    },
  }),
];

const BY_NAME = new Map(TOOLS.map((t) => [t.name, t]));

/** Full registry catalogs, exported so routing can offer tools by capability, not by guessing from wording. */
export const ALL_TOOL_NAMES: string[] = TOOLS.map((tool) => tool.name);
export const READ_TOOL_NAMES: string[] = TOOLS.filter((tool) => tool.mode === "read").map((tool) => tool.name);
export const WRITE_TOOL_NAMES: string[] = TOOLS.filter((tool) => tool.mode === "write").map((tool) => tool.name);

export function getTool(name: string): Tool | undefined {
  return BY_NAME.get(name);
}

const TOOL_DEFINITION_CACHE = new Map<string, ToolDefinition[]>();

/**
 * Build provider schemas only for the selected chat tools. Most ordinary chat
 * turns need no workspace tools at all; caching avoids repeat JSON-schema work
 * on every request without sharing mutable source schemas.
 */
export function toolDefinitions(names?: readonly string[]): ToolDefinition[] {
  const allowed = names ? new Set(names) : null;
  const selected = allowed ? TOOLS.filter((tool) => allowed.has(tool.name)) : TOOLS;
  const cacheKey = selected.map((tool) => tool.name).join(",");
  const cached = TOOL_DEFINITION_CACHE.get(cacheKey);
  if (cached) return cached;

  const definitions = selected.map((tool) => {
    const json = z.toJSONSchema(tool.schema, { io: "input", unrepresentable: "any" }) as Record<string, unknown>;
    delete json.$schema;
    return { name: tool.name, description: tool.description, inputSchema: json };
  });
  TOOL_DEFINITION_CACHE.set(cacheKey, definitions);
  return definitions;
}

