import { AppError } from "../../common/errors/app-error.js";
import { prisma } from "../../infrastructure/prisma.js";

import { explicitFact, keywords, looksSensitive, namesUser, personalizedQuery, recallKind, relevance } from "./memory-language.js";

const MAX_MEMORIES = 100;

function normalize(value: string) {
  return value.replace(/[ي]/g, "ی").replace(/[ك]/g, "ک").replace(/[\u200c\s]+/g, " ").trim().replace(/[.!؟?]+$/u, "");
}

function validateFact(content: string) {
  if (!content || content.length > 500 || looksSensitive(content)) throw AppError.badRequest("Invalid or sensitive memory");
}

function inferCategory(content: string) {
  const text = content.toLocaleLowerCase();
  if (/کار|شغل|برنامه.?نویس|پروژه|career|work|job|developer/.test(text)) return "work";
  if (/ترجیح|دوست دارم|علاقه|سبک|ترجیح می.?دهم|prefer|like|favorite/.test(text)) return "preference";
  if (/هدف|می.?خواهم|قصد|هدفم|goal|want to|plan to/.test(text)) return "goal";
  if (/دانشگاه|درس|ترم|معدل|university|study|student|course/.test(text)) return "study";
  return "general";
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
  const content = normalize(input.content);
  validateFact(content);
  return prisma.aiMemory.upsert({
    where: { userId_content: { userId, content } },
    create: { userId, content, category: input.category ?? inferCategory(content), source: "user" },
    update: { archivedAt: null, category: input.category ?? inferCategory(content) },
    select: { id: true, content: true, category: true, source: true, createdAt: true, updatedAt: true },
  });
}

export async function updateMemory(userId: string, id: string, input: { content?: string; category?: string }) {
  const existing = await prisma.aiMemory.findFirst({ where: { id, userId, archivedAt: null } });
  if (!existing) throw AppError.notFound("Memory");
  const content = input.content === undefined ? existing.content : normalize(input.content);
  validateFact(content);
  try {
    return await prisma.aiMemory.update({
      where: { id }, data: { content, ...(input.category ? { category: input.category } : {}) },
      select: { id: true, content: true, category: true, source: true, createdAt: true, updatedAt: true },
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
  return createMemory(userId, { content: fact, category: inferCategory(fact) });
}

/** Lexical retrieval is deliberately bounded and transparent; no external embedding service is required. */
export async function retrieveRelevantMemories(userId: string, query: string, limit = 12) {
  const rows = await prisma.aiMemory.findMany({
    where: { userId, archivedAt: null },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    take: MAX_MEMORIES,
    select: { id: true, content: true, category: true, updatedAt: true },
  });
  const kind = recallKind(query);
  const personal = personalizedQuery(query);
  const terms = keywords(query);
  let seenName = false;
  const ranked = rows.filter(row => {
    if (looksSensitive(row.content)) return false;
    if (!namesUser(row.content)) return true;
    if (seenName) return false;
    seenName = true;
    return true;
  }).map(row => {
    const preference = row.category === "preference" || inferCategory(row.content) === "preference";
    const score = kind === "overview" ? 1 : kind === "name" ? Number(namesUser(row.content))
      : kind === "preferences" ? Number(preference)
      : relevance(terms, `${row.category} ${row.content}`) + Number(personal && preference);
    return { ...row, score };
  }).sort((a, b) => b.score - a.score);
  const selected = ranked.filter((row) => row.score > 0).slice(0, limit);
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
