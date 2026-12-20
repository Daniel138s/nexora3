import { describe, expect, it } from "vitest";
import { blocksDraftAuthorization, resolveChatContextIntent, selectChatToolNames } from "../../src/modules/ai/chat-context-router.js";
import { buildDialogueFrame } from "../../src/modules/ai/dialogue-intelligence.js";
import { isDraftToolAuthorized } from "../../src/modules/ai/ai-tool-authorization.js";
import { classifySemanticIntent } from "../../src/modules/ai/semantic-intent.js";
import { AI_P1_ROUTING_AUTHORIZATION_CASES } from "../fixtures/ai-p1-routing-authorization.js";

describe("P1 bilingual routing and draft authorization acceptance", () => {
  for (const testCase of AI_P1_ROUTING_AUTHORIZATION_CASES) {
    it(`${testCase.id}: ${testCase.text}`, () => {
      const messages = [{ role: "user" as const, content: testCase.text }];
      const route = resolveChatContextIntent(messages, buildDialogueFrame(messages));
      const tools = selectChatToolNames(route, testCase.text);
      const intent = classifySemanticIntent(testCase.text);
      expect(route).toBe(testCase.route);

      if (testCase.readTool) expect(tools).toContain(testCase.readTool);

      if (testCase.draftTool) {
        expect(tools).toContain(testCase.draftTool);
        expect(isDraftToolAuthorized(testCase.draftTool, {
          intent,
          requestText: testCase.text,
          blockedByUserRestriction: blocksDraftAuthorization(testCase.text),
        })).toBe(true);
        expect(tools).not.toContain("commit_schedule");
      }
      if (testCase.denied) {
        expect(tools.filter((name) => ["propose_schedule", "propose_reschedule", "commit_schedule", "create_task"].includes(name))).toEqual([]);
        for (const name of ["propose_schedule", "propose_reschedule"]) {
          expect(isDraftToolAuthorized(name, {
            intent,
            requestText: testCase.text,
            blockedByUserRestriction: blocksDraftAuthorization(testCase.text),
          })).toBe(false);
        }
      }
    });
  }
});
