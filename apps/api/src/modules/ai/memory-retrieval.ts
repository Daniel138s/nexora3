import { keywords, looksSensitive, namesUser, personalizedQuery, recallKind, relevance } from "./memory-language.js";

export type MemoryRetrievalCandidate = {
  id: string;
  content: string;
  category: string;
  updatedAt: Date;
};

export type RankedMemory = MemoryRetrievalCandidate & { score: number };

/**
 * Pure ranking core shared by production retrieval and the offline benchmark.
 * This is the current lexical baseline with small bilingual synonym/alias
 * groups; richer semantic ranking can be added here without letting the
 * benchmark drift away from the production path.
 */
export function rankRelevantMemories(
  rows: readonly MemoryRetrievalCandidate[],
  query: string,
  limit = 12,
): RankedMemory[] {
  const kind = recallKind(query);
  const personal = personalizedQuery(query);
  const terms = keywords(query);
  let seenName = false;
  return rows.filter((row) => {
    if (looksSensitive(row.content)) return false;
    if (!namesUser(row.content)) return true;
    if (seenName) return false;
    seenName = true;
    return true;
  }).map((row) => {
    const preference = row.category === "preference" || inferMemoryCategory(row.content) === "preference";
    const score = kind === "overview" ? 1
      : kind === "name" ? Number(namesUser(row.content))
        : kind === "preferences" ? Number(preference)
          : relevance(terms, `${row.category} ${row.content}`) + Number(personal && preference);
    return { ...row, score };
  }).filter((row) => row.score > 0)
    // Modern JS sorting is stable, so equal scores retain the database's
    // recency order (updatedAt desc, id desc).
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(0, limit));
}

export function inferMemoryCategory(content: string): string {
  const text = content.toLocaleLowerCase();
  if (/کار|شغل|برنامه.?نویس|پروژه|career|work|job|developer/.test(text)) return "work";
  if (/ترجیح|دوست دارم|علاقه|سبک|ترجیح می.?دهم|prefer|like|favorite/.test(text)) return "preference";
  if (/هدف|می.?خواهم|قصد|هدفم|goal|want to|plan to/.test(text)) return "goal";
  if (/دانشگاه|دانشجو|درس|ترم|معدل|university|study|student|course/.test(text)) return "study";
  return "general";
}
