import { looksSensitive } from "./memory-language.js";

export const MEMORY_CONTEXT_TYPES = [
  "personal",
  "conversational",
  "episodic",
  "workspace",
  "decision",
  "behavioral",
] as const;

export type MemoryContextType = (typeof MEMORY_CONTEXT_TYPES)[number];

export type MemoryContextRecord = {
  type: MemoryContextType;
  source: string;
  id?: string;
  title?: string;
  observedAt?: string;
  confidence?: "high" | "medium" | "low";
  content: unknown;
};

export type MemoryContextInput = {
  personal?: Array<{ id: string; content: string; category: string }>;
  thread?: string[] | null;
  conversations?: Array<{ conversationId: string; title: string; content: string; createdAt: string }>;
  situation?: {
    generatedAt?: string;
    metrics?: Record<string, unknown>;
    signals?: Array<{ id: string; kind: string; confidence?: "high" | "medium"; evidence: Record<string, unknown> }>;
    recentEpisodes?: {
      taskCompletions?: Array<{ id: string; title: string; completedAt: string | null }>;
      routineOccurrences?: Array<{ title: string; date: string; status: string }>;
      focusSessions?: Array<{ title: string; startedAt: string; elapsedSeconds: number; qualityRating: number | null }>;
    };
  } | null;
  workspace?: unknown;
  project?: unknown;
  decision?: unknown;
};

/** Normalize independent source-of-truth systems into one provenance-aware memory context. */
export function buildMemoryContext(input: MemoryContextInput): MemoryContextRecord[] {
  const records: MemoryContextRecord[] = [];
  const savedMemoryType: Record<string, MemoryContextType> = {
    decisions: "decision",
    episodes: "episodic",
    workspace: "workspace",
    behavioral: "behavioral",
  };
  for (const memory of input.personal ?? []) {
    const type = savedMemoryType[memory.category] ?? "personal";
    records.push({
      type,
      source: type === "personal" ? "user_saved_memory" : `user_saved_${type}_memory`,
      id: memory.id,
      confidence: "high",
      content: { text: memory.content, category: memory.category },
    });
  }
  for (const [index, excerpt] of (input.thread ?? []).entries()) {
    records.push({ type: "conversational", source: "current_conversation", id: `thread-${index}`, content: { excerpt } });
  }
  for (const excerpt of input.conversations ?? []) {
    records.push({
      type: "conversational",
      source: "prior_conversation",
      id: excerpt.conversationId,
      title: excerpt.title,
      observedAt: excerpt.createdAt,
      confidence: "medium",
      content: { excerpt: excerpt.content },
    });
  }
  if (input.situation) {
    const recentEpisodes = input.situation.recentEpisodes;
    const safeEpisodes = recentEpisodes ? {
      taskCompletions: (recentEpisodes.taskCompletions ?? []).filter((item) => !looksSensitive(item.title)),
      routineOccurrences: (recentEpisodes.routineOccurrences ?? []).filter((item) => !looksSensitive(item.title)),
      focusSessions: (recentEpisodes.focusSessions ?? []).filter((item) => !looksSensitive(item.title)),
    } : undefined;
    records.push({
      type: "episodic",
      source: "recent_activity_aggregate",
      ...(input.situation.generatedAt !== undefined ? { observedAt: input.situation.generatedAt } : {}),
      confidence: "medium",
      content: {
        metrics: input.situation.metrics ?? {},
        recentEpisodes: safeEpisodes,
        evidenceWindows: "As provided by the activity snapshot.",
      },
    });
    for (const signal of input.situation.signals ?? []) {
      records.push({
        type: "behavioral",
        source: "verified_activity_pattern",
        id: signal.id,
        ...(input.situation.generatedAt !== undefined ? { observedAt: input.situation.generatedAt } : {}),
        confidence: signal.confidence ?? "low",
        content: { kind: signal.kind, evidence: signal.evidence },
      });
    }
  }
  if (input.workspace !== undefined && input.workspace !== null) {
    records.push({ type: "workspace", source: "live_workspace_snapshot", confidence: "high", content: input.workspace });
  }
  if (input.project !== undefined && input.project !== null) {
    records.push({ type: "workspace", source: "live_project_snapshot", confidence: "high", content: input.project });
  }
  if (input.decision !== undefined && input.decision !== null) {
    records.push({ type: "decision", source: "explainable_decision_briefing", confidence: "medium", content: input.decision });
  }
  return records;
}

export function boundMemoryContext(
  records: readonly MemoryContextRecord[],
  limits: { maxRecords?: number; maxTotalChars?: number; maxContentChars?: number } = {},
): MemoryContextRecord[] {
  const maxRecords = Math.max(0, Math.min(limits.maxRecords ?? 8, 12));
  const maxTotalChars = Math.max(0, Math.min(limits.maxTotalChars ?? 3_000, 6_000));
  const maxContentChars = Math.max(100, Math.min(limits.maxContentChars ?? 600, 1_200));
  const selected: MemoryContextRecord[] = [];
  let totalChars = 0;
  for (const record of records) {
    if (selected.length >= maxRecords) break;
    const serializedContent = JSON.stringify(record.content ?? null);
    const bounded: MemoryContextRecord = serializedContent.length <= maxContentChars
      ? record
      : { ...record, content: { summary: serializedContent.slice(0, maxContentChars) } };
    const recordChars = JSON.stringify(bounded).length;
    if (totalChars + recordChars > maxTotalChars) continue;
    selected.push(bounded);
    totalChars += recordChars;
  }
  return selected;
}

export function groupMemoryContext(records: readonly MemoryContextRecord[]) {
  return Object.fromEntries(MEMORY_CONTEXT_TYPES.map((type) => [type, records.filter((record) => record.type === type)])) as Record<MemoryContextType, MemoryContextRecord[]>;
}
