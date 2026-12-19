import { prisma } from "../../infrastructure/prisma.js";
import { normalizeDialogueText } from "./dialogue-intelligence.js";
import { keywords, looksSensitive, relevance, semanticSimilarity } from "./memory-language.js";
import { rankConversationMemories } from "./conversation-memory.js";
import { getWorkspaceAccess } from "../workspaces/workspace-access.js";

export async function recallThread(userId: string, workspaceId: string, conversationId: string, query: string, first: boolean) {
  const rows = await prisma.aiConversationMessage.findMany({
    where: { conversationId, conversation: { userId, workspaceId }, role: "user" },
    orderBy: first ? [{ createdAt: "asc" }, { id: "asc" }] : [{ createdAt: "desc" }, { id: "desc" }],
    // The current request is already durable.
    skip: first ? 0 : 1, take: first ? 1 : 60, select: { content: true },
  });
  const terms = keywords(query);
  return rows.filter(row => !looksSensitive(row.content) && (!first || row.content !== query))
    .map(row => ({ content: row.content.slice(0, 650), score: relevance(terms, row.content) + semanticSimilarity(query, row.content) * 2 }))
    .sort((a,b) => b.score - a.score).slice(0, 3).map(row => row.content);
}

/** Return a bounded excerpt from the most recently active prior conversation. */
export async function recallPreviousConversation(
  userId: string,
  workspaceId: string,
  currentConversationId: string | null,
) {
  const conversation = await prisma.aiConversation.findFirst({
    where: {
      userId,
      workspaceId,
      ...(currentConversationId ? { id: { not: currentConversationId } } : {}),
      messages: { some: { role: "user" } },
    },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    select: {
      id: true,
      title: true,
      updatedAt: true,
      messages: {
        where: { role: "user" },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 4,
        select: { content: true },
      },
    },
  });
  if (!conversation) return [];
  const excerpts = conversation.messages
    .filter((message) => !looksSensitive(message.content))
    .reverse()
    .map((message) => message.content.slice(0, 650));
  if (excerpts.length === 0) return [];
  const title = !looksSensitive(conversation.title) && conversation.title !== "New conversation"
    ? conversation.title
    : "Previous conversation";
  return [{
    conversationId: conversation.id,
    title,
    content: excerpts.join("\n").slice(0, 1800),
    createdAt: conversation.updatedAt.toISOString(),
  }];
}

/** Search a bounded set of prior user messages, scoped to the authenticated user's current workspace. */
export async function recallAcrossConversations(
  userId: string,
  workspaceId: string,
  currentConversationId: string | null,
  query: string,
  limit = 3,
  scanLimit = 1000,
  excerptChars = 650,
) {
  const rows = await prisma.aiConversationMessage.findMany({
    where: {
      role: "user",
      conversation: {
        userId,
        workspaceId,
        ...(currentConversationId ? { id: { not: currentConversationId } } : {}),
      },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: Math.max(0, Math.min(scanLimit, 1000)),
    select: {
      id: true,
      content: true,
      createdAt: true,
      conversation: { select: { id: true, title: true } },
    },
  });
  return rankConversationMemories(rows.map((row) => ({
    id: row.id,
    conversationId: row.conversation.id,
    title: row.conversation.title,
    content: row.content,
    createdAt: row.createdAt,
  })), query, limit).map(({ conversationId, title, content, createdAt }) => ({
    conversationId,
    title,
    content: content.slice(0, Math.max(0, Math.min(excerptChars, 650))),
    createdAt: createdAt.toISOString(),
  }));
}

const clean = (s: string) => normalizeDialogueText(s).replace(/[؟?!.,،:«»"“”]+/gu, " ").replace(/\s+/g, " ").trim();
const followUp = /^(?:خب )?(?:چی ازش مونده|ازش چی مونده|چیا مونده|چی مونده|وضعیتش چطوره|چقدرش مونده|تسک هاش چیه|what(?:'s| is) left(?: on it)?|how is it going)$/u;

export function projectReference(latest: string, previousUser?: string) {
  const text = clean(latest);
  const follow = followUp.test(text);
  if (!follow && !/(?:وضعیت|پیشرفت|مونده|باقی مانده|چطوره|چطوریه|status|progress|remaining|what's left)/u.test(text)) return null;
  const source = follow ? clean(previousUser ?? "") : text;
  return /(?:^| )(?:پروژه|project) /u.test(source) ? source : null;
}

/** Resolve only a unique, explicitly named project. Never use model-generated IDs. */
export async function projectSnapshot(userId: string, workspaceId: string, reference: string) {
  const workspace = await getWorkspaceAccess(userId, workspaceId);
  const projects = await prisma.project.findMany({ where: { workspaceId: workspace.id }, take: 101,
    orderBy: { id: "asc" }, select: { id: true, name: true } });
  const matches = projects.filter(p => {
    const name = clean(p.name);
    return name && ["پروژه " + name, "project " + name, name + " project"].some(part => ` ${reference} `.includes(` ${part} `));
  });
  if (projects.length > 100 || matches.length !== 1) return { unresolved: true };
  const project = matches[0]!;
  const open = { workspaceId: workspace.id, status: { in: ["todo", "in_progress"] as Array<"todo" | "in_progress"> } };
  return prisma.project.findFirst({ where: { id: project.id, workspaceId: workspace.id },
    select: { name: true, status: true, dueAt: true, _count: { select: { tasks: { where: open } } },
      tasks: { where: open, orderBy: [{ dueAt: "asc" }, { id: "asc" }], take: 6,
        select: { title: true, priority: true, status: true, dueAt: true } } },
  });
}
