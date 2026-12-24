import { describe, expect, it } from "vitest";
import { isApprovalToolAuthorized, type DraftAuthorizationContext } from "../../src/modules/ai/ai-tool-authorization.js";
import { authorizationTextForTurn, blocksDraftAuthorization } from "../../src/modules/ai/chat-context-router.js";
import { classifySemanticIntent, type SemanticIntentFrame } from "../../src/modules/ai/semantic-intent.js";
import { analyzeUserUtterance } from "../../src/modules/ai/user-utterance.js";

/**
 * Deterministic chat paths may authorise an approval from a target they looked
 * up in server data (a task or calendar block they verified). These tests pin
 * the boundary: whatever the caller verified, the user's own turn must still be
 * an affirmative write request.
 */
function verifiedFrame(text: string, domains: SemanticIntentFrame["domains"], action: SemanticIntentFrame["action"]): SemanticIntentFrame {
  const base = classifySemanticIntent(text);
  return { ...base, domains: [...new Set([...base.domains, ...domains])], action, actions: [...new Set([...base.actions, action])] };
}

const context = (text: string, frame: SemanticIntentFrame): DraftAuthorizationContext => ({
  intent: frame,
  requestText: text,
  blockedByUserRestriction: blocksDraftAuthorization(text),
});

describe("verified-target authorization", () => {
  it("authorises a calendar move the server verified even when the answer only carries the time", () => {
    const answer = "۱۹ تا ۲۱";
    const requestText = authorizationTextForTurn("زمانشو تغییر بده", answer);
    expect(requestText).toBe("زمانشو تغییر بده\n۱۹ تا ۲۱");
    expect(isApprovalToolAuthorized("update_calendar_block", context(requestText, verifiedFrame(requestText, ["calendar"], "reschedule")))).toBe(true);
  });

  it("authorises deleting a task the server verified when the user points at it with a pronoun", () => {
    const text = "حذفش کن";
    expect(analyzeUserUtterance(text).mode).toBe("command");
    expect(isApprovalToolAuthorized("delete_task", context(text, verifiedFrame(text, ["task"], "delete")))).toBe(true);
  });

  it.each(["چطور زمانشو تغییر بدم؟", "اگر بخوام حذفش کنم؟", "حذفش نکن"])(
    "refuses a verified target when the turn itself is not a request to write: %s",
    (text) => {
      const frame = verifiedFrame(text, ["calendar", "task"], "delete");
      expect(isApprovalToolAuthorized("delete_task", context(text, frame))).toBe(false);
      expect(isApprovalToolAuthorized("update_calendar_block", context(text, frame))).toBe(false);
      expect(isApprovalToolAuthorized("commit_schedule", context(text, frame))).toBe(false);
    },
  );

  it("keeps the answers of the current step and drops an earlier unrelated verb", () => {
    const chain = ["برای فردا ساعت ۱۷ تا ۱۸ یک تسک با موضوع شیمی ۱۳ بساز", "زمانشو تغییر بده", "۱۹ تا ۲۱"].join("\n");
    const requestText = authorizationTextForTurn(chain, "۱۹ تا ۲۱");
    expect(requestText).not.toContain("بساز");
    expect(classifySemanticIntent(requestText).action).not.toBe("create");
  });

  it("carries every answer given since the initiating directive", () => {
    const chain = ["یک جلسه توی تقویم بذار", "عنوانش چی باشه؟", "مرور هفتگی"].join("\n");
    expect(authorizationTextForTurn(chain, "مرور هفتگی")).toBe(chain);
  });

  it("still refuses writes when the latest turn forbids them", () => {
    expect(blocksDraftAuthorization("حذفش نکن")).toBe(true);
    expect(blocksDraftAuthorization("تغییرش نده")).toBe(true);
    expect(blocksDraftAuthorization("حذف کن")).toBe(false);
  });
});
