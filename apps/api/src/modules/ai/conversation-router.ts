import {
  conversationUnderstandingRoute,
  conversationUnderstandingSemanticFrame,
  type ConversationUnderstanding,
} from "./conversation-understanding.js";
import { CHAT_TOOL_CATALOG, CORE_READ_TOOL_NAMES, type ChatContextIntent } from "./chat-context-router.js";
import type { SemanticIntentFrame } from "./semantic-intent.js";

export type ConversationPlanInput = {
  contextText: string;
  deterministicIntent: ChatContextIntent;
  deterministicSemanticIntent: SemanticIntentFrame;
  understanding: ConversationUnderstanding | null;
};

export type ConversationPlan = {
  intent: ChatContextIntent;
  semanticIntent: SemanticIntentFrame;
  selectedToolNames: string[];
  blocksUnconfirmedWrite: boolean;
  trustedUnderstanding: ConversationUnderstanding | null;
};

/**
 * The single routing decision point for the chat turn.
 *
 * Deterministic intent is a fast candidate, model understanding can refine it,
 * and only this resolver decides which tools are exposed. A model-classified
 * hypothetical/inferred write suppresses deterministic write candidates too.
 */
export function resolveConversationPlan(input: ConversationPlanInput): ConversationPlan {
  const understanding = input.understanding;
  const trustedUnderstanding = understanding && understanding.confidence >= 0.72
    ? understanding
    : null;
  const modelMutationActions = new Set([
    "create",
    "update",
    "delete",
    "complete",
    "assign",
    "schedule",
    "reschedule",
  ]);
  const modelPlanningProposal = Boolean(
    understanding
    && ["plan", "schedule", "reschedule"].includes(understanding.action)
    && understanding.operation === "planning",
  );
  const blocksUnconfirmedWrite = Boolean(
    understanding
    && understanding.confidence >= 0.72
    && modelMutationActions.has(understanding.action)
    && !modelPlanningProposal
    && (
      (understanding.operation !== "write" && understanding.operation !== "mixed")
      || understanding.explicitness !== "explicit"
    ),
  );

  const modelIntent = conversationUnderstandingRoute(understanding);
  const intent: ChatContextIntent = blocksUnconfirmedWrite
    ? "general_assistance"
    : modelIntent ?? input.deterministicIntent;
  const interpretedSemanticIntent = conversationUnderstandingSemanticFrame(
    understanding,
    input.deterministicSemanticIntent,
  );
  const semanticIntent: SemanticIntentFrame = blocksUnconfirmedWrite
    ? {
        ...interpretedSemanticIntent,
        route: "general_assistance",
        action: "unknown",
        actions: ["unknown"],
        operation: "unknown",
        explicitMutation: false,
        requiresClarification: true,
        evidence: [...interpretedSemanticIntent.evidence, "unconfirmed-write-blocked"],
      }
    : interpretedSemanticIntent;
  // Agent-first offering (v18.93): the agent always sees the complete
  // toolbox and picks tools itself from the wording, conversation and tool
  // descriptions — no keyword-based selection any more. An unconfirmed
  // (inferred/hypothetical) write still cannot prepare actions — reads only,
  // so the model can look things up and ask one clarifying question. This
  // block is a safety gate derived from the understanding model's
  // explicitness, never from regexes over the user's text.
  const selectedToolNames = blocksUnconfirmedWrite
    ? [...CORE_READ_TOOL_NAMES]
    : [...CHAT_TOOL_CATALOG];

  return {
    intent,
    semanticIntent,
    selectedToolNames,
    blocksUnconfirmedWrite,
    trustedUnderstanding,
  };
}
