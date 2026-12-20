import { describe, expect, it } from "vitest";
import { blocksDraftAuthorization, resolveChatContextIntent, selectChatToolNames } from "../../src/modules/ai/chat-context-router.js";
import { buildDialogueFrame } from "../../src/modules/ai/dialogue-intelligence.js";
import { isApprovalToolAuthorized, isDraftToolAuthorized } from "../../src/modules/ai/ai-tool-authorization.js";
import { classifySemanticIntent } from "../../src/modules/ai/semantic-intent.js";
import { analyzeUserUtterance } from "../../src/modules/ai/user-utterance.js";

const WRITE_TOOLS = ["propose_schedule", "propose_reschedule", "commit_schedule"];
function trace(text: string) {
  const messages = [{ role: "user" as const, content: text }];
  const route = resolveChatContextIntent(messages, buildDialogueFrame(messages));
  const tools = selectChatToolNames(route, text);
  const context = {
    intent: classifySemanticIntent(text),
    requestText: text,
    blockedByUserRestriction: blocksDraftAuthorization(text),
  };
  return {
    mode: analyzeUserUtterance(text).mode,
    route,
    tools,
    drafts: WRITE_TOOLS.slice(0, 2).filter((tool) => isDraftToolAuthorized(tool, context)),
    approvals: WRITE_TOOLS.slice(2).filter((tool) => isApprovalToolAuthorized(tool, context)),
  };
}

describe("agency and delegation contrast", () => {
  it.each([
    "Should I plan my day tomorrow?",
    "I want to plan my day myself.",
    "I don't want you to plan my day tomorrow.",
    "What if I replan my schedule tomorrow?",
    "How do I organize my schedule tomorrow?",
    "Could you explain the phrase ‘plan my day’ to me?",
  ])("does not authorize a schedule mutation for non-delegated intent: %s", (text) => {
    const result = trace(text);
    expect(result.tools.filter((name) => WRITE_TOOLS.includes(name))).toEqual([]);
    expect(result.drafts).toEqual([]);
    expect(result.approvals).toEqual([]);
  });

  it.each([
    "Can you plan my day tomorrow?",
    "Please plan my schedule for tomorrow.",
  ])("authorizes the matching proposal only for an explicit request to the assistant: %s", (text) => {
    const result = trace(text);
    expect(result.tools).toContain("propose_schedule");
    expect(result.tools).not.toContain("commit_schedule");
    expect(result.drafts).toEqual(["propose_schedule"]);
    expect(result.approvals).toEqual([]);
  });

  it("does not interpret a question mark alone as a veto", () => {
    const result = trace("Could you plan my day tomorrow?");
    expect(result.route).toBe("planning");
    expect(result.drafts).toEqual(["propose_schedule"]);
    expect(result.tools).not.toContain("commit_schedule");
  });
});
