import {
  conversationUnderstandingRoute,
  conversationUnderstandingSemanticFrame,
  conversationUnderstandingTools,
  type ConversationUnderstanding,
} from "./conversation-understanding.js";
import { selectChatToolNames, type ChatContextIntent } from "./chat-context-router.js";
import type { SemanticIntentFrame } from "./semantic-intent.js";
import { discoverTools, interpretTurn, recordRoutingDivergence, routingMode } from "./routing/native-routing.js";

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
  const deterministicTools = blocksUnconfirmedWrite
    ? []
    : [...new Set([
        ...selectChatToolNames(intent, input.contextText),
        ...conversationUnderstandingTools(understanding),
      ])];

  // Phase 2A: interpretation and tool discovery. Shadow mode measures the difference
  // without changing behaviour; `on` replaces the bucket-based exposure. Authorization
  // is untouched either way — execution-time policy and approval still decide.
  const mode = routingMode();
  let finalIntent = intent;
  let selectedToolNames = deterministicTools;
  if (mode !== "off") {
    const native = interpretTurn({
      deterministicIntent: input.deterministicIntent,
      semantic: semanticIntent,
      understanding: understanding
        ? {
            route: conversationUnderstandingRoute(understanding) ?? undefined,
            action: understanding.action,
            operation: understanding.operation,
            explicitness: understanding.explicitness,
            confidence: understanding.confidence,
          }
        : null,
    });
    const discovery = discoverTools({
      text: input.contextText,
      semantic: semanticIntent,
      interpretation: native,
      pinned: deterministicTools,
    });
    if (mode === "on" && !blocksUnconfirmedWrite) {
      finalIntent = native.intent;
      selectedToolNames = discovery.names;
    }
    if (native.intent !== intent || discovery.names.join(",") !== deterministicTools.join(",")) {
      recordRoutingDivergence({ intent, proposed: native.intent, shadow: discovery.names.join(",") });
    }
  }

  return {
    intent: finalIntent,
    semanticIntent,
    selectedToolNames,
    blocksUnconfirmedWrite,
    trustedUnderstanding,
  };
}
