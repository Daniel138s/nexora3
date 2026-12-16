import { classifySemanticIntent, type SemanticIntentFrame } from "./semantic-intent.js";
import { inferMemoryCategory } from "./memory-retrieval.js";
import { personalizedQuery, recallKind } from "./memory-language.js";

const HISTORY_RECALL = /(?:\b(?:remember when|what did we|what were we|what did i tell you|what have i told you|last time we|in our last|previous conversation|earlier conversation|we discussed|we decided|we agreed)\b|(?:یادته|یادت میاد|قبلا|قبلاً).{0,45}(?:گفتم|گفتیم|تصمیم|قرار|ملاقات|دیدار)|(?:چی|چه چیزی).{0,35}(?:گفتیم|تصمیم گرفتیم|صحبت کردیم))/iu;
const PERSONAL_MEMORY_RECALL = /(?:\b(?:what do you remember about me|what do you know about me|my memories|my preferences|my habits|my name|what do i like|what did i decide|what did we decide|what was our decision|what happened to me)\b|(?:از من|ازم|درباره من|درباره خودم).{0,30}(?:یادت|می دونی|میدونی)|(?:اسمم|اسم من|ترجیحاتم|عادت هام|تصمیممون|چی دوست دارم))/iu;
const SITUATION_CUE = /(?:\b(?:today|tomorrow|this week|schedule|calendar|workload|capacity|available time|overdue|deadline|progress|completed|finished|focus|routine|what is left|how much work)\b|(?:امروز|فردا|این هفته|برنامه|تقویم|بار کاری|ظرفیت|وقت آزاد|عقب افتاده|موعد|پیشرفت|تکمیل|تمام کردم|تمرکز|روتین|عادت|چقدر کار|چی مونده|چه کار کردم))/iu;
const RECENT_ACTIVITY_CUE = /(?:\b(?:yesterday|last week|recently|what did i do|what did i complete|what did i finish|recent activity|my work pattern|my habits)\b|(?:دیروز|هفته پیش|اخیرا|اخیراً|چه کار کردم|چی کار کردم|چه چیزی انجام دادم|تکمیل کردم|الگوی کار|عادت هام))/iu;

export type AgentMemoryPolicy = {
  loadSavedMemories: boolean;
  memoryCategories?: string[];
  loadPriorConversations: boolean;
  loadSituation: boolean;
  includeRecentEpisodes: boolean;
};

export function agentMemoryPolicy(query: string, intent: SemanticIntentFrame = classifySemanticIntent(query)): AgentMemoryPolicy {
  const kind = recallKind(query);
  const history = HISTORY_RECALL.test(query) || ["thread", "first"].includes(kind ?? "");
  const recognizedMemoryRecall = ["name", "overview", "preferences", "decisions", "episodes", "behavioral", "workspace"].includes(kind ?? "");
  const savedMemoryCue = recognizedMemoryRecall || PERSONAL_MEMORY_RECALL.test(query) || personalizedQuery(query);

  let memoryCategories: string[] | undefined;
  if (kind === "preferences") memoryCategories = ["preference"];
  else if (kind === "decisions") memoryCategories = ["decisions"];
  else if (kind === "episodes") memoryCategories = ["episodes"];
  else if (kind === "behavioral") memoryCategories = ["behavioral"];
  else if (kind === "workspace") memoryCategories = ["workspace"];
  else if (personalizedQuery(query)) memoryCategories = ["preference", "behavioral", "general", "work", "study"];
  else if (/\b(?:decide|decision|decided|agreed)\b|تصمیم|قرار گذاشتیم/iu.test(query)) memoryCategories = ["decisions"];
  else if (/\b(?:happened|attended|met|completed|finished)\b|چه اتفاقی|دیروز|هفته پیش/iu.test(query)) memoryCategories = ["episodes"];
  else if (savedMemoryCue && !["name", "overview"].includes(kind ?? "")) {
    const inferred = inferMemoryCategory(query);
    if (inferred !== "general") memoryCategories = [inferred];
  }

  const situational = SITUATION_CUE.test(query)
    && (intent.route === "planning" || intent.route === "workspace_insight" || intent.domains.includes("calendar") || /(?:capacity|workload|focus|routine|calendar|task)/iu.test(query));
  const includeRecentEpisodes = RECENT_ACTIVITY_CUE.test(query) || kind === "episodes" || kind === "behavioral";

  return {
    loadSavedMemories: savedMemoryCue,
    ...(memoryCategories ? { memoryCategories } : {}),
    loadPriorConversations: history,
    loadSituation: situational || includeRecentEpisodes,
    includeRecentEpisodes,
  };
}
