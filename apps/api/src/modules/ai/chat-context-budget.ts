import type { ChatContextIntent } from "./chat-context-router.js";
import type { AiChatModelProfile } from "./chat-model-routing.js";
import type { ProviderMessage, ToolDefinition } from "./provider.js";

export type ChatContextBudgetInput = {
  intent: ChatContextIntent;
  profile: AiChatModelProfile;
  hasContinuity: boolean;
};

export type ChatContextBudget = {
  historyMaxChars: number;
  prefetchMaxChars: number;
  prefetchResultMaxChars: number;
  memoryMaxItems: number;
};

export type BudgetedChatMessage = { role: "user" | "assistant"; content: string };

export type PromptSegment = {
  category: string;
  content: string;
  importance: "required" | "relevant" | "optional";
};

export type PromptAttribution = {
  inputChars: number;
  estimatedInputTokens: number;
  systemChars: number;
  historyChars: number;
  toolSchemaChars: number;
  toolResultChars: number;
  segments: Array<{
    category: string;
    chars: number;
    estimatedTokens: number;
    importance: PromptSegment["importance"];
  }>;
};

/**
 * Context budgets are deliberately soft. The latest user message, active
 * clarification chain, persisted dialogue state, and tool schemas are never
 * truncated to hit a target. Optional evidence is bounded before it reaches
 * this layer; a single oversized current message may exceed the soft budget.
 */
export function buildChatContextBudget(input: ChatContextBudgetInput): ChatContextBudget {
  const historyMaxChars = input.hasContinuity
    ? 4_500
    : input.profile === "fast"
      ? 1_400
      : input.profile === "balanced"
        ? 2_600
        : 4_500;

  const prefetchMaxChars = input.intent === "planning"
    ? 7_200
    : input.intent === "workspace_insight"
      ? 4_800
      : 0;
  const prefetchResultMaxChars = input.intent === "planning" ? 2_000 : 1_400;
  const memoryMaxItems = input.intent === "planning" ? 4 : 3;

  return { historyMaxChars, prefetchMaxChars, prefetchResultMaxChars, memoryMaxItems };
}

/**
 * Bound non-continuation history by dropping the oldest complete messages.
 * The latest user message is authoritative and is never shortened. Active
 * follow-up chains retain their existing bounded history because dropping a
 * title/date/time answer is more damaging than the token saving.
 */
export function fitChatHistoryWithinBudget(
  messages: readonly BudgetedChatMessage[],
  maxChars: number,
  preserveContinuity: boolean,
): BudgetedChatMessage[] {
  if (messages.length <= 1 || preserveContinuity) return [...messages];
  const result = [...messages];
  const size = () => result.reduce((sum, message) => sum + message.content.length, 0);
  while (result.length > 1 && size() > maxChars) {
    result.shift();
    while (result.length > 1 && result[0]?.role !== "user") result.shift();
  }
  return result;
}

const SEGMENT_IMPORTANCE_RANK: Record<PromptSegment["importance"], number> = {
  optional: 0,
  relevant: 1,
  required: 2,
};

/**
 * Shrink assembled prompt segments until system + messages + tools fit the
 * gateway input ceiling. The base system prompt is never dropped or
 * truncated; optional evidence goes first, then relevant, then required
 * segments are truncated (never dropped outright) as a last resort. This
 * replaces the hard AI_CONTEXT_TOO_LARGE failure for turns whose persisted
 * context (dialogue state, memories, workspace snapshots) grew large.
 */
export function fitChatPromptToBudget(input: {
  segments: readonly PromptSegment[];
  /** Chars already committed outside the system prompt (history + tool schemas). */
  nonSystemChars: number;
  maxInputChars: number;
}): { segments: PromptSegment[]; fitted: boolean; droppedCategories: string[] } {
  const overheadChars = 2500;
  const systemBudget = Math.max(0, input.maxInputChars - input.nonSystemChars - overheadChars);
  const sizeOf = (segments: readonly PromptSegment[]) =>
    segments.reduce((sum, segment) => sum + segment.content.length, 0) + Math.max(0, segments.length - 1) * 2;
  let segments = input.segments.map((segment) => ({ ...segment }));
  const droppedCategories: string[] = [];
  let fitted = false;
  while (sizeOf(segments) > systemBudget) {
    const candidates = segments.filter((segment) => segment.category !== "base_system_prompt");
    if (candidates.length === 0) break;
    candidates.sort((a, b) =>
      SEGMENT_IMPORTANCE_RANK[a.importance] - SEGMENT_IMPORTANCE_RANK[b.importance]
      || b.content.length - a.content.length);
    const victim = candidates[0]!;
    const overflow = sizeOf(segments) - systemBudget;
    if (victim.importance === "required" && victim.content.length > 2000) {
      const marker = "…[context trimmed to fit the AI input budget]";
      const allowed = victim.content.length - overflow - marker.length;
      if (allowed >= 1000 && allowed < victim.content.length) {
        victim.content = `${victim.content.slice(0, allowed)}${marker}`;
        fitted = true;
        continue;
      }
    }
    segments = segments.filter((segment) => segment !== victim);
    droppedCategories.push(victim.category);
    fitted = true;
  }
  return { segments, fitted, droppedCategories };
}

/** Provider usage is authoritative; this character estimate is attribution-only. */
export function estimateTokensFromChars(chars: number): number {
  return Math.max(0, Math.ceil(Math.max(0, chars) / 3));
}

function serializedChars(value: unknown): number {
  try {
    return JSON.stringify(value)?.length ?? 0;
  } catch {
    return 0;
  }
}

/**
 * Attribute request size without logging prompt text, user data, tool arguments,
 * or credentials. Per-segment token counts are estimates, not tokenizer output.
 */
export function buildPromptAttribution(input: {
  system: string;
  segments: readonly PromptSegment[];
  messages: readonly ProviderMessage[];
  tools: readonly ToolDefinition[];
  toolChoiceName?: string;
}): PromptAttribution {
  const systemChars = input.system.length;
  const historyChars = serializedChars(input.messages);
  const toolSchemaChars = serializedChars(input.tools);
  const toolResultChars = input.messages.reduce((total, message) => {
    if (message.role !== "tool") return total;
    return total + message.results.reduce((sum, result) => sum + result.content.length, 0);
  }, 0);
  const request = {
    system: input.system,
    messages: input.messages,
    tools: input.tools,
    ...(input.toolChoiceName ? { toolChoice: { name: input.toolChoiceName } } : {}),
  };
  const inputChars = serializedChars(request);
  const segments = input.segments.map((segment) => ({
    category: segment.category,
    chars: segment.content.length,
    estimatedTokens: estimateTokensFromChars(segment.content.length),
    importance: segment.importance,
  }));
  const accountedSystemChars = input.segments.reduce((sum, segment) => sum + segment.content.length, 0);
  const separatorChars = Math.max(0, systemChars - accountedSystemChars);
  if (separatorChars > 0) {
    segments.push({
      category: "system_separators_and_runtime_instructions",
      chars: separatorChars,
      estimatedTokens: estimateTokensFromChars(separatorChars),
      importance: "required",
    });
  }
  const nonToolHistoryChars = Math.max(0, historyChars - toolResultChars);
  if (nonToolHistoryChars > 0) {
    segments.push({
      category: "conversation_history",
      chars: nonToolHistoryChars,
      estimatedTokens: estimateTokensFromChars(nonToolHistoryChars),
      importance: "required",
    });
  }
  if (toolResultChars > 0) {
    segments.push({
      category: "tool_results_in_history",
      chars: toolResultChars,
      estimatedTokens: estimateTokensFromChars(toolResultChars),
      importance: "relevant",
    });
  }
  if (toolSchemaChars > 0) {
    segments.push({
      category: "tool_schemas",
      chars: toolSchemaChars,
      estimatedTokens: estimateTokensFromChars(toolSchemaChars),
      importance: "required",
    });
  }
  const overheadChars = Math.max(0, inputChars - systemChars - historyChars - toolSchemaChars);
  if (overheadChars > 0) {
    segments.push({
      category: "request_serialization_overhead",
      chars: overheadChars,
      estimatedTokens: estimateTokensFromChars(overheadChars),
      importance: "required",
    });
  }
  return {
    inputChars,
    estimatedInputTokens: estimateTokensFromChars(inputChars),
    systemChars,
    historyChars,
    toolSchemaChars,
    toolResultChars,
    segments,
  };
}
