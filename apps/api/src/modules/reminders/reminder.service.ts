import { AppError } from "../../common/errors/app-error.js";
import { prisma, type Prisma } from "../../infrastructure/prisma.js";
import type { CreateReminderInput, ListRemindersQuery, UpdateReminderInput } from "./reminder.schema.js";
import { getWorkspaceAccess } from "../workspaces/workspace-access.js";

async function getReminder(userId: string, id: string, workspaceId: string) {
  const reminder = await prisma.reminder.findFirst({
    where: { id, userId, workspaceId },
    include: { task: { select: { id: true, title: true, status: true } } },
  });
  if (!reminder) throw AppError.notFound("Reminder");
  return reminder;
}

function toReminderDto<T extends { version: number }>(reminder: T) {
  const { version: _version, ...publicFields } = reminder;
  return publicFields;
}

async function clearQueuedPushDeliveries(tx: Prisma.TransactionClient, reminderId: string) {
  // A reminder transition and its queued delivery cleanup commit together.
  await tx.pushDelivery.deleteMany({
    where: { reminderId, status: { in: ["pending", "processing"] } },
  });
}

export async function listReminders(userId: string, query: ListRemindersQuery, workspaceId: string) {
  const reminders = await prisma.reminder.findMany({
    where: {
      userId,
      workspaceId,
      ...(query.status ? { status: query.status } : { status: { not: "cancelled" } }),
    },
    include: { task: { select: { id: true, title: true, status: true } } },
    orderBy: [{ dueAt: "asc" }, { createdAt: "desc" }],
    take: query.limit,
  });
  return reminders.map(toReminderDto);
}

/** Reminders that are due and have not yet been surfaced by a browser client. */
export async function listDueReminders(userId: string, workspaceId: string) {
  const reminders = await prisma.reminder.findMany({
    where: { userId, workspaceId, status: "scheduled", sentAt: null, dueAt: { lte: new Date() } },
    include: { task: { select: { id: true, title: true } } },
    orderBy: { dueAt: "asc" },
    take: 20,
  });
  return reminders.map(toReminderDto);
}

export async function createReminder(userId: string, input: CreateReminderInput, requestedWorkspaceId: string) {
  const workspace = await getWorkspaceAccess(userId, requestedWorkspaceId);
  if (workspace.role === "guest") throw new AppError("Guests cannot create reminders", 403, { code: "WORKSPACE_FORBIDDEN" });
  if (input.taskId) {
    const task = await prisma.task.findFirst({
      where: { id: input.taskId, workspaceId: workspace.id, ...(workspace.type === "team" ? { assigneeId: userId } : {}) },
      select: { id: true },
    });
    if (!task) throw AppError.badRequest("taskId must reference a task in the selected workspace assigned to you");
  }

  const reminder = await prisma.reminder.create({
    data: {
      userId,
      workspaceId: workspace.id,
      title: input.title,
      dueAt: input.dueAt,
      ...(input.message !== undefined ? { message: input.message } : {}),
      ...(input.taskId ? { taskId: input.taskId } : {}),
    },
    include: { task: { select: { id: true, title: true, status: true } } },
  });
  return toReminderDto(reminder);
}

export async function updateReminder(userId: string, id: string, input: UpdateReminderInput, workspaceId: string) {
  const workspace = await getWorkspaceAccess(userId, workspaceId);
  if (workspace.role === "guest") throw new AppError("Guests cannot update reminders in this workspace", 403, { code: "WORKSPACE_FORBIDDEN" });
  const existing = await getReminder(userId, id, workspaceId);
  if (existing.status === "cancelled" || existing.status === "dismissed") {
    throw AppError.conflict("This reminder is no longer active");
  }

  const now = new Date();
  if (input.action === "sent") {
    // Claim only a due, unsurfaced reminder. The conditional write makes the
    // browser and push worker race safe: only one path can claim the reminder.
    const claimed = await prisma.$transaction(async (tx) => {
      const result = await tx.reminder.updateMany({
        where: { id, userId, workspaceId, status: "scheduled", sentAt: null, dueAt: { lte: now }, version: existing.version },
        data: { status: "sent", sentAt: now, version: { increment: 1 } },
      });
      if (result.count !== 1) return false;
      await clearQueuedPushDeliveries(tx, id);
      return true;
    });
    if (!claimed) throw AppError.conflict("This reminder is not due yet, has already been surfaced, or is no longer active");
    return toReminderDto(await getReminder(userId, id, workspaceId));
  }

  const data: Prisma.ReminderUpdateManyMutationInput = input.action === "dismiss"
    ? { status: "dismissed" }
    : input.action === "snooze"
      ? { status: "scheduled", dueAt: new Date(now.getTime() + input.minutes * 60_000), sentAt: null }
      : { status: "scheduled", dueAt: input.dueAt, sentAt: null };

  const updated = await prisma.$transaction(async (tx) => {
    // Lock and re-read the row inside the transaction. This serializes competing
    // transitions even when both HTTP requests passed the initial read together.
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "Reminder"
      WHERE "id" = ${id}::uuid AND "userId" = ${userId}::uuid AND "workspaceId" = ${workspaceId}::uuid
      FOR UPDATE
    `;
    if (locked.length === 0) throw AppError.notFound("Reminder");
    const current = await tx.reminder.findFirst({ where: { id, userId, workspaceId } });
    if (!current) throw AppError.notFound("Reminder");
    if (current.version !== existing.version || current.status !== existing.status) {
      throw AppError.conflict("This reminder changed in another request. Refresh and try again.", "REMINDER_CHANGED");
    }
    const changed = await tx.reminder.updateMany({
      where: { id, userId, workspaceId, status: current.status, version: current.version },
      data: { ...data, version: { increment: 1 } },
    });
    if (changed.count !== 1) throw AppError.conflict("This reminder changed in another request. Refresh and try again.", "REMINDER_CHANGED");
    await clearQueuedPushDeliveries(tx, id);
    return tx.reminder.findFirstOrThrow({
      where: { id, userId, workspaceId },
      include: { task: { select: { id: true, title: true, status: true } } },
    });
  });
  return toReminderDto(updated);
}

export async function cancelReminder(userId: string, id: string, workspaceId: string) {
  const workspace = await getWorkspaceAccess(userId, workspaceId);
  if (workspace.role === "guest") throw new AppError("Guests cannot cancel reminders in this workspace", 403, { code: "WORKSPACE_FORBIDDEN" });
  const existing = await getReminder(userId, id, workspaceId);
  if (existing.status === "cancelled") return;

  await prisma.$transaction(async (tx) => {
    const changed = await tx.reminder.updateMany({
      where: { id, userId, workspaceId, status: existing.status, version: existing.version },
      data: { status: "cancelled", version: { increment: 1 } },
    });
    if (changed.count !== 1) throw AppError.conflict("This reminder changed in another request. Refresh and try again.", "REMINDER_CHANGED");
    await clearQueuedPushDeliveries(tx, id);
  });
}
