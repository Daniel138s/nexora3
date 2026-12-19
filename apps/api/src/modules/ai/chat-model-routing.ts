import type { ChatContextIntent } from "./chat-context-router.js";
import { chatOutputBudget } from "./chat-context-router.js";

export type AiChatModelProfile = "fast" | "balanced" | "reasoning";

export type ChatModelRoutingInput = {
  intent: ChatContextIntent;
  text: string;
  toolCount: number;
  historyMessages: number;
  hasContinuity: boolean;
  domainCount: number;
  hasConversationUnderstanding?: boolean;
  hasWorkspaceContext?: boolean;
  hasPrefetch?: boolean;
};

export type ChatModelRoutingDecision = {
  profile: AiChatModelProfile;
  reason: string;
};

const DETAIL_CUE = /(?:\b(?:in detail|detailed|thoroughly|step by step|with examples|comprehensive|compare|evaluate|strategy|roadmap|optimi[sz]e)\b|با جزئیات|مفصل|مرحله به مرحله|قدم به قدم|با مثال|مقایسه|تحلیل عمیق|استراتژی|نقشه راه|بهینه.?سازی)/iu;
const COMPLEX_CUE = /(?:\b(?:plan|replan|prioriti[sz]e|forecast|capacity|risk|dependencies|multi.?step|across projects|across teams|quarterly|monthly|yearly)\b|برنامه.?ریزی|دوباره برنامه.?ریزی|اولویت.?بندی|پیش.?بینی|ظرفیت|ریسک|وابستگی|چندمرحله|چند.?مرحله|بین.?تیمی|فصلی|ماهانه|سالانه)/iu;

/**
 * Selects a model tier from deterministic product signals. The profile only
 * changes the primary model when an explicit profile model is configured;
 * otherwise the existing primary model is retained.
 */
export function chooseChatModelProfile(input: ChatModelRoutingInput): ChatModelRoutingDecision {
  const text = input.text.trim();
  if (input.intent === "planning") return { profile: "reasoning", reason: "planning_intent" };
  if (input.domainCount >= 2) return { profile: "reasoning", reason: "multi_domain_request" };
  if (DETAIL_CUE.test(text) || COMPLEX_CUE.test(text)) return { profile: "reasoning", reason: "explicit_complexity_signal" };
  if (input.toolCount >= 4 || input.historyMessages >= 7) return { profile: "reasoning", reason: "large_tool_or_context_scope" };
  if (input.hasConversationUnderstanding && input.hasContinuity) {
    return { profile: "reasoning", reason: "ambiguous_multi_turn_understanding" };
  }
  if (input.intent === "general_assistance" && input.toolCount === 0 && text.length <= 320 && !input.hasContinuity) {
    return { profile: "fast", reason: "short_tool_free_request" };
  }
  return { profile: "balanced", reason: input.toolCount > 0 ? "tool_enabled_request" : "standard_request" };
}

/** Keep response budgets proportional to the request while respecting the global cap. */
export function chatOutputBudgetForProfile(
  profile: AiChatModelProfile,
  intent: ChatContextIntent,
  configuredLimit: number,
  text = "",
): number {
  const base = chatOutputBudget(intent, configuredLimit, text);
  const profileCap = profile === "fast" ? 512 : profile === "balanced" ? 896 : configuredLimit;
  const preferred = profile === "reasoning" ? Math.max(base, intent === "planning" ? 1100 : 960) : Math.min(base, profileCap);
  return Math.max(128, Math.min(configuredLimit, preferred));
}

export function shouldUseCompactActionPrompt(input: {
  intent: ChatContextIntent;
  toolNames: readonly string[];
  hasContinuity: boolean;
  hasPendingAction: boolean;
  hasDialogueState: boolean;
  hasConversationUnderstanding: boolean;
  hasWorkspaceContext: boolean;
  hasPrefetch: boolean;
  hasMemory: boolean;
  hasSituation: boolean;
}): boolean {
  if (input.intent !== "workspace_change" || input.toolNames.length === 0 || input.toolNames.length > 2) return false;
  if (input.hasContinuity || input.hasPendingAction || input.hasDialogueState || input.hasConversationUnderstanding) return false;
  if (input.hasWorkspaceContext || input.hasPrefetch || input.hasMemory || input.hasSituation) return false;
  const allowed = new Set(["create_task", "create_routine", "commit_schedule", "list_workspace_members"]);
  return input.toolNames.every((name) => allowed.has(name))
    && input.toolNames.some((name) => ["create_task", "create_routine", "commit_schedule"].includes(name));
}

/**
 * A compact read-only system prompt is safe for a small set of registered read
 * tools when no planning, continuity, memory, or extra evidence is required.
 * Mutating tools are never eligible; the prompt adds rules for each selected domain.
 */
export function shouldUseCompactReadPrompt(input: {
  intent: ChatContextIntent;
  toolNames: readonly string[];
  hasContinuity: boolean;
  hasPendingAction: boolean;
  hasDialogueState: boolean;
  hasConversationUnderstanding: boolean;
  hasWorkspaceContext: boolean;
  hasPrefetch: boolean;
  hasMemory: boolean;
  hasSituation: boolean;
}): boolean {
  if (input.intent !== "workspace_insight" || input.toolNames.length === 0 || input.toolNames.length > 3) return false;
  if (input.hasContinuity || input.hasPendingAction || input.hasDialogueState || input.hasConversationUnderstanding) return false;
  if (input.hasWorkspaceContext || input.hasPrefetch || input.hasMemory || input.hasSituation) return false;
  const safeReadTools = new Set([
    "list_my_work_tasks", "list_tasks", "list_goals", "list_projects",
    "get_my_work_calendar", "get_calendar", "list_routines", "get_progress",
    "get_focus_insights", "list_workspace_members", "get_team_analytics", "goal_intelligence",
    "get_project_timeline", "search_documents",
  ]);
  return input.toolNames.every((toolName) => safeReadTools.has(toolName));
}

