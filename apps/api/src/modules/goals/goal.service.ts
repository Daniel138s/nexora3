import { AppError } from "../../common/errors/app-error.js";
import { pageMeta } from "../../common/http/schemas.js";
import { endOfLocalDay, startOfLocalDay } from "../../common/utils/time.js";
import { lockUserMutation } from "../../common/utils/lock-user.js";
import { assertPlanCapacity } from "../billing/entitlements.js";
import { prisma, type Prisma } from "../../infrastructure/prisma.js";
import { canManageWorkspace, getPersonalWorkspaceId, getWorkspaceAccess, type WorkspaceAccess } from "../workspaces/workspace-access.js";
import { aggregateKeyResultProgress, calculateKeyResultProgress, computeProgress, type GoalProgress } from "./goal-progress.js";
import type {
  CreateGoalInput, CreateKeyResultInput, CreateMilestoneInput, ListGoalsQuery,
  UpdateGoalInput, UpdateKeyResultInput, UpdateKeyResultValueInput, UpdateMilestoneInput,
} from "./goal.schema.js";

type GoalRow = Awaited<ReturnType<typeof prisma.goal.findFirstOrThrow>>;
type GoalContext = Pick<WorkspaceAccess, "id" | "type" | "role" | "timezone">;
const MAX_KEY_RESULTS_PER_GOAL = 10;

function canEdit(goal: { ownerId: string | null }, userId: string, context: GoalContext) {
  return canManageWorkspace(context.role) || goal.ownerId === userId;
}

function assertCanEdit(goal: { ownerId: string | null }, userId: string, context: GoalContext) {
  if (!canEdit(goal, userId, context)) throw new AppError("You do not have permission to modify this goal", 403);
}

function metricProgress(row: { startValue: number; currentValue: number; targetValue: number; direction: "increase" | "decrease" | "maintain" }) {
  return calculateKeyResultProgress(row);
}

async function validateOwner(workspaceId: string, ownerId: string) {
  const member = await prisma.workspaceMember.findFirst({ where: { workspaceId, userId: ownerId }, select: { userId: true } });
  if (!member) throw AppError.badRequest("Goal owner must be an active member of this workspace");
}

async function validateParent(workspaceId: string, parentGoalId: string | null | undefined, currentGoalId?: string) {
  if (!parentGoalId) return;
  if (parentGoalId === currentGoalId) throw AppError.badRequest("A goal cannot be its own parent");
  const parent = await prisma.goal.findFirst({ where: { id: parentGoalId, workspaceId }, select: { id: true, parentGoalId: true } });
  if (!parent) throw AppError.badRequest("Parent goal must belong to the same workspace");
  let cursor: string | null = parent.parentGoalId;
  let depth = 0;
  while (cursor && depth < 100) {
    if (cursor === currentGoalId) throw AppError.badRequest("Goal hierarchy cannot contain a cycle");
    const ancestor: { parentGoalId: string | null } | null = await prisma.goal.findFirst({ where: { id: cursor, workspaceId }, select: { parentGoalId: true } });
    cursor = ancestor?.parentGoalId ?? null;
    depth += 1;
  }
  if (depth >= 100) throw AppError.conflict("Goal hierarchy is too deep to validate safely");
}

async function validateProjects(workspaceId: string, projectIds: string[] | undefined) {
  if (!projectIds?.length) return;
  const uniqueIds = [...new Set(projectIds)];
  const count = await prisma.project.count({ where: { workspaceId, id: { in: uniqueIds } } });
  if (count !== uniqueIds.length) throw AppError.badRequest("Every linked project must belong to the same workspace");
}

/** Loads progress with bounded queries. Key Results take precedence over task counts when present. */
export async function loadProgress(
  goals: Pick<GoalRow, "id" | "status" | "createdAt" | "startDate" | "deadline">[],
  now = new Date(),
): Promise<Map<string, GoalProgress>> {
  const ids = goals.map((g) => g.id);
  const result = new Map<string, GoalProgress>();
  if (ids.length === 0) return result;

  const [taskGroups, overdueGroups, milestoneGroups, keyResults] = await Promise.all([
    prisma.task.groupBy({ by: ["goalId", "status"], where: { goalId: { in: ids } }, _count: { _all: true } }),
    prisma.task.groupBy({ by: ["goalId"], where: { goalId: { in: ids }, status: { in: ["todo", "in_progress"] }, dueAt: { lt: now } }, _count: { _all: true } }),
    prisma.milestone.groupBy({ by: ["goalId", "status"], where: { goalId: { in: ids } }, _count: { _all: true } }),
    prisma.keyResult.findMany({ where: { goalId: { in: ids } }, select: { goalId: true, startValue: true, currentValue: true, targetValue: true, direction: true, weight: true } }),
  ]);

  const taskStats = new Map<string, { total: number; done: number }>();
  for (const group of taskGroups) {
    if (!group.goalId || group.status === "cancelled") continue;
    const current = taskStats.get(group.goalId) ?? { total: 0, done: 0 };
    current.total += group._count._all;
    if (group.status === "done") current.done += group._count._all;
    taskStats.set(group.goalId, current);
  }
  const milestoneStats = new Map<string, { total: number; done: number }>();
  for (const group of milestoneGroups) {
    const current = milestoneStats.get(group.goalId) ?? { total: 0, done: 0 };
    current.total += group._count._all;
    if (group.status === "done") current.done += group._count._all;
    milestoneStats.set(group.goalId, current);
  }
  const overdueByGoal = new Map<string, number>();
  for (const group of overdueGroups) if (group.goalId) overdueByGoal.set(group.goalId, Number(group._count._all));
  const keyResultsByGoal = new Map<string, typeof keyResults>();
  for (const keyResult of keyResults) {
    const bucket = keyResultsByGoal.get(keyResult.goalId) ?? [];
    bucket.push(keyResult);
    keyResultsByGoal.set(keyResult.goalId, bucket);
  }

  for (const goal of goals) {
    const taskStat = taskStats.get(goal.id) ?? { total: 0, done: 0 };
    const milestoneStat = milestoneStats.get(goal.id) ?? { total: 0, done: 0 };
    const goalKrs = keyResultsByGoal.get(goal.id) ?? [];
    const aggregate = aggregateKeyResultProgress(goalKrs.map((item) => ({ progressPercent: metricProgress(item), weight: item.weight })));
    result.set(goal.id, computeProgress({
      status: goal.status, createdAt: goal.createdAt, startDate: goal.startDate, deadline: goal.deadline,
      tasksTotal: taskStat.total, tasksDone: taskStat.done,
      overdueTasks: overdueByGoal.get(goal.id) ?? 0,
      milestonesTotal: milestoneStat.total, milestonesDone: milestoneStat.done,
      keyResultsTotal: goalKrs.length,
      keyResultsAchieved: aggregate?.achieved ?? 0,
      keyResultsProgress: aggregate?.percent ?? null,
      now,
    }));
  }
  return result;
}

async function getGoalRow(id: string, workspaceId: string) {
  const goal = await prisma.goal.findFirst({ where: { id, workspaceId } });
  if (!goal) throw AppError.notFound("Goal");
  return goal;
}

export async function createGoal(userId: string, input: CreateGoalInput, context: GoalContext) {
  if (context.role === "guest") throw new AppError("Guests cannot create goals", 403);
  const timezone = context.timezone;
  if (input.startDate && input.deadline && input.startDate > input.deadline) throw AppError.badRequest("Goal start date cannot be after its deadline");
  const ownerId = input.ownerId ?? userId;
  if (ownerId !== userId && !canManageWorkspace(context.role)) throw new AppError("Only workspace owners and admins can assign a goal to another member", 403);
  await validateOwner(context.id, ownerId);
  await validateParent(context.id, input.parentGoalId);
  await validateProjects(context.id, input.projectIds);
  const level = input.level ?? (context.type === "team" ? "team" : "personal");
  if ((context.type === "personal" && level !== "personal") || (context.type === "team" && level === "personal")) {
    throw AppError.badRequest("Goal level must match the selected workspace type");
  }
  if (level === "organization" && !canManageWorkspace(context.role)) {
    throw new AppError("Only workspace owners and admins can create organization goals", 403);
  }
  const goal = await prisma.$transaction(async (tx) => {
    await lockUserMutation(tx, userId);
    const activeCount = await tx.goal.count({ where: { userId, workspaceId: context.id, status: "active" } });
    await assertPlanCapacity(tx, userId, "activeGoals", activeCount);
    const created = await tx.goal.create({
      data: {
        userId, workspaceId: context.id, ownerId,
        title: input.title,
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.successCriteria !== undefined ? { successCriteria: input.successCriteria } : {}),
        ...(input.blockers !== undefined ? { blockers: input.blockers } : {}),
        ...(input.deadline ? { deadline: endOfLocalDay(input.deadline, timezone) } : {}),
        ...(input.startDate ? { startDate: startOfLocalDay(input.startDate, timezone) } : {}),
        level,
        period: input.period ?? "custom",
        ...(input.parentGoalId ? { parentGoalId: input.parentGoalId } : {}),
        ...(input.projectIds?.length ? { projectLinks: { create: [...new Set(input.projectIds)].map((projectId) => ({ projectId })) } } : {}),
      },
    });
    await tx.auditLog.create({ data: { userId, action: "goal.created", entity: "Goal", entityId: created.id, metadata: { workspaceId: context.id, level: created.level, period: created.period } } });
    return created;
  });
  return getGoal(userId, goal.id, context.id);
}

export async function listGoals(_userId: string, query: ListGoalsQuery, context: GoalContext) {
  const where: Prisma.GoalWhereInput = {
    workspaceId: context.id,
    ...(query.status ? { status: query.status } : {}),
    ...(query.level ? { level: query.level } : {}),
    ...(query.period ? { period: query.period } : {}),
    ...(query.parentGoalId !== undefined ? { parentGoalId: query.parentGoalId } : {}),
  };
  const [goals, total] = await prisma.$transaction([
    prisma.goal.findMany({
      where,
      include: { _count: { select: { children: true, projectLinks: true, keyResults: true } } },
      orderBy: [{ deadline: "asc" }, { createdAt: "desc" }, { id: "asc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.goal.count({ where }),
  ]);
  const progress = await loadProgress(goals);
  return { items: goals.map((goal) => ({ ...goal, progress: progress.get(goal.id) })), meta: pageMeta(total, query) };
}

export async function getGoal(userId: string, id: string, workspaceId?: string) {
  const selectedWorkspaceId = workspaceId ?? await getPersonalWorkspaceId(userId);
  const access = await getWorkspaceAccess(userId, selectedWorkspaceId);
  const goal = await prisma.goal.findFirst({
    where: { id, workspaceId: selectedWorkspaceId },
    include: {
      milestones: { orderBy: [{ position: "asc" }, { createdAt: "asc" }] },
      keyResults: { orderBy: [{ position: "asc" }, { createdAt: "asc" }], include: { history: { orderBy: { createdAt: "desc" }, take: 12 } } },
      projectLinks: { include: { project: { select: { id: true, name: true, status: true, dueAt: true } } } },
      children: { select: { id: true, title: true, status: true, deadline: true, level: true, period: true } },
      progressHistory: { orderBy: { createdAt: "desc" }, take: 30, select: { id: true, progressPercent: true, source: true, note: true, createdAt: true } },
    },
  });
  if (!goal) throw AppError.notFound("Goal");
  const progress = await loadProgress([goal]);
  return {
    ...goal,
    keyResults: goal.keyResults.map((kr) => ({ ...kr, progressPercent: metricProgress(kr) })),
    progress: progress.get(goal.id),
    permissions: { canEdit: canManageWorkspace(access.role) || goal.ownerId === userId },
  };
}

export async function updateGoal(userId: string, id: string, input: UpdateGoalInput, context: GoalContext) {
  const existing = await getGoalRow(id, context.id);
  assertCanEdit(existing, userId, context);
  const timezone = context.timezone;
  const nextStartDate = input.startDate === undefined ? existing.startDate : input.startDate === null ? null : startOfLocalDay(input.startDate, timezone);
  const nextDeadline = input.deadline === undefined ? existing.deadline : input.deadline === null ? null : endOfLocalDay(input.deadline, timezone);
  if (nextStartDate && nextDeadline && nextStartDate.getTime() > nextDeadline.getTime()) throw AppError.badRequest("Goal start date cannot be after its deadline");
  if (input.ownerId !== undefined) {
    if (!canManageWorkspace(context.role)) throw new AppError("Only workspace owners and admins can reassign goal ownership", 403);
    await validateOwner(context.id, input.ownerId);
  }
  if (input.parentGoalId !== undefined) await validateParent(context.id, input.parentGoalId, id);
  if (input.projectIds !== undefined) await validateProjects(context.id, input.projectIds);
  if (input.level !== undefined && ((context.type === "personal" && input.level !== "personal") || (context.type === "team" && input.level === "personal"))) {
    throw AppError.badRequest("Goal level must match the selected workspace type");
  }
  if (input.level === "organization" && existing.level !== "organization" && !canManageWorkspace(context.role)) throw new AppError("Only workspace owners and admins can set organization goals", 403);

  const data: Prisma.GoalUpdateInput = {};
  if (input.title !== undefined) data.title = input.title;
  if (input.description !== undefined) data.description = input.description;
  if (input.successCriteria !== undefined) data.successCriteria = input.successCriteria;
  if (input.blockers !== undefined) data.blockers = input.blockers;
  if (input.deadline !== undefined) data.deadline = input.deadline === null ? null : endOfLocalDay(input.deadline, timezone);
  if (input.startDate !== undefined) data.startDate = input.startDate === null ? null : startOfLocalDay(input.startDate, timezone);
  if (input.level !== undefined) data.level = input.level;
  if (input.period !== undefined) data.period = input.period;
  if (input.ownerId !== undefined) data.owner = { connect: { id: input.ownerId } };
  if (input.parentGoalId !== undefined) data.parent = input.parentGoalId ? { connect: { id: input.parentGoalId } } : { disconnect: true };
  if (input.status !== undefined && input.status !== existing.status) {
    data.status = input.status;
    data.completedAt = input.status === "completed" ? new Date() : null;
  }

  await prisma.$transaction(async (tx) => {
    if (input.status === "active" && existing.status !== "active") {
      await lockUserMutation(tx, userId);
      const activeCount = await tx.goal.count({ where: { userId, workspaceId: context.id, status: "active" } });
      await assertPlanCapacity(tx, userId, "activeGoals", activeCount);
    }
    await tx.goal.update({ where: { id }, data });
    if (input.projectIds !== undefined) {
      await tx.goalProject.deleteMany({ where: { goalId: id } });
      if (input.projectIds.length) await tx.goalProject.createMany({ data: [...new Set(input.projectIds)].map((projectId) => ({ goalId: id, projectId })) });
    }
    await tx.auditLog.create({ data: { userId, action: "goal.updated", entity: "Goal", entityId: id, metadata: { changedFields: Object.keys(input) } } });
  });
  return getGoal(userId, id, context.id);
}

export async function deleteGoal(userId: string, id: string, context: GoalContext) {
  const existing = await getGoalRow(id, context.id);
  assertCanEdit(existing, userId, context);
  await prisma.$transaction(async (tx) => {
    await tx.goal.delete({ where: { id } });
    await tx.auditLog.create({ data: { userId, action: "goal.deleted", entity: "Goal", entityId: id, metadata: { workspaceId: context.id } } });
  });
}

// ---------- Key Results ----------

async function getEditableGoal(userId: string, goalId: string, context: GoalContext) {
  const goal = await getGoalRow(goalId, context.id);
  assertCanEdit(goal, userId, context);
  return goal;
}

async function snapshotGoalProgress(tx: Prisma.TransactionClient, goalId: string, userId: string, source: string, note?: string) {
  const results = await tx.keyResult.findMany({ where: { goalId }, select: { startValue: true, currentValue: true, targetValue: true, direction: true, weight: true } });
  const aggregate = aggregateKeyResultProgress(results.map((kr) => ({ progressPercent: metricProgress(kr), weight: kr.weight })));
  if (aggregate) {
    await tx.goalProgressHistory.create({ data: { goalId, progressPercent: aggregate.percent, source, createdById: userId, ...(note ? { note } : {}) } });
  }
}

export async function createKeyResult(userId: string, goalId: string, input: CreateKeyResultInput, context: GoalContext) {
  await getEditableGoal(userId, goalId, context);
  const existingCount = await prisma.keyResult.count({ where: { goalId } });
  if (existingCount >= MAX_KEY_RESULTS_PER_GOAL) throw AppError.conflict(`A goal can have at most ${MAX_KEY_RESULTS_PER_GOAL} Key Results`);
  const timezone = context.timezone;
  const position = input.position ?? ((await prisma.keyResult.aggregate({ where: { goalId }, _max: { position: true } }))._max.position ?? -1) + 1;
  const currentValue = input.currentValue ?? input.startValue;
  const result = await prisma.$transaction(async (tx) => {
    const created = await tx.keyResult.create({ data: {
      goalId, title: input.title, unit: input.unit, direction: input.direction,
      startValue: input.startValue, currentValue, targetValue: input.targetValue,
      weight: input.weight, position,
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.dueDate ? { dueDate: endOfLocalDay(input.dueDate, timezone) } : {}),
    } });
    await tx.keyResultHistory.create({ data: { keyResultId: created.id, value: currentValue, progressPercent: metricProgress(created), changedById: userId, note: "Initial value" } });
    await snapshotGoalProgress(tx, goalId, userId, "key_result_created");
    await tx.auditLog.create({ data: { userId, action: "goal.key_result.created", entity: "KeyResult", entityId: created.id, metadata: { goalId } } });
    return created;
  });
  return { ...result, progressPercent: metricProgress(result) };
}

export async function updateKeyResult(userId: string, goalId: string, keyResultId: string, input: UpdateKeyResultInput, context: GoalContext) {
  await getEditableGoal(userId, goalId, context);
  const existing = await prisma.keyResult.findFirst({ where: { id: keyResultId, goalId } });
  if (!existing) throw AppError.notFound("Key Result");
  const nextDirection = input.direction ?? existing.direction;
  const nextStartValue = input.startValue ?? existing.startValue;
  const nextTargetValue = input.targetValue ?? existing.targetValue;
  if (nextDirection === "increase" && nextTargetValue <= nextStartValue) throw AppError.badRequest("An increasing Key Result must have a target above its baseline");
  if (nextDirection === "decrease" && nextTargetValue >= nextStartValue) throw AppError.badRequest("A decreasing Key Result must have a target below its baseline");
  const timezone = context.timezone;
  const data: Prisma.KeyResultUpdateInput = {};
  for (const field of ["title", "description", "unit", "direction", "startValue", "currentValue", "targetValue", "weight", "position"] as const) {
    if (input[field] !== undefined) Object.assign(data, { [field]: input[field] });
  }
  if (input.dueDate !== undefined) data.dueDate = input.dueDate === null ? null : endOfLocalDay(input.dueDate, timezone);
  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.keyResult.update({ where: { id: keyResultId }, data });
    if (input.currentValue !== undefined || input.targetValue !== undefined || input.startValue !== undefined || input.direction !== undefined || input.weight !== undefined) {
      await tx.keyResultHistory.create({ data: { keyResultId, value: row.currentValue, progressPercent: metricProgress(row), changedById: userId, ...(input.note ? { note: input.note } : {}) } });
      await snapshotGoalProgress(tx, goalId, userId, "key_result_updated", input.note);
    }
    await tx.auditLog.create({ data: { userId, action: "goal.key_result.updated", entity: "KeyResult", entityId: keyResultId, metadata: { goalId, changedFields: Object.keys(input).filter((key) => key !== "note") } } });
    return row;
  });
  return { ...updated, progressPercent: metricProgress(updated) };
}

export async function updateKeyResultValue(userId: string, goalId: string, keyResultId: string, input: UpdateKeyResultValueInput, context: GoalContext) {
  await getEditableGoal(userId, goalId, context);
  const existing = await prisma.keyResult.findFirst({ where: { id: keyResultId, goalId } });
  if (!existing) throw AppError.notFound("Key Result");
  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.keyResult.update({ where: { id: keyResultId }, data: { currentValue: input.currentValue } });
    const progressPercent = metricProgress(row);
    await tx.keyResultHistory.create({ data: { keyResultId, value: row.currentValue, progressPercent, changedById: userId, ...(input.note ? { note: input.note } : {}) } });
    await snapshotGoalProgress(tx, goalId, userId, "key_result_progress", input.note);
    await tx.auditLog.create({ data: { userId, action: "goal.key_result.progress_updated", entity: "KeyResult", entityId: keyResultId, metadata: { goalId, currentValue: row.currentValue, progressPercent } } });
    return row;
  });
  return { ...updated, progressPercent: metricProgress(updated) };
}

export async function deleteKeyResult(userId: string, goalId: string, keyResultId: string, context: GoalContext) {
  await getEditableGoal(userId, goalId, context);
  const existing = await prisma.keyResult.findFirst({ where: { id: keyResultId, goalId }, select: { id: true } });
  if (!existing) throw AppError.notFound("Key Result");
  await prisma.$transaction(async (tx) => {
    await tx.keyResult.delete({ where: { id: keyResultId } });
    await snapshotGoalProgress(tx, goalId, userId, "key_result_deleted");
    await tx.auditLog.create({ data: { userId, action: "goal.key_result.deleted", entity: "KeyResult", entityId: keyResultId, metadata: { goalId } } });
  });
}

// ---------- Milestones ----------

async function assertGoalVisible(goalId: string, workspaceId: string) {
  await getGoalRow(goalId, workspaceId);
}

async function getMilestone(goalId: string, milestoneId: string, context: GoalContext) {
  await assertGoalVisible(goalId, context.id);
  const milestone = await prisma.milestone.findFirst({ where: { id: milestoneId, goalId } });
  if (!milestone) throw AppError.notFound("Milestone");
  return milestone;
}

export async function listMilestones(_userId: string, goalId: string, context: GoalContext) {
  await assertGoalVisible(goalId, context.id);
  return prisma.milestone.findMany({ where: { goalId }, orderBy: [{ position: "asc" }, { createdAt: "asc" }] });
}

export async function createMilestone(userId: string, goalId: string, input: CreateMilestoneInput, context: GoalContext) {
  await getEditableGoal(userId, goalId, context);
  const timezone = context.timezone;
  let position = input.position;
  if (position === undefined) {
    const last = await prisma.milestone.aggregate({ where: { goalId }, _max: { position: true } });
    position = (last._max.position ?? -1) + 1;
  }
  return prisma.milestone.create({ data: {
    goalId, title: input.title, position,
    ...(input.description !== undefined ? { description: input.description } : {}),
    ...(input.dueDate ? { dueDate: endOfLocalDay(input.dueDate, timezone) } : {}),
  } });
}

export async function updateMilestone(userId: string, goalId: string, milestoneId: string, input: UpdateMilestoneInput, context: GoalContext) {
  await getEditableGoal(userId, goalId, context);
  await getMilestone(goalId, milestoneId, context);
  const timezone = context.timezone;
  const data: Prisma.MilestoneUpdateInput = {};
  if (input.title !== undefined) data.title = input.title;
  if (input.description !== undefined) data.description = input.description;
  if (input.position !== undefined) data.position = input.position;
  if (input.status !== undefined) data.status = input.status;
  if (input.dueDate !== undefined) data.dueDate = input.dueDate === null ? null : endOfLocalDay(input.dueDate, timezone);
  return prisma.milestone.update({ where: { id: milestoneId }, data });
}

export async function deleteMilestone(userId: string, goalId: string, milestoneId: string, context: GoalContext) {
  await getEditableGoal(userId, goalId, context);
  await getMilestone(goalId, milestoneId, context);
  await prisma.milestone.delete({ where: { id: milestoneId } });
}
