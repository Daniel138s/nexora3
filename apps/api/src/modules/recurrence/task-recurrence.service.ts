import { AppError } from "../../common/errors/app-error.js";
import { isValidTimezone } from "../../common/utils/time.js";
import { prisma } from "../../infrastructure/prisma.js";
import { getWorkspaceAccess } from "../workspaces/workspace-access.js";
import type { CreateTaskRecurrenceInput, UpdateTaskRecurrenceInput } from "./task-recurrence.schema.js";
import { nextTaskOccurrence } from "./task-recurrence.time.js";

function assertCanWrite(role: "owner" | "admin" | "member" | "guest") {
  if (role === "guest") throw new AppError("Guests cannot manage recurring tasks", 403, { code: "WORKSPACE_FORBIDDEN" });
}

export async function getTaskRecurrence(userId: string, workspaceId: string, taskId: string) {
  await getWorkspaceAccess(userId, workspaceId);
  const task = await prisma.task.findFirst({ where: { id: taskId, workspaceId }, select: { id: true } });
  if (!task) throw AppError.notFound("Task");
  return prisma.taskRecurrence.findUnique({
    where: { templateTaskId: taskId },
    include: { _count: { select: { occurrences: true } } },
  });
}

export async function createTaskRecurrence(userId: string, workspaceId: string, taskId: string, input: CreateTaskRecurrenceInput) {
  const access = await getWorkspaceAccess(userId, workspaceId);
  assertCanWrite(access.role);
  const task = await prisma.task.findFirst({
    where: { id: taskId, workspaceId },
    select: { id: true, status: true, assigneeId: true, projectId: true },
  });
  if (!task) throw AppError.notFound("Task");
  if (task.status === "cancelled") throw AppError.conflict("A cancelled task cannot be used as a recurrence template", "TASK_NOT_RECURRABLE");
  const existing = await prisma.taskRecurrence.findUnique({ where: { templateTaskId: taskId }, select: { id: true } });
  if (existing) throw AppError.conflict("This task already has a recurrence", "TASK_RECURRENCE_EXISTS");
  const timezone = input.timezone ?? access.timezone;
  if (!isValidTimezone(timezone)) throw AppError.badRequest("timezone must be a valid IANA timezone");
  const rule = {
    frequency: input.frequency,
    interval: input.interval,
    weekdays: input.weekdays,
    dayOfMonth: input.dayOfMonth ?? null,
    startDate: input.startDate,
    endDate: input.endDate ?? null,
  };
  const nextRunAt = nextTaskOccurrence(rule, input.localTime, timezone, new Date(Date.now() - 1));
  if (!nextRunAt) throw AppError.badRequest("The recurrence rule has no future occurrence");
  return prisma.$transaction(async (tx) => {
    const recurrence = await tx.taskRecurrence.create({
      data: {
        workspaceId,
        templateTaskId: taskId,
        createdById: userId,
        frequency: input.frequency,
        interval: input.interval,
        weekdays: input.weekdays,
        dayOfMonth: input.dayOfMonth ?? null,
        startDate: new Date(`${input.startDate}T00:00:00.000Z`),
        endDate: input.endDate ? new Date(`${input.endDate}T00:00:00.000Z`) : null,
        localTime: input.localTime,
        timezone,
        nextRunAt,
        maxOccurrences: input.maxOccurrences ?? null,
      },
      include: { _count: { select: { occurrences: true } } },
    });
    await tx.workspaceActivity.create({ data: { workspaceId, actorId: userId, action: "task.recurrence_created", entityType: "task", entityId: taskId, metadata: { recurrenceId: recurrence.id, frequency: input.frequency } } });
    return recurrence;
  });
}

export async function updateTaskRecurrence(userId: string, workspaceId: string, taskId: string, input: UpdateTaskRecurrenceInput) {
  const access = await getWorkspaceAccess(userId, workspaceId);
  assertCanWrite(access.role);
  const existing = await prisma.taskRecurrence.findFirst({ where: { templateTaskId: taskId, workspaceId } });
  if (!existing) throw AppError.notFound("Task recurrence");
  const nextRunAt = input.localTime !== undefined || input.isActive === true
    ? nextTaskOccurrence({
        frequency: existing.frequency,
        interval: existing.interval,
        weekdays: existing.weekdays,
        dayOfMonth: existing.dayOfMonth,
        startDate: existing.startDate.toISOString().slice(0, 10),
        endDate: existing.endDate?.toISOString().slice(0, 10) ?? null,
      }, input.localTime ?? existing.localTime, existing.timezone, new Date(Date.now() - 1))
    : undefined;
  if (input.isActive === true && !nextRunAt) throw AppError.badRequest("This recurrence has no future occurrence remaining");
  return prisma.$transaction(async (tx) => {
    const updated = await tx.taskRecurrence.update({
      where: { id: existing.id },
      data: {
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        ...(input.localTime !== undefined ? { localTime: input.localTime } : {}),
        ...(nextRunAt ? { nextRunAt } : {}),
        ...(input.isActive === false ? { lockedAt: null } : {}),
        lastError: null,
      },
      include: { _count: { select: { occurrences: true } } },
    });
    await tx.workspaceActivity.create({ data: { workspaceId, actorId: userId, action: "task.recurrence_updated", entityType: "task", entityId: taskId, metadata: { fields: Object.keys(input) } } });
    return updated;
  });
}

export async function deleteTaskRecurrence(userId: string, workspaceId: string, taskId: string) {
  const access = await getWorkspaceAccess(userId, workspaceId);
  assertCanWrite(access.role);
  const recurrence = await prisma.taskRecurrence.findFirst({ where: { templateTaskId: taskId, workspaceId }, select: { id: true } });
  if (!recurrence) throw AppError.notFound("Task recurrence");
  await prisma.$transaction(async (tx) => {
    await tx.taskRecurrence.delete({ where: { id: recurrence.id } });
    await tx.workspaceActivity.create({ data: { workspaceId, actorId: userId, action: "task.recurrence_deleted", entityType: "task", entityId: taskId } });
  });
  return { deleted: true };
}
