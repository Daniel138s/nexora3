import { CHAT_SYSTEM, CHAT_SYSTEM_READ_COMPACT } from "../src/modules/ai/prompts.js";
import { buildChatContextBudget } from "../src/modules/ai/chat-context-budget.js";

const promptOptions = {
  locale: "en",
  today: "2026-12-13",
  timezone: "UTC",
  currentLocalDateTime: "2026-12-13T12:00:00Z",
};
const fullReadPromptChars = CHAT_SYSTEM(promptOptions).length;
const compactReadPromptChars = CHAT_SYSTEM_READ_COMPACT(promptOptions).length;
const presets = [
  { name: "simple_conversation", input: { intent: "general_assistance" as const, profile: "fast" as const, hasContinuity: false } },
  { name: "workspace_insight", input: { intent: "workspace_insight" as const, profile: "balanced" as const, hasContinuity: false } },
  { name: "planning", input: { intent: "planning" as const, profile: "reasoning" as const, hasContinuity: false } },
  { name: "active_continuation", input: { intent: "workspace_change" as const, profile: "balanced" as const, hasContinuity: true } },
];

console.log(JSON.stringify({
  check: "nexora-ai-context-budget",
  mode: "offline_static_configuration",
  generatedAt: new Date().toISOString(),
  readOnlyPrompt: {
    fullChars: fullReadPromptChars,
    compactChars: compactReadPromptChars,
    reductionPercent: Number(((1 - compactReadPromptChars / fullReadPromptChars) * 100).toFixed(1)),
  },
  budgets: presets.map((preset) => ({ name: preset.name, ...buildChatContextBudget(preset.input) })),
  notes: [
    "Character-based token attribution is approximate; provider-reported usage remains authoritative.",
    "Active clarification chains keep their full bounded history even when that exceeds the soft profile budget.",
    "The compact read-only prompt is eligible only for one allowlisted read tool and no active dialogue or extra context.",
    "No provider is called and no database data is read or changed by this check.",
  ],
}, null, 2));
