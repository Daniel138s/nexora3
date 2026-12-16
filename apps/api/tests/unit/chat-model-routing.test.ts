import { describe, expect, it } from "vitest";
import { buildDialogueFrame } from "../../src/modules/ai/dialogue-intelligence.js";
import { selectAdaptiveModelHistory } from "../../src/modules/ai/conversation.js";
import {
  chatOutputBudgetForProfile,
  chooseChatModelProfile,
  shouldUseCompactActionPrompt,
} from "../../src/modules/ai/chat-model-routing.js";
import type { ChatMessage } from "../../src/modules/ai/chat.service.js";

describe("adaptive chat model routing", () => {
  it("uses the fast profile only for short tool-free standalone requests", () => {
    expect(chooseChatModelProfile({
      intent: "general_assistance",
      text: "سلام، خوبی؟",
      toolCount: 0,
      historyMessages: 1,
      hasContinuity: false,
      domainCount: 0,
    })).toMatchObject({ profile: "fast", reason: "short_tool_free_request" });
  });

  it("keeps write requests on the balanced profile", () => {
    expect(chooseChatModelProfile({
      intent: "workspace_change",
      text: "Create a task called Prepare release notes",
      toolCount: 1,
      historyMessages: 1,
      hasContinuity: false,
      domainCount: 1,
    }).profile).toBe("balanced");
  });

  it("escalates planning and multi-domain work to reasoning", () => {
    expect(chooseChatModelProfile({
      intent: "planning",
      text: "Plan my week",
      toolCount: 3,
      historyMessages: 4,
      hasContinuity: false,
      domainCount: 1,
    }).profile).toBe("reasoning");
    expect(chooseChatModelProfile({
      intent: "workspace_change",
      text: "Create a task and schedule it",
      toolCount: 3,
      historyMessages: 3,
      hasContinuity: false,
      domainCount: 2,
    }).profile).toBe("reasoning");
  });

  it("applies bounded output budgets without exceeding configured limits", () => {
    expect(chatOutputBudgetForProfile("fast", "general_assistance", 1200)).toBeLessThanOrEqual(512);
    expect(chatOutputBudgetForProfile("balanced", "workspace_change", 700)).toBeLessThanOrEqual(700);
    expect(chatOutputBudgetForProfile("reasoning", "planning", 1200)).toBe(1100);
  });

  it("uses the compact prompt only for safe first-turn create flows", () => {
    const base = {
      intent: "workspace_change" as const,
      toolNames: ["list_workspace_members", "create_task"],
      hasContinuity: false,
      hasPendingAction: false,
      hasDialogueState: false,
      hasConversationUnderstanding: false,
      hasWorkspaceContext: false,
      hasPrefetch: false,
      hasMemory: false,
      hasSituation: false,
    };
    expect(shouldUseCompactActionPrompt(base)).toBe(true);
    expect(shouldUseCompactActionPrompt({ ...base, hasContinuity: true })).toBe(false);
    expect(shouldUseCompactActionPrompt({ ...base, toolNames: ["delete_task"] })).toBe(false);
  });

  it("trims stale history on simple turns but preserves active clarification chains", () => {
    const messages: ChatMessage[] = [
      { role: "user", content: "Old question" },
      { role: "assistant", content: "Old answer" },
      { role: "user", content: "Another topic" },
      { role: "assistant", content: "Another answer" },
      { role: "user", content: "Explain this briefly" },
    ];
    const frame = buildDialogueFrame(messages);
    expect(selectAdaptiveModelHistory(messages, frame, "fast")).toEqual(messages.slice(frame.turnKind === "new_topic" ? -1 : -3));

    const clarification: ChatMessage[] = [
      { role: "user", content: "Create a task for tomorrow" },
      { role: "assistant", content: "What should I call it?" },
      { role: "user", content: "Study chemistry" },
    ];
    const clarificationFrame = buildDialogueFrame(clarification);
    expect(selectAdaptiveModelHistory(clarification, clarificationFrame, "fast")).toHaveLength(3);
  });
});
