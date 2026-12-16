import { AppError } from "../../common/errors/app-error.js";
import { lockUserMutation } from "../../common/utils/lock-user.js";
import { prisma, type Prisma } from "../../infrastructure/prisma.js";

import { explicitFact, looksSensitive, normalizeMemoryContent } from "./memory-language.js";
import { findContradictoryMemories } from "./memory-conflicts.js";
import { inferMemoryCategory, rankRelevantMemories } from "./memory-retrieval.js";

const MAX_MEMORIES = 100;

type MemorySelect = { id: string; content: string; category: string; source: string; createdAt: Date; updatedAt: Date };
type MemoryTransactionResult = { saved: MemorySelect; supersededCount: number };

function validateFact(content: string) {
  if (!content || content.length > 500 || looksSensitive(content)) throw AppError.badRequest("Invalid or sensitive memory");
}

/** Persist only clear contradictions; explicit user input always wins. */
async function persistMemoryWithConflictHandling(
  tx: Prisma.TransactionClient,
  userId: string,
  content: string,
  category: string,
  updateId?: string,
): Promise<MemoryTransactionResult> {
  const active = await tx.aiMemory.findMany({
    where: { userId, archivedAt: null, ...(updateId ? { id: { not: updateId } } : {}) },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    take: MAX_MEMORIES,
    select: { id: true, content: true },
  });
  const conflicts = findContradictoryMemories(content, active);
  const select = { id: true, content: true, category: true, source: true, createdAt: true, updatedAt: true } as const;
  const saved = updateId
    ? await tx.aiMemory.update({ where: { id: updateId }, data: { content, category, archivedAt: null }, select })
    : await tx.aiMemory.upsert({
      where: { userId_content: { userId, content } },
      create: { userId, content, category, source: "user" },
      update: { archivedAt: null, category },
      select,
    });
  if (conflicts.length) {
    await tx.aiMemory.updateMany({
      where: { userId, archivedAt: null, id: { in: conflicts.map((memory) => memory.id) } },
      data: { archivedAt: new Date() },
    });
  }
  return { saved, supersededCount: conflicts.length };
}

export async function listMemories(userId: string) {
  const items = await prisma.aiMemory.findMany({
    where: { userId, archivedAt: null },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    take: MAX_MEMORIES,
    select: { id: true, content: true, category: true, source: true, createdAt: true, updatedAt: true, lastUsedAt: true },
  });
  return { items, limit: MAX_MEMORIES };
}

export async function createMemory(userId: string, input: { content: string; category?: string }) {
  const content = normalizeMemoryContent(input.content);
  validateFact(content);
  const category = input.category ?? inferMemoryCategory(content);
  return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    await lockUserMutation(tx, userId);
    const result = await persistMemoryWithConflictHandling(tx, userId, content, category);
    return { ...result.saved, supersededCount: result.supersededCount };
  });
}

export async function updateMemory(userId: string, id: string, input: { content?: string; category?: string }) {
  try {
    return await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      await lockUserMutation(tx, userId);
      const existing = await tx.aiMemory.findFirst({ where: { id, userId, archivedAt: null } });
      if (!existing) throw AppError.notFound("Memory");
      const content = input.content === undefined ? existing.content : normalizeMemoryContent(input.content);
      validateFact(content);
      const category = input.category ?? existing.category;
      const result = await persistMemoryWithConflictHandling(tx, userId, content, category, id);
      return { ...result.saved, supersededCount: result.supersededCount };
    });
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") {
      throw AppError.conflict("An identical memory already exists", "MEMORY_DUPLICATE");
    }
    throw error;
  }
}

export async function deleteMemory(userId: string, id: string) {
  const result = await prisma.aiMemory.deleteMany({ where: { id, userId } });
  if (!result.count) throw AppError.notFound("Memory");
  return { id, deleted: true };
}

/** Only explicit remember/save language is captured; ordinary chat is never silently persisted as memory. */
export async function captureExplicitMemory(userId: string, message: string) {
  const fact = explicitFact(message);
  if (!fact || fact.length > 500 || looksSensitive(fact)) return null;
  const content = normalizeMemoryContent(fact);
  const category = inferMemoryCategory(content);
  return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    await lockUserMutation(tx, userId);
    return persistMemoryWithConflictHandling(tx, userId, content, category);
  });
}

/** Bounded bilingual lexical/synonym retrieval; no external embedding service is required. */
export async function retrieveRelevantMemories(userId: string, query: string, limit = 12, categories?: readonly string[]) {
  const rows = await prisma.aiMemory.findMany({
    where: { userId, archivedAt: null, ...(categories?.length ? { category: { in: [...categories] } } : {}) },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    take: MAX_MEMORIES,
    select: { id: true, content: true, category: true, updatedAt: true },
  });
  const selected = rankRelevantMemories(rows, query, limit);
  if (selected.length) {
    // A read must not change which fact wins a later recency tie.
    await Promise.all(selected.map(row => prisma.aiMemory.updateMany({
      where: { userId, id: row.id, updatedAt: row.updatedAt },
      data: { lastUsedAt: new Date(), updatedAt: row.updatedAt },
    })));
  }
  return selected.map(({ id, content, category }) => ({ id, content, category }));
}

export async function memoryCount(userId: string) {
  return prisma.aiMemory.count({ where: { userId, archivedAt: null } });
}
