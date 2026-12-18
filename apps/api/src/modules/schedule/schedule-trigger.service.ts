import type { Prisma } from "../../infrastructure/prisma.js";

export type ScheduleTriggerType =
  | "task_created"
  | "task_updated"
  | "task_overrun"
  | "block_missed"
  | "external_calendar_changed"
  | "availability_changed"
  | "focus_session_completed"
  | "manual_replan";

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
