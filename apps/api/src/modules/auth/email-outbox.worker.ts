import { logger } from "../../infrastructure/logger.js";
import { prisma } from "../../infrastructure/prisma.js";
import { isTransactionalEmailConfigured, sendAuthActionEmail } from "../../infrastructure/email.js";
import { decryptEmailActionToken } from "./email-outbox-crypto.js";
import { hashToken } from "./tokens.js";

const BATCH_SIZE = 10;
const MAX_ATTEMPTS = 8;
const LOCK_TIMEOUT_MS = 5 * 60_000;
const POLL_INTERVAL_MS = 2_000;

type EmailOutboxRow = {
  id: string;
  userId: string;
  type: "verify_email" | "reset_password" | "workspace_invitation";
  recipient: string;
  recipientName: string | null;
  encryptedToken: string;
  attempts: number;
};

async function claimEmailOutbox(now: Date): Promise<EmailOutboxRow[]> {
  const staleLock = new Date(now.getTime() - LOCK_TIMEOUT_MS);
  return prisma.$queryRaw<EmailOutboxRow[]>`
    WITH candidates AS (
      SELECT "id"
      FROM "EmailOutbox"
      WHERE (
        ("status" = 'pending'::"EmailOutboxStatus" AND "availableAt" <= ${now})
        OR ("status" = 'processing'::"EmailOutboxStatus" AND "lockedAt" <= ${staleLock})
      )
        AND "encryptedToken" IS NOT NULL
      ORDER BY "availableAt" ASC, "createdAt" ASC
      LIMIT ${BATCH_SIZE}
      FOR UPDATE SKIP LOCKED
    )
    UPDATE "EmailOutbox" message
    SET "status" = 'processing'::"EmailOutboxStatus",
        "lockedAt" = ${now},
        "attempts" = message."attempts" + 1,
        "updatedAt" = ${now}
    FROM candidates
    WHERE message."id" = candidates."id"
    RETURNING message."id", message."userId", message."type", message."recipient",
      message."recipientName", message."encryptedToken", message."attempts"
  `;
}

async function deliver(row: EmailOutboxRow, now: Date): Promise<void> {
  try {
    const token = decryptEmailActionToken(row.encryptedToken);
    let isActive = false;
    let workspaceName: string | null = null;
    if (row.type === "workspace_invitation") {
      const invitation = await prisma.workspaceInvitation.findFirst({
        where: { tokenHash: hashToken(token), acceptedAt: null, revokedAt: null, expiresAt: { gt: now } },
        select: { id: true, workspace: { select: { name: true } } },
      });
      isActive = Boolean(invitation);
      workspaceName = invitation?.workspace.name ?? null;
    } else {
      const activeToken = await prisma.emailActionToken.findFirst({
        where: { userId: row.userId, type: row.type, tokenHash: hashToken(token), consumedAt: null, expiresAt: { gt: now } },
        select: { id: true },
      });
      isActive = Boolean(activeToken);
    }
    if (!isActive) {
      await prisma.emailOutbox.updateMany({
        where: { id: row.id, status: "processing" },
        data: { status: "cancelled", encryptedToken: null, lockedAt: null, lastError: "ACTION_TOKEN_NO_LONGER_VALID" },
      });
      return;
    }
    const providerMessageId = await sendAuthActionEmail({
      to: row.recipient,
      name: row.recipientName,
      kind: row.type,
      token,
      workspaceName,
    });
    await prisma.emailOutbox.updateMany({
      where: { id: row.id, status: "processing" },
      data: {
        status: "sent",
        sentAt: now,
        providerMessageId,
        lockedAt: null,
        encryptedToken: null,
        lastError: null,
      },
    });
  } catch (error) {
    const terminal = row.attempts >= MAX_ATTEMPTS;
    const retrySeconds = Math.min(60 * 60, 15 * 2 ** Math.max(0, row.attempts - 1));
    await prisma.emailOutbox.updateMany({
      where: { id: row.id, status: "processing" },
      data: {
        status: terminal ? "failed" : "pending",
        availableAt: terminal ? now : new Date(now.getTime() + retrySeconds * 1000),
        lockedAt: null,
        encryptedToken: terminal ? null : row.encryptedToken,
        lastError: terminal ? "DELIVERY_ATTEMPTS_EXHAUSTED" : "DELIVERY_RETRY_SCHEDULED",
      },
    });
    logger.error({ outboxId: row.id, userId: row.userId, attempts: row.attempts, terminal }, "Transactional email delivery attempt failed");
    // The error is intentionally not propagated: a single bad recipient must not stop the batch.
    void error;
  }
}

/** Claims and delivers a bounded batch. Safe to run from more than one worker. */
export async function runAuthEmailOutboxOnce(now = new Date()): Promise<number> {
  if (!isTransactionalEmailConfigured()) return 0;
  const messages = await claimEmailOutbox(now);
  await Promise.all(messages.map((message) => deliver(message, now)));
  return messages.length;
}

/** Dedicated durable outbox poller; delivery is at-least-once after a crash. */
export function startAuthEmailOutboxWorker() {
  let stopped = false;
  let active: Promise<void> | null = null;

  const tick = () => {
    if (stopped || active) return;
    active = runAuthEmailOutboxOnce()
      .then((count) => {
        if (count > 0) logger.info({ count }, "Transactional email outbox batch processed");
      })
      .catch((error) => logger.error({ err: error }, "Transactional email outbox polling failed"))
      .finally(() => {
        active = null;
      });
  };

  tick();
  const timer = setInterval(tick, POLL_INTERVAL_MS);
  timer.unref();

  return async () => {
    stopped = true;
    clearInterval(timer);
    await active;
  };
}


/** Remove terminal email metadata after retention; pending/retrying messages are never pruned. */
export async function pruneEmailOutbox(retentionDays = 30, batchSize = 2_000): Promise<number> {
  const cutoff = new Date(Date.now() - retentionDays * 86_400_000);
  const deleted = await prisma.$queryRaw<Array<{ id: string }>>`
    DELETE FROM "EmailOutbox"
    WHERE "id" IN (
      SELECT "id"
      FROM "EmailOutbox"
      WHERE "createdAt" < ${cutoff}
        AND "status" IN ('sent'::"EmailOutboxStatus", 'failed'::"EmailOutboxStatus", 'cancelled'::"EmailOutboxStatus")
      ORDER BY "createdAt" ASC
      LIMIT ${batchSize}
    )
    RETURNING "id"
  `;
  return deleted.length;
}
