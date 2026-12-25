import { describe, expect, it } from "vitest";
import {
  buildChatContextBudget,
  buildPromptAttribution,
  estimateTokensFromChars,
  fitChatHistoryWithinBudget,
  fitChatPromptToBudget,
  type PromptSegment,
} from "../../src/modules/ai/chat-context-budget.js";
import { shouldUseCompactReadPrompt } from "../../src/modules/ai/chat-model-routing.js";
import type { ProviderMessage, ToolDefinition } from "../../src/modules/ai/provider.js";

describe("chat context budget", () => {
  it("keeps planning evidence budget larger than ordinary insight context", () => {
    const planning = buildChatContextBudget({ intent: "planning", profile: "reasoning", hasContinuity: false });
    const insight = buildChatContextBudget({ intent: "workspace_insight", profile: "balanced", hasContinuity: false });
    expect(planning.prefetchMaxChars).toBeGreaterThan(insight.prefetchMaxChars);
    expect(planning.prefetchResultMaxChars).toBeGreaterThan(insight.prefetchResultMaxChars);
    expect(planning.memoryMaxItems).toBeGreaterThan(insight.memoryMaxItems);
  });

  it("does not assign prefetch budget to ordinary conversation or mutations", () => {
    for (const intent of ["general_assistance", "workspace_change"] as const) {
      const budget = buildChatContextBudget({ intent, profile: "balanced", hasContinuity: false });
      expect(budget.prefetchMaxChars).toBe(0);
    }
  });

  it("preserves the full active clarification chain even when the soft budget is small", () => {
    const messages = [
      { role: "user" as const, content: "Create a task for tomorrow" },
      { role: "assistant" as const, content: "What should I call it?" },
      { role: "user" as const, content: "Study chemistry" },
      { role: "assistant" as const, content: "What time?" },
      { role: "user" as const, content: "19:00 to 20:00" },
    ];
    expect(fitChatHistoryWithinBudget(messages, 100, true)).toEqual(messages);
  });

  it("drops oldest complete messages for a standalone request but never truncates the latest user message", () => {
    const messages = [
      { role: "user" as const, content: "old question" },
      { role: "assistant" as const, content: "old answer" },
      { role: "user" as const, content: "latest " + "x".repeat(500) },
    ];
    const fitted = fitChatHistoryWithinBudget(messages, 100, false);
    expect(fitted.at(-1)?.content).toBe(messages.at(-1)?.content);
    expect(fitted.reduce((sum, item) => sum + item.content.length, 0)).toBeGreaterThan(100);
  });

  it("separates tool results from ordinary history and includes required tool choice in the measured request", () => {
    const result = buildPromptAttribution({
      system: "read-only system",
      segments: [{ category: "base_system_prompt", content: "read-only system", importance: "required" }],
      messages: [
        { role: "user", text: "Find the task" },
        { role: "tool", results: [{ callId: "call-1", name: "list_tasks", content: "[{\"id\":\"task-1\"}]" }] },
      ],
      tools: [{ name: "list_tasks", description: "Read tasks", inputSchema: { type: "object" } }],
      toolChoiceName: "list_tasks",
    });
    expect(result.toolResultChars).toBeGreaterThan(0);
    expect(result.segments.some((item) => item.category === "tool_results_in_history")).toBe(true);
    expect(result.inputChars).toBeGreaterThan(0);
  });

  it("attributes prompt components without exposing their content", () => {
    const messages: ProviderMessage[] = [{ role: "user", text: "show my tasks" }];
    const tools: ToolDefinition[] = [{ name: "list_tasks", description: "Read tasks", inputSchema: { type: "object" } }];
    const result = buildPromptAttribution({
      system: "system\n\nsemantic",
      segments: [
        { category: "base_system_prompt", content: "system", importance: "required" },
        { category: "semantic_intent", content: "semantic", importance: "relevant" },
      ],
      messages,
      tools,
    });
    expect(result.inputChars).toBeGreaterThan(0);
    expect(result.estimatedInputTokens).toBe(estimateTokensFromChars(result.inputChars));
    expect(result.segments.map((item) => item.category)).toEqual([
      "base_system_prompt",
      "semantic_intent",
      "system_separators_and_runtime_instructions",
      "conversation_history",
      "tool_schemas",
      "request_serialization_overhead",
    ]);
    expect(JSON.stringify(result)).not.toContain("show my tasks");
  });
});

describe("fitChatPromptToBudget (v18.94)", () => {
  const seg = (category: string, chars: number, importance: PromptSegment["importance"]): PromptSegment => ({
    category,
    content: "x".repeat(chars),
    importance,
  });

  it("is a no-op when the prompt already fits", () => {
    const segments = [seg("base_system_prompt", 1000, "required"), seg("memory_context_personal", 500, "optional")];
    const result = fitChatPromptToBudget({ segments, nonSystemChars: 2000, maxInputChars: 240_000 });
    expect(result.fitted).toBe(false);
    expect(result.segments).toEqual(segments);
    expect(result.droppedCategories).toEqual([]);
  });

  it("drops optional evidence before relevant and required segments, never the base prompt", () => {
    const segments = [
      seg("base_system_prompt", 1000, "required"),
      seg("persisted_dialogue_state", 50_000, "required"),
      seg("prefetched_workspace_data", 40_000, "relevant"),
      seg("memory_context_personal", 30_000, "optional"),
    ];
    const result = fitChatPromptToBudget({ segments, nonSystemChars: 70_000, maxInputChars: 100_000 });
    expect(result.fitted).toBe(true);
    const categories = result.segments.map((segment) => segment.category);
    expect(categories).toContain("base_system_prompt");
    expect(categories).not.toContain("memory_context_personal");
    expect(categories).not.toContain("prefetched_workspace_data");
    const total = result.segments.reduce((sum, segment) => sum + segment.content.length, 0);
    expect(total + 70_000).toBeLessThanOrEqual(100_000);
  });

  it("truncates an oversized required segment instead of dropping it entirely", () => {
    const segments = [
      seg("base_system_prompt", 1000, "required"),
      seg("persisted_dialogue_state", 60_000, "required"),
    ];
    const result = fitChatPromptToBudget({ segments, nonSystemChars: 10_000, maxInputChars: 30_000 });
    expect(result.fitted).toBe(true);
    const state = result.segments.find((segment) => segment.category === "persisted_dialogue_state");
    expect(state).toBeDefined();
    expect(state!.content.length).toBeLessThan(60_000);
    expect(state!.content).toContain("[context trimmed to fit the AI input budget]");
    expect(result.droppedCategories).not.toContain("persisted_dialogue_state");
  });

  it("keeps the base prompt even when nothing else can make the prompt fit", () => {
    const segments = [seg("base_system_prompt", 5000, "required")];
    const result = fitChatPromptToBudget({ segments, nonSystemChars: 90_000, maxInputChars: 10_000 });
    expect(result.segments.map((segment) => segment.category)).toEqual(["base_system_prompt"]);
    expect(result.segments[0]!.content).toHaveLength(5000);
  });
});

describe("compact read-only prompt eligibility", () => {
  const base = {
    intent: "workspace_insight" as const,
    toolNames: ["list_tasks"],
    hasContinuity: false,
    hasPendingAction: false,
    hasDialogueState: false,
    hasConversationUnderstanding: false,
    hasWorkspaceContext: false,
    hasPrefetch: false,
    hasMemory: false,
    hasSituation: false,
  };

  it("allows one safe read-only tool", () => {
    expect(shouldUseCompactReadPrompt(base)).toBe(true);
  });

  it("rejects writes, multiple tools, planning and active context", () => {
    expect(shouldUseCompactReadPrompt({ ...base, toolNames: ["delete_task"] })).toBe(false);
    expect(shouldUseCompactReadPrompt({ ...base, toolNames: ["list_tasks", "list_goals"] })).toBe(false);
    expect(shouldUseCompactReadPrompt({ ...base, hasContinuity: true })).toBe(false);
    expect(shouldUseCompactReadPrompt({ ...base, intent: "planning" })).toBe(false);
  });
});
