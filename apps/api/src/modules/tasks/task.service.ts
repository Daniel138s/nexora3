import { createHash } from "node:crypto";
import { AppError } from "../../common/errors/app-error.js";
import { lockUserMutation } from "../../common/utils/lock-user.js";
import { createsDependencyCycle } from "../adaptive/dependency-graph.js";
import { pageMeta } from "../../common/http/schemas.js";
import { prisma, type Prisma } from "../../infrastructure/prisma.js";
import { canTransition } from "./task-status.js";
import { assertPlanCapacity } from "../billing/entitlements.js";
import { getWorkspaceAccess } from "../workspaces/workspace-access.js";
import type { CreateTaskInput, ListTasksQuery, UpdateTaskInput } from "./task.schema.js";
import { enqueueWorkspaceEvent } from "../workflows/workspace-events.js";
import { enqueueScheduleTrigger } from "../schedule/schedule-trigger.service.js";
import { notifyTaskAssignee } from "./task-notifications.js";
import { assertScheduleBlocksWithinPolicy, assertTaskDependenciesScheduledBefore, loadSchedulePolicyContext } from "../schedule/schedule-policy.js";

type Refs = {
  projectId?: string | null | undefined;
  goalId?: string | null | undefined;
  milestoneId?: string | null | undefined;
  assigneeId?: string | null | undefined;
  parentTaskId?: string | null | undefined;
  projectMilestoneId?: string | null | undefined;
};

const taskInclude = {
  dependencies: { include: { dependsOn: { select: { id: true, title: true, status: true } } } },
  assignee: { select: { id: true, name: true, email: true } },
  project: { select: { id: true, name: true, color: true } },
  projectMilestone: { select: { id: true, name: true, status: true, dueAt: true } },
  recurrenceDefinition: { select: { id: true, isActive: true, frequency: true, interval: true, nextRunAt: true, localTime: true, timezone: true, generatedCount: true } },
  parentTask: { select: { id: true, title: true } },
  subtasks: { select: { id: true, title: true, status: true, priority: true, dueAt: true, position: true } },
  labels: { include: { label: true } },
  _count: { select: { comments: true, subtasks: true } },
} as const;

function activityJson(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value ?? null)) as Prisma.InputJsonValue;
}

function assertCanWrite(role: "owner" | "admin" | "member" | "guest") {
  if (role === "guest") throw new AppError("Guests have read-only access to tasks", 403, { code: "WORKSPACE_FORBIDDEN" });
}

async function assertRefsOwned(workspaceId: string, refs: Refs) {
  const workspace = await prisma.workspace.findUnique({ where: { id: workspaceId }, select: { type: true } });
  if (!workspace) throw AppError.notFound("Workspace");

  if (refs.projectId) {
    const project = await prisma.project.findFirst({ where: { id: refs.projectId, workspaceId }, select: { id: true } });
    if (!project) throw AppError.badRequest("projectId does not reference a project in the selected workspace");
  }
  if (refs.projectMilestoneId) {
    if (!refs.projectId) throw AppError.badRequest("projectMilestoneId requires a projectId");
    const milestone = await prisma.projectMilestone.findFirst({
      where: { id: refs.projectMilestoneId, workspaceId, projectId: refs.projectId },
      select: { id: true },
    });
    if (!milestone) throw AppError.badRequest("projectMilestoneId must reference a milestone in the selected project and workspace");
  }
  if (refs.assigneeId) {
    const member = await prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId: refs.assigneeId } },
      select: { userId: true },
    });
    if (!member) throw AppError.badRequest("assigneeId must reference a member of the selected workspace");
  }
  if (refs.parentTaskId) {
    const parent = await prisma.task.findFirst({ where: { id: refs.parentTaskId, workspaceId }, select: { id: true } });
    if (!parent) throw AppError.badRequest("parentTaskId must reference a task in the selected workspace");
  }
  if (refs.goalId) {
    const goal = await prisma.goal.findFirst({
      where: { id: refs.goalId, workspaceId },
      select: { id: true, level: true },
    });
    if (!goal) throw AppError.badRequest("goalId must reference a goal in the selected workspace");
    if (workspace.type === "personal" && goal.level !== "personal") {
      throw AppError.badRequest("A personal task can only reference a personal goal");
    }
    if (workspace.type === "team" && goal.level === "personal") {
      throw AppError.badRequest("A team task can only reference a team or organization goal");
    }
  }
  if (refs.milestoneId) {
    const milestone = await prisma.milestone.findFirst({
      where: { id: refs.milestoneId, goal: { workspaceId } },
      select: { goalId: true, goal: { select: { level: true } } },
    });
    if (!milestone) throw AppError.badRequest("milestoneId must reference a milestone in the selected workspace");
    if (workspace.type === "personal" && milestone.goal.level !== "personal") {
      throw AppError.badRequest("A personal task can only reference a milestone under a personal goal");
    }
    if (workspace.type === "team" && milestone.goal.level === "personal") {
      throw AppError.badRequest("A team task can only reference a milestone under a team or organization goal");
    }
    if (refs.goalId && refs.goalId !== milestone.goalId) {
      throw AppError.badRequest("milestoneId does not belong to the given goal");
    }
    return { goalId: milestone.goalId };
  }
  return { goalId: undefined as string | undefined };
}

type ValidatedTaskDependency = { id: string; title: string; status: string };

async function validateDependencySet(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  taskId: string,
  dependencyIds: string[],
): Promise<ValidatedTaskDependency[]> {
  const uniqueIds = [...new Set(dependencyIds)];
  if (uniqueIds.includes(taskId)) throw AppError.badRequest("A task cannot depend on itself");
  if (uniqueIds.length === 0) return [];

  const owned = await tx.task.findMany({
    where: { id: { in: uniqueIds }, workspaceId },
    select: { id: true, title: true, status: true },
  });
  if (owned.length !== uniqueIds.length) {
    throw AppError.badRequest("dependencyIds must reference tasks in the selected workspace");
  }

  const edges = await tx.taskDependency.findMany({
    where: { workspaceId },
    select: { taskId: true, dependsOnId: true },
  });
  if (createsDependencyCycle(taskId, uniqueIds, edges)) {
    throw AppError.unprocessable("These prerequisites would create a circular task dependency");
  }
  const ownedById = new Map(owned.map((dependency) => [dependency.id, dependency] as const));
  return uniqueIds.map((dependencyId) => ownedById.get(dependencyId)!);
}

async function validateParentChain(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  taskId: string | null,
  parentTaskId: string | null | undefined,
) {
  if (!parentTaskId) return;
  if (parentTaskId === taskId) throw AppError.badRequest("A task cannot be its own parent");
  let cursor: string | null = parentTaskId;
  let depth = 0;
  while (cursor) {
    if (cursor === taskId) throw AppError.unprocessable("Subtask hierarchy cannot contain a cycle");
    const parent: { parentTaskId: string | null } | null = await tx.task.findFirst({
      where: { id: cursor, workspaceId },
      select: { parentTaskId: true },
    });
    if (!parent) throw AppError.badRequest("parentTaskId must reference a task in the selected workspace");
    cursor = parent.parentTaskId;
    depth += 1;
    if (depth > 100) throw AppError.unprocessable("Subtask hierarchy exceeds the maximum supported depth");
  }
}

async function validateLabels(tx: Prisma.TransactionClient, workspaceId: string, labelIds: string[]) {
  const uniqueIds = [...new Set(labelIds)];
  if (uniqueIds.length === 0) return uniqueIds;
  const labels = await tx.workspaceLabel.findMany({ where: { id: { in: uniqueIds }, workspaceId }, select: { id: true } });
  if (labels.length !== uniqueIds.length) throw AppError.badRequest("labelIds must reference labels in the selected workspace");
  return uniqueIds;
}

type TaskWorkspace = Awaited<ReturnType<typeof getWorkspaceAccess>>;

async function createTaskInTransaction(
  tx: Prisma.TransactionClient,
  userId: string,
  workspace: TaskWorkspace,
  input: CreateTaskInput,
  goalId: string | undefined,
) {
  const mutationUsers = new Set<string>([workspace.ownerId, userId]);
  if (input.assigneeId) mutationUsers.add(input.assigneeId);
  for (const mutationUserId of [...mutationUsers].sort()) {
    await lockUserMutation(tx, mutationUserId);
  }
  if (input.status === "todo" || input.status === "in_progress") {
    const activeCount = await tx.task.count({ where: { workspace: { ownerId: workspace.ownerId }, status: { in: ["todo", "in_progress"] } } });
    await assertPlanCapacity(tx, workspace.ownerId, "activeTasks", activeCount);
  }
  if (input.parentTaskId) await validateParentChain(tx, workspace.id, null, input.parentTaskId);
  const labelIds = await validateLabels(tx, workspace.id, input.labelIds);

  const task = await tx.task.create({
    data: {
      workspaceId: workspace.id,
      userId,
      title: input.title,
      status: input.status,
      priority: input.priority,
      energyRequirement: input.energyRequirement,
      focusRequirement: input.focusRequirement,
      splitAllowed: input.splitAllowed,
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.startAt ? { startAt: input.startAt } : {}),
      ...(input.dueAt ? { dueAt: input.dueAt } : {}),
      deadlineType: input.deadlineType,
      ...(input.estimatedMinutes !== undefined ? { estimatedMinutes: input.estimatedMinutes } : {}),
      ...(input.position !== undefined ? { position: input.position } : {}),
      ...(input.projectId ? { projectId: input.projectId } : {}),
      ...(input.projectMilestoneId ? { projectMilestoneId: input.projectMilestoneId } : {}),
      ...(input.assigneeId ? { assigneeId: input.assigneeId } : {}),
      ...(input.parentTaskId ? { parentTaskId: input.parentTaskId } : {}),
      ...(goalId ? { goalId } : {}),
      ...(input.milestoneId ? { milestoneId: input.milestoneId } : {}),
      ...(input.status === "done" ? { completedAt: new Date() } : {}),
    },
  });

  const dependencies = await validateDependencySet(tx, workspace.id, task.id, input.dependencyIds);
  if (dependencies.length > 0) {
    await tx.taskDependency.createMany({
      data: dependencies.map(({ id: dependsOnId }) => ({ taskId: task.id, dependsOnId, workspaceId: workspace.id })),
    });
  }
  if (labelIds.length > 0) {
    await tx.taskLabel.createMany({ data: labelIds.map((labelId) => ({ taskId: task.id, labelId, workspaceId: workspace.id })) });
  }
  await tx.workspaceActivity.create({
    data: {
      workspaceId: workspace.id,
      actorId: userId,
      action: "task.created",
      entityType: "task",
      entityId: task.id,
      metadata: activityJson({ title: task.title, priority: task.priority }),
    },
  });
  await enqueueWorkspaceEvent(tx, {
    workspaceId: workspace.id, actorId: userId, eventType: "task.created", entityType: "task", entityId: task.id,
    payload: { taskId: task.id, title: task.title, status: task.status, priority: task.priority, assigneeId: task.assigneeId, projectId: task.projectId, dueAt: task.dueAt?.toISOString() ?? null, source: "api", workflowDepth: 0 },
  });
  const schedulingUserId = workspace.type === "personal" ? workspace.ownerId : task.assigneeId;
  if (schedulingUserId && (task.status === "todo" || task.status === "in_progress")) {
    await enqueueScheduleTrigger(tx, {
      userId: schedulingUserId,
      workspaceId: workspace.id,
      type: "task_created",
      ...(task.dueAt ? { scopeEnd: task.dueAt } : {}),
      payload: { taskId: task.id, workspaceType: workspace.type },
    });
  }
  await notifyTaskAssignee(tx, { workspaceId: workspace.id, actorId: userId, recipientId: task.assigneeId, taskId: task.id, taskTitle: task.title, projectId: task.projectId, type: "task_assigned" });

  // Keep the write transaction on scalar/single-row reads. Hydrating the full
  // relation graph here can make the PostgreSQL driver adapter issue multiple
  // relation queries concurrently on one interactive-transaction connection.
  return { task, dependencies };
}

function canonicalCommandValue(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(canonicalCommandValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value as Record<string, unknown>)
        .sort()
        .map((key) => [key, canonicalCommandValue((value as Record<string, unknown>)[key])]),
    );
  }
  return value;
}

// Serialize retries across API instances. The receipt and write commit together.
// Canonical hashing makes the same logical payload stable across object-key order
// and Date-vs-ISO serialization differences.
function taskCommand(workspaceId: string, userId: string, command: string, payload: unknown, options: TaskMutationOptions) {
  const idempotencyKey = options.idempotencyKey;
  const serializedPayload = JSON.stringify(canonicalCommandValue(payload));
  const legacySerializedPayload = JSON.stringify(payload);
  if (serializedPayload === undefined || legacySerializedPayload === undefined) {
    throw AppError.badRequest("Task command payload is not serializable.");
  }
  const digest = createHash("sha256").update(serializedPayload).digest("hex");
  // Preserve replay compatibility with receipts written before canonical
  // fingerprinting was introduced.
  const legacyDigest = createHash("sha256").update(legacySerializedPayload).digest("hex");
  async function replay(db: Prisma.TransactionClient) {
    if (!idempotencyKey) return;
    const row = await db.taskCommand.findUnique({ where: { workspaceId_idempotencyKey: { workspaceId, idempotencyKey } } });
    if (!row) return;
    if (row.userId !== userId || row.command !== command
      || (row.payload !== digest && row.payload !== legacyDigest)
      || row.status !== "completed" || !row.taskId) {
      throw AppError.conflict("Idempotency key already used", "IDEMPOTENCY_CONFLICT");
    }
    return row.taskId;
  }
  async function run(write: (tx: Prisma.TransactionClient) => Promise<string>) {
    return prisma.$transaction(async (tx) => {
      if (!idempotencyKey) return write(tx);
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${workspaceId + ':' + idempotencyKey}::text, 0))`;
      const previous = await replay(tx);
      if (previous) return previous;
      const taskId = await write(tx);
      await tx.taskCommand.create({ data: { workspaceId, userId, command, idempotencyKey, payload: digest, taskId, status: "completed" } });
      return taskId;
    });
  }
  return { replay, run };
}

export async function createTask(userId: string, input: CreateTaskInput, requestedWorkspaceId?: string, options: TaskMutationOptions = {}) {
  const workspace = await getWorkspaceAccess(userId, requestedWorkspaceId);
  assertCanWrite(workspace.role);
  const command = taskCommand(workspace.id, userId, "create", input, options);
  const replayed = await command.replay(prisma);
  if (replayed) return prisma.task.findUniqueOrThrow({ where: { id: replayed }, include: taskInclude });

  const implied = await assertRefsOwned(workspace.id, input);
  const goalId = input.goalId ?? implied.goalId;
  const created = await command.run(async (tx) => {
    const result = await createTaskInTransaction(tx, userId, workspace, input, goalId);
    return result.task.id;
  });
  return prisma.task.findUniqueOrThrow({ where: { id: created }, include: taskInclude });
}

/** Create a task and its linked calendar block atomically after one approval. */
export async function createTaskWithSchedule(
  userId: string,
  input: CreateTaskInput,
  block: { startsAt: Date; endsAt: Date },
  requestedWorkspaceId?: string,
  options: TaskMutationOptions = {},
) {
  const workspace = await getWorkspaceAccess(userId, requestedWorkspaceId);
  assertCanWrite(workspace.role);
  if (workspace.role === "guest") throw new AppError("Guests cannot schedule workspace tasks", 403, { code: "WORKSPACE_FORBIDDEN" });
  if (block.endsAt <= block.startsAt) throw AppError.badRequest("Calendar block end must be after its start");
  if (block.endsAt.getTime() - block.startsAt.getTime() > 12 * 60 * 60 * 1000) {
    throw AppError.badRequest("A calendar block cannot be longer than 12 hours");
  }
  if (workspace.type === "team" && input.assigneeId !== userId) {
    throw AppError.badRequest("A team task must be assigned to you before it can be scheduled");
  }
  if (input.startAt && input.startAt.getTime() !== block.startsAt.getTime()) {
    throw AppError.badRequest("Task startAt must match the linked calendar block start");
  }
  if (input.dueAt && input.dueAt.getTime() !== block.endsAt.getTime()) {
    throw AppError.badRequest("Task dueAt must match the linked calendar block end");
  }

  const scheduledInput: CreateTaskInput = { ...input, startAt: block.startsAt, dueAt: block.endsAt };
  const command = taskCommand(workspace.id, userId, "create_with_schedule", {
    input: scheduledInput,
    block,
  }, options);
  const loadResult = async (taskId: string) => {
    const [task, scheduleBlock] = await Promise.all([
      prisma.task.findFirst({ where: { id: taskId, workspaceId: workspace.id }, include: taskInclude }),
      prisma.scheduleBlock.findFirst({
        where: { taskId, workspaceId: workspace.id, userId },
        orderBy: { createdAt: "desc" },
      }),
    ]);
    if (!task || !scheduleBlock) {
      throw AppError.conflict("The original scheduled task result is no longer available.", "TASK_COMMAND_RESULT_MISSING");
    }
    return { task, scheduleBlock };
  };
  const replayed = await command.replay(prisma);
  if (replayed) return loadResult(replayed);

  const implied = await assertRefsOwned(workspace.id, scheduledInput);
  const goalId = scheduledInput.goalId ?? implied.goalId;
  const taskId = await command.run(async (tx) => {
    const now = new Date();
    const { task, dependencies } = await createTaskInTransaction(tx, userId, workspace, scheduledInput, goalId);

    const existingBlocks = await tx.scheduleBlock.findMany({
      where: {
        userId,
        status: { in: ["planned", "completed"] },
        startsAt: { lt: block.endsAt },
        endsAt: { gt: block.startsAt },
      },
      select: { id: true },
    });
    const externalEvents = await tx.calendarExternalEvent.findMany({
      where: {
        connection: { userId, status: "active" },
        status: { not: "cancelled" },
        startAt: { lt: block.endsAt },
        endAt: { gt: block.startsAt },
      },
      select: { id: true },
    });
    if (existingBlocks.length > 0 || externalEvents.length > 0) {
      throw new AppError("The selected time overlaps with an existing calendar commitment", 409, {
        code: "SCHEDULE_CONFLICT",
        details: [
          ...existingBlocks.map((item) => ({ field: "startsAt", message: `Overlaps block ${item.id}` })),
          ...externalEvents.map((item) => ({ field: "startsAt", message: `Overlaps external event ${item.id}` })),
        ],
      });
    }

    const dependencyIds = dependencies.map((dependency) => dependency.id);
    const existingDependencyBlocks = dependencyIds.length > 0
      ? await tx.scheduleBlock.findMany({
          where: { userId, taskId: { in: dependencyIds }, status: "planned", endsAt: { gt: now } },
          select: { taskId: true, endsAt: true },
        })
      : [];
    assertTaskDependenciesScheduledBefore(
      [{ taskId: task.id, startsAt: block.startsAt, endsAt: block.endsAt }],
      [{ id: task.id, title: task.title, dependencies }],
      existingDependencyBlocks,
    );

    const policyContext = await loadSchedulePolicyContext(tx, userId, [block], { now });
    // This is an exact time the user explicitly chose for a new personal/team task.
    // Keep conflict, future-time and daily-capacity checks, but don't reject an
    // explicit user choice merely because it falls outside the planner's default
    // working-hours window (for example, a Sunday study session).
    assertScheduleBlocksWithinPolicy([block], policyContext, now, { allowOutsideAvailability: true });

    await tx.scheduleBlock.create({
      data: {
        workspaceId: workspace.id,
        userId,
        taskId: task.id,
        title: task.title,
        startsAt: block.startsAt,
        endsAt: block.endsAt,
      },
    });
    return task.id;
  });

  // Load response data after commit. A replay resolves the same task and its
  // linked block instead of creating a second calendar commitment.
  return loadResult(taskId);
}

export async function listTasks(userId: string, query: ListTasksQuery, requestedWorkspaceId?: string) {
  const workspace = await getWorkspaceAccess(userId, requestedWorkspaceId);
  const where: Prisma.TaskWhereInput = { workspaceId: workspace.id };

  if (query.status) where.status = query.status;
  if (query.priority) where.priority = query.priority;
  if (query.projectId) where.projectId = query.projectId;
  if (query.goalId) where.goalId = query.goalId;
  if (query.milestoneId) where.milestoneId = query.milestoneId;
  if (query.assigneeId) where.assigneeId = query.assigneeId;
  if (query.parentTaskId === "root") where.parentTaskId = null;
  else if (query.parentTaskId) where.parentTaskId = query.parentTaskId;
  if (query.q) where.title = { contains: query.q, mode: "insensitive" };

  const due: Prisma.DateTimeNullableFilter = {};
  if (query.dueAfter) due.gte = query.dueAfter;
  if (query.dueBefore) due.lte = query.dueBefore;
  if (query.overdue) {
    due.lt = new Date();
    where.status = { in: ["todo", "in_progress"] };
  }
  if (Object.keys(due).length > 0) where.dueAt = due;

  const orderBy: Prisma.TaskOrderByWithRelationInput =
    query.sort === "dueAt"
      ? { dueAt: { sort: query.order, nulls: "last" } }
      : { [query.sort]: query.order };

  // Do not hydrate the nested task relation graph inside a Prisma batch
  // transaction. With the PostgreSQL driver adapter, relation loading can fan
  // out into multiple SQL statements; a batch transaction pins those statements
  // to one pg Client and may cause overlapping Client.query() calls.
  // These are independent read operations, so let the pool schedule them on
  // separate connections instead. A small count/list snapshot drift under
  // concurrent writes is acceptable for this paginated read endpoint.
  const [items, total] = await Promise.all([
    prisma.task.findMany({
      where,
      orderBy: [orderBy, { position: "asc" }, { id: "asc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      include: taskInclude,
    }),
    prisma.task.count({ where }),
  ]);
  return { items, meta: pageMeta(total, query) };
}

export async function getTask(userId: string, id: string, requestedWorkspaceId?: string) {
  const workspace = await getWorkspaceAccess(userId, requestedWorkspaceId);
  const task = await prisma.task.findFirst({ where: { id, workspaceId: workspace.id }, include: taskInclude });
  if (!task) throw AppError.notFound("Task");
  return task;
}

export type TaskMutationOptions = { expectedVersion?: number; idempotencyKey?: string; source?: string };
export async function updateTask(userId: string, id: string, input: UpdateTaskInput, requestedWorkspaceId?: string, options: TaskMutationOptions = {}) {
  const expectedVersion = options.expectedVersion ?? input.version;
  const { version: _ignoredVersion, ...cleanInput } = input as UpdateTaskInput & { version?: number };
  input = cleanInput;
  const workspace = await getWorkspaceAccess(userId, requestedWorkspaceId);
  assertCanWrite(workspace.role);
  const command = taskCommand(workspace.id, userId, "update", { id, input, expectedVersion }, options);
  if (await command.replay(prisma)) return getTask(userId, id, workspace.id);
  const existing = await prisma.task.findFirst({ where: { id, workspaceId: workspace.id } });
  if (!existing) throw AppError.notFound("Task");
  if (expectedVersion !== undefined && expectedVersion !== existing.version) {
    throw AppError.conflict("Refresh and retry", "TASK_VERSION_CONFLICT");
  }

  const nextStartAt = input.startAt !== undefined ? input.startAt : existing.startAt;
  const nextDueAt = input.dueAt !== undefined ? input.dueAt : existing.dueAt;
  if (nextStartAt && nextDueAt && nextStartAt.getTime() >= nextDueAt.getTime()) {
    throw AppError.badRequest("Task end time must be later than its start time");
  }

  if (input.status && !canTransition(existing.status, input.status)) {
    throw AppError.unprocessable(`Cannot change task status from ${existing.status} to ${input.status}`);
  }

  const nextRefs: Refs = {
    projectId: input.projectId !== undefined ? input.projectId : existing.projectId,
    goalId: input.goalId !== undefined ? input.goalId : existing.goalId,
    milestoneId: input.milestoneId !== undefined ? input.milestoneId : existing.milestoneId,
    assigneeId: input.assigneeId !== undefined ? input.assigneeId : existing.assigneeId,
    parentTaskId: input.parentTaskId !== undefined ? input.parentTaskId : existing.parentTaskId,
    projectMilestoneId: input.projectMilestoneId !== undefined ? input.projectMilestoneId : existing.projectMilestoneId,
  };

  const goalChanged = input.goalId !== undefined && input.goalId !== existing.goalId;
  const milestoneWasExplicitlyChanged = input.milestoneId !== undefined;
  if (goalChanged && !milestoneWasExplicitlyChanged) nextRefs.milestoneId = null;
  if (nextRefs.goalId === null && nextRefs.milestoneId) throw AppError.badRequest("A task cannot reference a milestone without its parent goal");

  const implied = await assertRefsOwned(workspace.id, nextRefs);
  const resolvedGoalId = nextRefs.goalId ?? implied.goalId ?? null;

  const data: Prisma.TaskUncheckedUpdateInput = {};
  if (input.title !== undefined) data.title = input.title;
  if (input.description !== undefined) data.description = input.description;
  if (input.priority !== undefined) data.priority = input.priority;
  if (input.startAt !== undefined) data.startAt = input.startAt;
  if (input.dueAt !== undefined) data.dueAt = input.dueAt;
  if (input.deadlineType !== undefined) data.deadlineType = input.deadlineType;
  if (input.estimatedMinutes !== undefined) data.estimatedMinutes = input.estimatedMinutes;
  if (input.position !== undefined) data.position = input.position;
  if (input.projectId !== undefined) data.projectId = nextRefs.projectId ?? null;
  if (input.projectMilestoneId !== undefined) data.projectMilestoneId = nextRefs.projectMilestoneId ?? null;
  if (input.assigneeId !== undefined) data.assigneeId = nextRefs.assigneeId ?? null;
  if (input.parentTaskId !== undefined) data.parentTaskId = nextRefs.parentTaskId ?? null;
  if (input.goalId !== undefined || (input.milestoneId !== undefined && implied.goalId) || goalChanged) data.goalId = resolvedGoalId;
  if (input.milestoneId !== undefined || (goalChanged && existing.milestoneId)) data.milestoneId = nextRefs.milestoneId ?? null;

  const finishing = input.status && ["done", "cancelled"].includes(input.status);
  const assigneeChanged = input.assigneeId !== undefined && nextRefs.assigneeId !== existing.assigneeId;
  const schedulingRelevantChanged =
    input.title !== undefined ||
    input.status !== undefined ||
    input.assigneeId !== undefined ||
    input.priority !== undefined ||
    input.startAt !== undefined ||
    input.dueAt !== undefined ||
    input.deadlineType !== undefined ||
    input.estimatedMinutes !== undefined ||
    input.energyRequirement !== undefined ||
    input.focusRequirement !== undefined ||
    input.splitAllowed !== undefined ||
    input.dependencyIds !== undefined;
  if (input.status !== undefined && input.status !== existing.status) {
    data.status = input.status;
    data.completedAt = input.status === "done" ? new Date() : null;
  }

  const updatedTaskId = await command.run(async (tx) => {
    const mutationUsers = new Set<string>([workspace.ownerId]);
    if (schedulingRelevantChanged) {
      if (existing.assigneeId) mutationUsers.add(existing.assigneeId);
      if (nextRefs.assigneeId) mutationUsers.add(nextRefs.assigneeId);
    }
    // Any mutation that changes the planning snapshot uses the assignee's
    // user lock. Unified schedule commits acquire the same lock before they
    // revalidate and write ScheduleBlocks.
    for (const mutationUserId of [...mutationUsers].sort()) {
      await lockUserMutation(tx, mutationUserId);
    }

    if (schedulingRelevantChanged) {
      const currentTask = await tx.task.findFirst({
        where: { id, workspaceId: workspace.id },
        select: { assigneeId: true },
      });
      if (!currentTask) throw AppError.notFound("Task");
      if (currentTask.assigneeId !== existing.assigneeId) {
        throw AppError.conflict("The task assignment changed while this update was being saved. Refresh and try again.", "TASK_ASSIGNMENT_CHANGED");
      }
    }

    if ((input.status === "todo" || input.status === "in_progress") && existing.status !== "todo" && existing.status !== "in_progress") {
      const activeCount = await tx.task.count({ where: { workspace: { ownerId: workspace.ownerId }, status: { in: ["todo", "in_progress"] } } });
      await assertPlanCapacity(tx, workspace.ownerId, "activeTasks", activeCount);
    }
    if (input.parentTaskId !== undefined) await validateParentChain(tx, workspace.id, id, nextRefs.parentTaskId ?? null);
    if (input.dependencyIds !== undefined) {
      const dependencies = await validateDependencySet(tx, workspace.id, id, input.dependencyIds);
      await tx.taskDependency.deleteMany({ where: { taskId: id, workspaceId: workspace.id } });
      if (dependencies.length > 0) {
        await tx.taskDependency.createMany({ data: dependencies.map(({ id: dependsOnId }) => ({ taskId: id, dependsOnId, workspaceId: workspace.id })) });
      }
    }
    if (input.labelIds !== undefined) {
      const labelIds = await validateLabels(tx, workspace.id, input.labelIds);
      await tx.taskLabel.deleteMany({ where: { taskId: id, workspaceId: workspace.id } });
      if (labelIds.length > 0) await tx.taskLabel.createMany({ data: labelIds.map((labelId) => ({ taskId: id, labelId, workspaceId: workspace.id })) });
    }
    if (input.energyRequirement !== undefined) data.energyRequirement = input.energyRequirement;
    if (input.focusRequirement !== undefined) data.focusRequirement = input.focusRequirement;
    if (input.splitAllowed !== undefined) data.splitAllowed = input.splitAllowed;

    const current = await tx.task.findFirst({ where: { id, workspaceId: workspace.id }, select: { version: true } });
    if (!current) throw AppError.notFound("Task");
    if (current.version !== existing.version) {
      throw new AppError("Task was modified concurrently. Refresh and retry.", 409, { code: "TASK_VERSION_CONFLICT" });
    }
    data.version = current.version + 1;
    const changed = await tx.task.updateMany({ where: { id, workspaceId: workspace.id, version: current.version }, data });
    if (changed.count !== 1) throw AppError.conflict("Refresh and retry", "TASK_VERSION_CONFLICT");
    const task = await tx.task.findFirstOrThrow({
      where: { id, workspaceId: workspace.id },
      select: { id: true, title: true, status: true, priority: true, assigneeId: true, projectId: true, dueAt: true },
    });

    if (input.dueAt !== undefined && input.dueAt?.getTime() !== existing.dueAt?.getTime()) {
      await tx.behaviorEvent.create({ data: { userId, eventType: "task_rescheduled", subjectType: "task", subjectId: id, metadata: { source: "task_update" } } });
    }
    if (input.priority !== undefined && input.priority !== existing.priority) {
      await tx.behaviorEvent.create({ data: { userId, eventType: "task_priority_changed", subjectType: "task", subjectId: id, metadata: { from: existing.priority, to: input.priority, source: "task_update" } } });
    }
    // A reassigned task must not leave the previous assignee's future focus
    // blocks in their personal calendar. Completed history is intentionally kept.
    if (finishing || assigneeChanged) {
      await tx.scheduleBlock.updateMany({
        where: { workspaceId: workspace.id, taskId: id, status: "planned", startsAt: { gt: new Date() } },
        data: { status: "cancelled", version: { increment: 1 } },
      });
    }
    if (finishing) {
      await tx.reminder.updateMany({ where: { workspaceId: workspace.id, taskId: id, status: "scheduled" }, data: { status: "cancelled" } });
    }
    await tx.workspaceActivity.create({
      data: { workspaceId: workspace.id, actorId: userId, action: "task.updated", entityType: "task", entityId: id, metadata: activityJson({ fields: Object.keys(input) }) },
    });
    await enqueueWorkspaceEvent(tx, {
      workspaceId: workspace.id, actorId: userId, eventType: "task.updated", entityType: "task", entityId: id,
      payload: { taskId: task.id, title: task.title, status: task.status, priority: task.priority, assigneeId: task.assigneeId, projectId: task.projectId, dueAt: task.dueAt?.toISOString() ?? null, source: "api", workflowDepth: 0 },
    });
    const triggerFields = [
      input.dueAt !== undefined && input.dueAt?.getTime() !== existing.dueAt?.getTime() ? "dueAt" : null,
      input.deadlineType !== undefined && input.deadlineType !== existing.deadlineType ? "deadlineType" : null,
      input.estimatedMinutes !== undefined && input.estimatedMinutes !== existing.estimatedMinutes ? "estimatedMinutes" : null,
      input.priority !== undefined && input.priority !== existing.priority ? "priority" : null,
      input.startAt !== undefined && input.startAt?.getTime() !== existing.startAt?.getTime() ? "startAt" : null,
      input.status !== undefined && input.status !== existing.status ? "status" : null,
      input.dependencyIds !== undefined ? "dependencies" : null,
    ].filter((field): field is string => field !== null);
    if (triggerFields.length > 0) {
      const targetUserIds = workspace.type === "personal"
        ? [workspace.ownerId]
        : [...new Set([existing.assigneeId, nextRefs.assigneeId].filter((value): value is string => Boolean(value)))].sort();
      for (const targetUserId of targetUserIds) {
        await enqueueScheduleTrigger(tx, {
          userId: targetUserId,
          workspaceId: workspace.id,
          type: "task_updated",
          ...(nextStartAt ? { scopeStart: nextStartAt } : {}),
          ...(nextDueAt ? { scopeEnd: nextDueAt } : {}),
          payload: { taskId: task.id, changedFields: triggerFields },
        });
      }
    }
    if (nextRefs.assigneeId && nextRefs.assigneeId !== existing.assigneeId) {
      await notifyTaskAssignee(tx, { workspaceId: workspace.id, actorId: userId, recipientId: nextRefs.assigneeId, taskId: task.id, taskTitle: task.title, projectId: task.projectId, type: "task_reassigned" });
    }
    return task.id;
  });
  return prisma.task.findFirstOrThrow({ where: { id: updatedTaskId, workspaceId: workspace.id }, include: taskInclude });
}

export async function deleteTask(userId: string, id: string, requestedWorkspaceId?: string, options: TaskMutationOptions = {}) {
  const workspace = await getWorkspaceAccess(userId, requestedWorkspaceId);
  assertCanWrite(workspace.role);
  const command = taskCommand(workspace.id, userId, "delete", { id, version: options.expectedVersion }, options);
  await command.run(async (tx) => {
    const existing = await tx.task.findFirst({ where: { id, workspaceId: workspace.id }, select: { id: true, assigneeId: true, version: true } });
    if (!existing) throw AppError.notFound("Task");
    const mutationUsers = new Set<string>([workspace.ownerId]);
    if (existing.assigneeId) mutationUsers.add(existing.assigneeId);
    for (const mutationUserId of [...mutationUsers].sort()) {
      await lockUserMutation(tx, mutationUserId);
    }
    const task = await tx.task.findFirst({ where: { id, workspaceId: workspace.id }, select: { id: true, assigneeId: true } });
    if (!task) throw AppError.notFound("Task");
    if (task.assigneeId !== existing.assigneeId) {
      throw AppError.conflict("The task assignment changed while this task was being deleted. Refresh and try again.", "TASK_ASSIGNMENT_CHANGED");
    }
    // Keep this transactional check scalar-only. Selecting task.title through
    // TaskDependency hydrates a related model inside the interactive transaction;
    // the pg adapter can fan that relation graph out over the same connection.
    // A relation filter compiles to a database-side EXISTS predicate without
    // loading a nested relation graph.
    const dependents = await tx.task.findMany({
      where: {
        workspaceId: workspace.id,
        status: { in: ["todo", "in_progress"] },
        dependencies: { some: { dependsOnId: id, workspaceId: workspace.id } },
      },
      select: { id: true, title: true },
    });
    if (dependents.length > 0) {
      const titles = dependents.map((item) => item.title).slice(0, 5);
      throw AppError.conflict(
        `This task is a prerequisite for ${dependents.length} open task(s): ${titles.join(", ")}. Update those dependencies before deleting it.`,
        "TASK_HAS_DEPENDENTS",
      );
    }
    await tx.scheduleBlock.deleteMany({ where: { workspaceId: workspace.id, taskId: id, status: "planned" } });
    const deleted = await tx.task.deleteMany({ where: { id, workspaceId: workspace.id, version: options.expectedVersion ?? existing.version } });
    if (!deleted.count) throw AppError.conflict("Refresh and retry", "TASK_VERSION_CONFLICT");
    await tx.workspaceActivity.create({ data: { workspaceId: workspace.id, actorId: userId, action: "task.deleted", entityType: "task", entityId: id } });
    return id;
  });
}
