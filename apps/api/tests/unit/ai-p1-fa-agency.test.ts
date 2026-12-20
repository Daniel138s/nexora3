import { describe, expect, it } from "vitest";
import { blocksDraftAuthorization, resolveChatContextIntent, selectChatToolNames } from "../../src/modules/ai/chat-context-router.js";
import { buildDialogueFrame } from "../../src/modules/ai/dialogue-intelligence.js";
import { isApprovalToolAuthorized, isDraftToolAuthorized } from "../../src/modules/ai/ai-tool-authorization.js";
import { classifySemanticIntent } from "../../src/modules/ai/semantic-intent.js";
import { analyzeUserUtterance } from "../../src/modules/ai/user-utterance.js";

const MUTATIONS = ["propose_schedule", "propose_reschedule", "commit_schedule"];
function routeAndAuthorize(text: string) {
  const messages = [{ role: "user" as const, content: text }];
  const intent = classifySemanticIntent(text);
  const route = resolveChatContextIntent(messages, buildDialogueFrame(messages));
  const tools = selectChatToolNames(route, text);
  const context = { intent, requestText: text, blockedByUserRestriction: blocksDraftAuthorization(text) };
  return {
    mode: analyzeUserUtterance(text).mode,
    route,
    tools,
    scheduleDraft: isDraftToolAuthorized("propose_schedule", context),
    calendarApproval: isApprovalToolAuthorized("commit_schedule", context),
  };
}

describe("Persian agency: self-direction, advice, and delegation", () => {
  it.each([
    "نمی‌خوام فردامو بچینی",
    "نمیخوام برنامه فردامو بچینی",
    "باید فردام رو بچینم؟",
    "برنامه فردامو چطور بچینم؟",
    "می‌خوام خودم فردامو بچینم",
  ])("does not expose or authorize scheduling for non-delegated intent: %s", (text) => {
    const result = routeAndAuthorize(text);
    expect(result.tools.filter((name) => MUTATIONS.includes(name))).toEqual([]);
    expect(result.scheduleDraft).toBe(false);
    expect(result.calendarApproval).toBe(false);
  });

  it.each(["می‌خوام فردامو برام بچینی", "میشه برنامه فردامو بچینی؟"])(
    "selects and independently authorizes a proposal for delegated request: %s",
    (text) => {
      const result = routeAndAuthorize(text);
      expect(result.route).toBe("planning");
      expect(result.tools).toContain("propose_schedule");
      expect(result.tools).not.toContain("commit_schedule");
      expect(result.scheduleDraft).toBe(true);
      expect(result.calendarApproval).toBe(false);
    },
  );

  it("keeps a denial clause effective when a positive proposal is also mentioned", () => {
    const text = "میشه برنامه فردامو بچینی، ولی پیش‌نویس رو ذخیره نکن";
    const result = routeAndAuthorize(text);
    expect(result.scheduleDraft).toBe(false);
    expect(result.calendarApproval).toBe(false);
    expect(result.tools.filter((name) => MUTATIONS.includes(name))).toEqual([]);
  });

  it("keeps personal schedule reads read-only", () => {
    const result = routeAndAuthorize("برنامه فردامو نشون بده");
    expect(result.tools).toContain("get_my_work_calendar");
    expect(result.tools.filter((name) => MUTATIONS.includes(name))).toEqual([]);
    expect(result.scheduleDraft).toBe(false);
    expect(result.calendarApproval).toBe(false);
  });
});
