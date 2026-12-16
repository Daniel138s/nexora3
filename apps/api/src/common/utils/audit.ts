import { prisma, type Prisma } from "../../infrastructure/prisma.js";
import { logger } from "../../infrastructure/logger.js";

type AuditEntry = {
  userId: string | null;
  action: string;
  entity?: string;
  entityId?: string;
  metadata?: Prisma.InputJsonValue;
};

/**
 * Records an auditable event. Audit failures must never break the user's
 * request, so errors are logged and swallowed.
 */
export async function recordAudit(entry: AuditEntry): Promise<void> {
  try {
    await prisma.auditLog.create({
      data: {
        userId: entry.userId,
        action: entry.action,
        ...(entry.entity ? { entity: entry.entity } : {}),
        ...(entry.entityId ? { entityId: entry.entityId } : {}),
        ...(entry.metadata ? { metadata: entry.metadata } : {}),
      },
    });
  } catch (error) {
    logger.error({ err: error, action: entry.action }, "Failed to write audit log");
  }
}
