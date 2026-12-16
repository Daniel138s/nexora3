import type { Prisma } from "../../infrastructure/prisma.js";

/**
 * Serializes state transitions that must be unique per user across API,
 * Worker and Scheduler processes. Call only inside a PostgreSQL transaction.
 * A row lock avoids hash collisions from advisory-lock keys and gives every
 * module the same lock order for user-scoped invariants.
 */
export async function lockUserMutation(tx: Prisma.TransactionClient, userId: string): Promise<void> {
  await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId}::uuid FOR UPDATE`;
}
