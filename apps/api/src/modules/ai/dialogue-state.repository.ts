import { randomUUID } from "node:crypto";
import { AppError } from "../../common/errors/app-error.js";
import { logger } from "../../infrastructure/logger.js";
import { prisma, Prisma } from "../../infrastructure/prisma.js";
import {
  DIALOGUE_STATE_RETENTION_MS,
  DIALOGUE_STATE_SCHEMA_VERSION,
  DIALOGUE_STATE_TTL_MS,
  parseDialogueState,
  type DialogueState,
} from "./dialogue-state.js";

// The lease normally lives only for one turn. A heartbeat extends it while
// the owner is alive; if the owner dies (e.g. the API restarts mid-turn),
// the row stops changing and another request may reclaim it once it has
// been untouched for DIALOGUE_LEASE_STALE_MS — instead of blocking the
// conversation for the whole TTL (v18.73).
export const DIALOGUE_LEASE_TTL_MS = 4 * 60 * 1000;
export const DIALOGUE_LEASE_HEARTBEAT_MS = 30 * 1000;
export const DIALOGUE_LEASE_STALE_MS = 2 * 60 * 1000;

/** A lease whose row has not changed for the stale window belongs to a dead owner. */
export function isDialogueLeaseStale(updatedAt: Date, now = new Date()): boolean {
  return updatedAt.getTime() < now.getTime() - DIALOGUE_LEASE_STALE_MS;
}

const EMPTY_STATE = { schemaVersion: 1, status: "idle" } as const;

/**
 * A short database lease serializes turns for one conversation across API replicas.
 * It is deliberately not a transaction held across an LLM request. A crashed process
 * releases the lease automatically when its TTL elapses.
 */
export async function acquireDialogueLease(conversationId: string, now = new Date()): Promise<string> {
  // Reclaim check FIRST, before any write: an unexpired lease whose row has
  // gone untouched past the stale window belongs to a crashed/interrupted
  // turn (heartbeat, saves and release all stopped). The conditional update
  // is the compare-and-swap — it only succeeds if nobody touched the row
  // since we read it, and the winner's write refreshes updatedAt so racing
  // reclaimers lose cleanly. Checking before the upsert below matters: a
  // failed acquire attempt must not itself refresh updatedAt and keep an
  // orphaned lease looking alive.
  const existing = await prisma.aiDialogueState.findUnique({
    where: { conversationId },
    select: { leaseToken: true, leaseExpiresAt: true, updatedAt: true },
  });
  if (
    existing?.leaseToken
    && existing.leaseExpiresAt
    && existing.leaseExpiresAt > now
    && isDialogueLeaseStale(existing.updatedAt, now)
  ) {
    const takeoverToken = randomUUID();
    const taken = await prisma.aiDialogueState.updateMany({
      where: { conversationId, leaseToken: existing.leaseToken, updatedAt: existing.updatedAt },
      data: {
        leaseToken: takeoverToken,
        leaseExpiresAt: new Date(now.getTime() + DIALOGUE_LEASE_TTL_MS),
      },
    });
    if (taken.count === 1) {
      logger.warn({ conversationId }, "Reclaimed stale AI dialogue lease from an interrupted turn");
      return takeoverToken;
    }
  }

  // Create-if-missing ONLY (no upsert): a failed acquire attempt must not
  // write to the existing row at all. An upsert's empty update can still
  // refresh @updatedAt, which would keep resetting the stale clock on every
  // retry and make an orphaned lease look alive forever (v18.74). updatedAt
  // now changes only on a real claim, save, heartbeat or release — exactly
  // the owner's activity signals.
  if (!existing) {
    try {
      await prisma.aiDialogueState.create({
        data: {
          conversationId,
          schemaVersion: 1,
          revision: 0,
          state: EMPTY_STATE as unknown as Prisma.InputJsonValue,
          expiresAt: new Date(now.getTime() + DIALOGUE_STATE_TTL_MS),
        },
      });
    } catch (error) {
      // A concurrent first-turn created the row between our read and create;
      // fall through to the claim below, which decides ownership atomically.
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")) throw error;
    }
  }

  const leaseToken = randomUUID();
  const claimed = await prisma.aiDialogueState.updateMany({
    where: {
      conversationId,
      OR: [
        { leaseToken: null },
        { leaseExpiresAt: null },
        { leaseExpiresAt: { lte: now } },
      ],
    },
    data: {
      leaseToken,
      leaseExpiresAt: new Date(now.getTime() + DIALOGUE_LEASE_TTL_MS),
    },
  });

  if (claimed.count !== 1) {
    throw AppError.conflict(
      "This conversation is already processing another message. Wait for it to finish, then try again.",
      "AI_CONVERSATION_BUSY",
    );
  }
  return leaseToken;
}

export async function loadDialogueState(conversationId: string, now = new Date()): Promise<DialogueState | null> {
  const row = await prisma.aiDialogueState.findUnique({
    where: { conversationId },
    select: { state: true, schemaVersion: true },
  });
  if (!row) return null;
  if (row.schemaVersion !== DIALOGUE_STATE_SCHEMA_VERSION) {
    throw AppError.conflict("This conversation was written by a newer dialogue-state version. Update the API before continuing it.", "AI_DIALOGUE_STATE_VERSION_UNSUPPORTED");
  }
  return parseDialogueState(row.state, now);
}

export async function saveDialogueState(
  conversationId: string,
  leaseToken: string,
  state: DialogueState,
): Promise<void> {
  const result = await prisma.aiDialogueState.updateMany({
    where: { conversationId, leaseToken, schemaVersion: DIALOGUE_STATE_SCHEMA_VERSION, leaseExpiresAt: { gt: new Date() } },
    data: {
      schemaVersion: state.schemaVersion,
      revision: { increment: 1 },
      state: state as unknown as Prisma.InputJsonValue,
      expiresAt: new Date(state.expiresAt),
      leaseExpiresAt: new Date(Date.now() + DIALOGUE_LEASE_TTL_MS),
    },
  });
  if (result.count !== 1) {
    throw AppError.conflict("The conversation processing lease was lost. Refresh the conversation before retrying.", "AI_CONVERSATION_LEASE_LOST");
  }
}

export async function persistDialogueAssistantTurn(input: {
  conversationId: string;
  leaseToken: string;
  state: DialogueState;
  content: string;
  toolsUsed: string[];
  pendingActionIds: string[];
  semanticIntent: unknown;
  now?: Date;
}): Promise<void> {
  const now = input.now ?? new Date();
  await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const updated = await tx.aiDialogueState.updateMany({
      where: {
        conversationId: input.conversationId,
        leaseToken: input.leaseToken,
        schemaVersion: DIALOGUE_STATE_SCHEMA_VERSION,
        leaseExpiresAt: { gt: now },
      },
      data: {
        schemaVersion: input.state.schemaVersion,
        revision: { increment: 1 },
        state: input.state as unknown as Prisma.InputJsonValue,
        expiresAt: new Date(input.state.expiresAt),
        leaseExpiresAt: new Date(now.getTime() + DIALOGUE_LEASE_TTL_MS),
      },
    });
    if (updated.count !== 1) {
      throw AppError.conflict("The conversation processing lease was lost. Refresh the conversation before retrying.", "AI_CONVERSATION_LEASE_LOST");
    }
    await tx.aiConversationMessage.create({
      data: {
        conversationId: input.conversationId,
        role: "assistant",
        content: input.content,
        metadata: {
          toolsUsed: input.toolsUsed,
          pendingActionIds: input.pendingActionIds,
          semanticIntent: input.semanticIntent as Prisma.InputJsonValue,
        },
      },
    });
    await tx.aiConversation.update({ where: { id: input.conversationId }, data: { updatedAt: now } });
  });
}

/** Extend an owned lease; also refreshes updatedAt, which the stale check reads. */
export async function refreshDialogueLease(conversationId: string, leaseToken: string): Promise<void> {
  try {
    await prisma.aiDialogueState.updateMany({
      where: { conversationId, leaseToken },
      data: { leaseExpiresAt: new Date(Date.now() + DIALOGUE_LEASE_TTL_MS) },
    });
  } catch (error) {
    logger.error({ err: error, conversationId }, "Could not refresh AI dialogue lease heartbeat");
  }
}

/** Keep a long-running turn's lease alive until released. Returns the stop function. */
export function startDialogueLeaseHeartbeat(conversationId: string, leaseToken: string): () => void {
  const timer = setInterval(() => {
    void refreshDialogueLease(conversationId, leaseToken);
  }, DIALOGUE_LEASE_HEARTBEAT_MS);
  timer.unref?.();
  return () => clearInterval(timer);
}

export async function releaseDialogueLease(conversationId: string, leaseToken: string): Promise<void> {
  try {
    await prisma.aiDialogueState.updateMany({
      where: { conversationId, leaseToken },
      data: { leaseToken: null, leaseExpiresAt: null },
    });
  } catch (error) {
    logger.error({ err: error, conversationId }, "Could not release AI dialogue lease; it will expire automatically");
  }
}

/** Delete only states that have been expired for at least the retention window. */
export async function pruneExpiredDialogueStates(now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - DIALOGUE_STATE_RETENTION_MS);
  const result = await prisma.aiDialogueState.deleteMany({
    where: {
      expiresAt: { lt: cutoff },
      OR: [{ leaseToken: null }, { leaseExpiresAt: null }, { leaseExpiresAt: { lte: now } }],
    },
  });
  return result.count;
}
