import type { Prisma } from "../../infrastructure/prisma.js";
import { env } from "../../config/env.js";

const COALESCE_WINDOW_MS = env.SCHEDULE_REPLAN_DEBOUNCE_MS;
const MAX_COALESCED_EVENTS = 100;

export type ScheduleTriggerType =
  | "task_created"
  | "task_updated"
  | "task_overrun"
  | "block_missed"
  | "external_calendar_changed"
  | "availability_changed"
  | "focus_session_completed"
  | "manual_replan";

function minDate(left: Date | null | undefined, right: Date | null | undefined): Date | null {
  if (!left || !right) return null;
  return left.getTime() <= right.getTime() ? left : right;
}

function maxDate(left: Date | null | undefined, right: Date | null | undefined): Date | null {
  if (!left || !right) return null;
  return left.getTime() >= right.getTime() ? left : right;
}

function mergePayload(previous: Prisma.JsonValue, incoming: Record<string, unknown>): Prisma.InputJsonValue {
  const oldObject = previous && typeof previous === "object" && !Array.isArray(previous)
    ? previous as Prisma.JsonObject
    : {};
  const oldEvents = Array.isArray(oldObject.events)
    ? oldObject.events
    : [oldObject];
  const events = [...oldEvents, JSON.parse(JSON.stringify(incoming))].slice(-MAX_COALESCED_EVENTS);
  return JSON.parse(JSON.stringify({
    ...oldObject,
    ...incoming,
    events,
    coalescedCount: Number(oldObject.coalescedCount ?? 1) + 1,
  })) as Prisma.InputJsonValue;
}

/**
 * Persist the trigger in the caller's transaction. Repeated events of the same
 * user/workspace/type within the DB-backed debounce window update one pending
 * row; the caller must hold that user's mutation lock while enqueueing.
 */
export async function enqueueScheduleTrigger(
  tx: Prisma.TransactionClient,
  input: {
    userId: string;
    workspaceId: string;
    type: ScheduleTriggerType;
    scopeStart?: Date | null;
    scopeEnd?: Date | null;
    payload?: Record<string, unknown>;
  },
) {
  const now = new Date();
  const existing = await tx.scheduleTrigger.findFirst({
    where: {
      userId: input.userId,
      workspaceId: input.workspaceId,
      type: input.type,
      processedAt: null,
      createdAt: { gte: new Date(now.getTime() - COALESCE_WINDOW_MS) },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  if (existing) {
    return tx.scheduleTrigger.update({
      where: { id: existing.id },
      data: {
        createdAt: now,
        scopeStart: minDate(existing.scopeStart, input.scopeStart),
        scopeEnd: maxDate(existing.scopeEnd, input.scopeEnd),
        payload: mergePayload(existing.payload, input.payload ?? {}),
      },
    });
  }
  const payload = JSON.parse(JSON.stringify(input.payload ?? {})) as Prisma.InputJsonValue;
  return tx.scheduleTrigger.create({
    data: {
      userId: input.userId,
      workspaceId: input.workspaceId,
      type: input.type,
      scopeStart: input.scopeStart ?? null,
      scopeEnd: input.scopeEnd ?? null,
      payload,
    },
  });
}
