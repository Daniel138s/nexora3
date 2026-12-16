import type { AiChatModelProfile } from "./chat-model-routing.js";
import type { SemanticIntentFrame } from "./semantic-intent.js";

export type AgentModelRoutingInput = {
  objective: string;
  intent: SemanticIntentFrame;
  roundsUsed: number;
  toolCallsUsed: number;
  conversationMessages: number;
};

export type AgentModelRoutingDecision = {
  profile: AiChatModelProfile;
  reason: string;
};

const COMPLEXITY_CUE = /(?:\b(?:in detail|detailed|thorough|comprehensive|step by step|multi.?step|across projects|across teams|prioriti[sz]e|forecast|capacity|dependencies|risk|replan|optimi[sz]e|strategy|roadmap|analy[sz]e)\b|با جزئیات|مفصل|قدم به قدم|مرحله به مرحله|چندمرحله|چند مرحله|بین پروژه|بین تیم|اولویت.?بندی|پیش.?بینی|ظرفیت|وابستگی|ریسک|بازبرنامه.?ریزی|بهینه.?سازی|استراتژی|نقشه راه|تحلیل)/iu;
const BROAD_READ_CUE = /(?:\b(?:all|every|entire|full|complete|everything)\b|همه|تمام|کامل|جزئیات)/iu;

/**
 * Agent Center routing is deliberately more conservative than chat routing.
 * Fast is reserved for short, confident, read-only, single-domain missions.
 * Any mutation remains at least balanced; planning and multi-domain work use
 * reasoning. Long-running missions can be escalated as their scope expands.
 */
export function chooseAgentModelProfile(input: AgentModelRoutingInput): AgentModelRoutingDecision {
  const objective = input.objective.trim();
  const { intent } = input;

  if (intent.route === "planning" || intent.operation === "planning" || intent.operation === "mixed") {
    return { profile: "reasoning", reason: "planning_or_mixed_operation" };
  }
  if (intent.domains.length >= 2 || intent.actions.length >= 2) {
    return { profile: "reasoning", reason: "multi_domain_or_multi_action_mission" };
  }
  if (COMPLEXITY_CUE.test(objective)) {
    return { profile: "reasoning", reason: "explicit_complexity_signal" };
  }
  if (intent.requiresClarification || intent.confidence < 0.5) {
    return { profile: "reasoning", reason: "ambiguous_mission" };
  }
  if (input.roundsUsed >= 4 || input.toolCallsUsed >= 10) {
    return { profile: "reasoning", reason: "expanded_agent_execution" };
  }

  const isNarrowRead = intent.operation === "read"
    && !intent.explicitMutation
    && intent.domains.length <= 1
    && intent.confidence >= 0.7
    && intent.actions.length <= 1
    && (intent.actions.length === 0 || intent.actions.every((action) => action === "inspect" || action === "explain"));

  if (isNarrowRead
    && objective.length <= 260
    && !intent.hasTemporalReference
    && !BROAD_READ_CUE.test(objective)
    && input.roundsUsed <= 1
    && input.toolCallsUsed <= 1
    && (input.conversationMessages <= 1 || (input.roundsUsed === 1 && input.conversationMessages <= 3))) {
    return { profile: "fast", reason: "short_confident_read_only_mission" };
  }

  if (input.roundsUsed >= 2 || input.toolCallsUsed >= 4 || input.conversationMessages > 5) {
    return { profile: "balanced", reason: "mission_scope_expanded" };
  }

  return {
    profile: "balanced",
    reason: intent.explicitMutation ? "mutation_requires_reliable_tool_selection" : "standard_agent_mission",
  };
}

/** Keep Agent output budgets bounded for simple reads without constraining reasoning missions. */
export function agentOutputBudgetForProfile(profile: AiChatModelProfile, configuredLimit: number): number {
  const profileCap = profile === "fast" ? 512 : profile === "balanced" ? 768 : configuredLimit;
  return Math.max(128, Math.min(configuredLimit, profileCap));
}
