import { AppError } from "../../common/errors/app-error.js";
import { prisma, type Prisma } from "../../infrastructure/prisma.js";
import type { BehaviorEventInput } from "./behavior-event.schema.js";


export async function recordBehaviorEvent(userId: string, workspaceId: string, input: BehaviorEventInput) {
  if (input.subjectType === "task" && input.subjectId) {
    const owned = await prisma.task.findFirst({ where: { id: input.subjectId, workspaceId }, select: { id: true } });
    if (!owned) throw AppError.badRequest("subjectId does not reference one of your tasks");
  }
  if (input.subjectType === "schedule_block" && input.subjectId) {
    const owned = await prisma.scheduleBlock.findFirst({ where: { id: input.subjectId, userId, workspaceId }, select: { id: true } });
    if (!owned) throw AppError.badRequest("subjectId does not reference one of your schedule blocks");
  }

  if (input.idempotencyKey) {
    const existing = await prisma.behaviorEvent.findUnique({ where: { userId_idempotencyKey: { userId, idempotencyKey: input.idempotencyKey } } });
    if (existing) return existing;
  }
  try {
    return await prisma.behaviorEvent.create({
      data: {
        userId, eventType: input.eventType,
        ...(input.subjectType ? { subjectType: input.subjectType } : {}),
        ...(input.subjectId ? { subjectId: input.subjectId } : {}),
        ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}),
        ...(input.occurredAt ? { occurredAt: input.occurredAt } : {}),
        ...(input.metadata ? { metadata: input.metadata as Prisma.InputJsonObject } : {}),
      },
    });
  } catch (error) {
    if (input.idempotencyKey) {
      const existing = await prisma.behaviorEvent.findUnique({ where: { userId_idempotencyKey: { userId, idempotencyKey: input.idempotencyKey } } });
      if (existing) return existing;
    }
    throw error;
  }
}
