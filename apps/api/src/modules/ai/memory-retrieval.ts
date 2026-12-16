import { keywords, looksSensitive, namesUser, personalizedQuery, recallKind, relevance, semanticSimilarity } from "./memory-language.js";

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
    const typedRecall = kind === "decisions" || kind === "episodes" || kind === "behavioral" || kind === "workspace";
    const matchingType = typedRecall && (row.category === kind || inferMemoryCategory(row.content) === kind);
    const semanticScore = semanticSimilarity(query, `${row.category} ${row.content}`) * 2;
    const score = kind === "overview" ? 1
      : kind === "name" ? Number(namesUser(row.content))
        : kind === "preferences" ? Number(preference) * 2 + semanticScore
          : typedRecall ? Number(matchingType) * 2 + relevance(terms, `${row.category} ${row.content}`) + semanticScore
            : relevance(terms, `${row.category} ${row.content}`) + Number(personal && preference) + semanticScore;
    return { ...row, score };
  }).filter((row) => row.score > 0)
    // Modern JS sorting is stable, so equal scores retain the database's
    // recency order (updatedAt desc, id desc).
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(0, limit));
}

export function inferMemoryCategory(content: string): string {
  const text = content.toLocaleLowerCase();
  if (/\b(?:decision|decided|we agreed|agreed to|reason for our decision)\b|تصمیم|قرار گذاشتیم|به این نتیجه رسیدیم|دلیل تصمیم/u.test(text)) return "decisions";
  if (/\b(?:yesterday|last week|last month|i attended|i met|i completed|i finished|happened)\b|دیروز|هفته پیش|ماه پیش|شرکت کردم|دیدار کردم|تمام کردم|انجام دادم/u.test(text)) return "episodes";
  if (/\b(?:usually|typically|tend to|habit|routine|pattern)\b|معمولاً|معمولا|عادت|روتین|الگوی/u.test(text)) return "behavioral";
  if (/ترجیح|دوست دارم|علاقه|سبک|ترجیح می.?دهم|prefer|like|favorite/.test(text)) return "preference";
  if (/هدف|می.?خواهم|قصد|هدفم|goal|want to|plan to/.test(text)) return "goal";
  if (/دانشگاه|دانشجو|درس|ترم|معدل|university|study|student|course/.test(text)) return "study";
  if (/\b(?:project|task|workspace|team)\b|پروژه|تسک|وظیفه|فضای کاری|تیم/u.test(text)) return "workspace";
  if (/کار|شغل|برنامه.?نویس|career|work|job|developer/.test(text)) return "work";
  return "general";
}
