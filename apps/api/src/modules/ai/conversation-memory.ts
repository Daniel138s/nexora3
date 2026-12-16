import { keywords, looksSensitive, namesUser, recallKind, relevance, semanticSimilarity } from "./memory-language.js";

export type ConversationMemoryCandidate = {
  id: string;
  conversationId: string;
  title: string;
  content: string;
  createdAt: Date;
};

export type RankedConversationMemory = ConversationMemoryCandidate & { score: number };

/**
 * Provider-independent cross-conversation retrieval. Candidate rows are scoped
 * by the repository to one user and workspace; this pure ranker adds bilingual
 * lexical/synonym matching, sensitive-content filtering, and a bounded top-k.
 */
export function rankConversationMemories(
  rows: readonly ConversationMemoryCandidate[],
  query: string,
  limit = 3,
): RankedConversationMemory[] {
  const terms = keywords(query);
  const kind = recallKind(query);
  const topK = Math.max(0, Math.min(limit, 5));
  if (topK === 0 || (terms.size === 0 && kind !== "name")) return [];
  const ranked = rows
    .filter((row) => row.content.trim().length > 0 && !looksSensitive(row.content) && !looksSensitive(row.title))
    .map((row) => ({ ...row, score: kind === "name" ? Number(namesUser(row.content)) : relevance(terms, row.content) + semanticSimilarity(query, row.content) * 2 }))
    .filter((row) => row.score > 0)
    // Preserve input order (newest first) when lexical relevance ties.
    .sort((a, b) => b.score - a.score);
  const selected: RankedConversationMemory[] = [];
  const seenConversations = new Set<string>();
  for (const row of ranked) {
    if (seenConversations.has(row.conversationId)) continue;
    seenConversations.add(row.conversationId);
    selected.push(row);
    if (selected.length >= topK) break;
  }
  return selected;
}
