import { randomUUID } from "node:crypto";
import { AppError } from "../../common/errors/app-error.js";
import { logger } from "../../infrastructure/logger.js";
import { prisma, type Prisma } from "../../infrastructure/prisma.js";
import {
  DIALOGUE_STATE_RETENTION_MS,
  DIALOGUE_STATE_SCHEMA_VERSION,
  DIALOGUE_STATE_TTL_MS,
  parseDialogueState,
  type DialogueState,
} from "./dialogue-state.js";

export const DIALOGUE_LEASE_TTL_MS = 15 * 60 * 1000;

const EMPTY_STATE = { schemaVersion: 1, status: "idle" } as const;

/**
 * A short database lease serializes turns for one conversation across API replicas.
 * It is deliberately not a transaction held across an LLM request. A crashed process
 * releases the lease automatically when its TTL elapses.
 */
export async function acquireDialogueLease(conversationId: string, now = new Date()): Promise<string> {
  await prisma.aiDialogueState.upsert({
    where: { conversationId },
    create: {
      conversationId,
      schemaVersion: 1,
      revision: 0,
      state: EMPTY_STATE as unknown as Prisma.InputJsonValue,
      expiresAt: new Date(now.getTime() + DIALOGUE_STATE_TTL_MS),
    },
    update: {},
    select: { conversationId: true },
  });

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
