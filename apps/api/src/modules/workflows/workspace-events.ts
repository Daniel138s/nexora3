import type { Prisma } from "../../infrastructure/prisma.js";

export type WorkspaceEventInput = {
  workspaceId: string;
  actorId?: string | null;
  eventType: string;
  entityType: string;
  entityId: string;
  payload: Record<string, unknown>;
  idempotencyKey?: string;
};

/** Insert domain events in the same transaction as the business mutation. */
export async function enqueueWorkspaceEvent(tx: Prisma.TransactionClient, input: WorkspaceEventInput) {
  const payload = JSON.parse(JSON.stringify(input.payload)) as Prisma.InputJsonValue;
  await tx.workspaceEvent.create({
    data: {
      workspaceId: input.workspaceId,
      actorId: input.actorId ?? null,
      eventType: input.eventType,
      entityType: input.entityType,
      entityId: input.entityId,
      payload,
      ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}),
    },
  });
}
