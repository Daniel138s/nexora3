import { describe, expect, it } from "vitest";
import { HISTORY_LIMITS, trimConversation } from "../../src/modules/ai/conversation.js";
import { isRetryingPendingTurn } from "../../src/modules/ai/conversation.js";
import type { ChatMessage } from "../../src/modules/ai/chat.service.js";

const turn = (i: number, size = 10): ChatMessage[] => [
  { role: "user", content: `q${i} ${"x".repeat(size)}` },
  { role: "assistant", content: `a${i} ${"y".repeat(size)}` },
];

describe("trimConversation", () => {
  it("returns short conversations unchanged", () => {
    const messages = [...turn(1), { role: "user", content: "next" } as ChatMessage];
    expect(trimConversation(messages)).toEqual(messages);
  });

  it("keeps only the most recent messages and always starts with a user message", () => {
    const messages = [...Array.from({ length: 8 }, (_, i) => turn(i)).flat(), { role: "user", content: "last" } as ChatMessage];
    const result = trimConversation(messages);
    expect(result.length).toBeLessThanOrEqual(HISTORY_LIMITS.maxMessages);
    expect(result[0]?.role).toBe("user");
    expect(result.at(-1)?.content).toBe("last");
  });

  it("shortens older long messages but never the final user message", () => {
    const long = "z".repeat(8000);
    const messages: ChatMessage[] = [
      { role: "user", content: "hello" },
      { role: "assistant", content: long },
      { role: "user", content: "z".repeat(3000) },
    ];
    const result = trimConversation(messages);
    expect(result[1]?.content.length).toBeLessThan(HISTORY_LIMITS.olderAssistantChars + 20);
    expect(result[1]?.content).toContain("[shortened]");
    expect(result.at(-1)?.content).toBe("z".repeat(3000));
  });

  it("drops the oldest turns when aggregate history exceeds the total budget", () => {
    const messages: ChatMessage[] = [
      { role: "user", content: "a".repeat(5000) },
      { role: "assistant", content: "b".repeat(5000) },
      { role: "user", content: "c".repeat(5000) },
      { role: "assistant", content: "d".repeat(5000) },
      { role: "user", content: "e".repeat(5000) },
      { role: "assistant", content: "f".repeat(5000) },
      { role: "user", content: "g".repeat(5000) },
      { role: "assistant", content: "h".repeat(5000) },
      { role: "user", content: "latest request" },
    ];
    const result = trimConversation(messages);
    expect(result.at(-1)?.content).toBe("latest request");
    expect(result[0]?.role).toBe("user");
    expect(result.reduce((sum, message) => sum + message.content.length, 0)).toBeLessThanOrEqual(HISTORY_LIMITS.maxTotalChars);
  });

  it("does not mutate its input", () => {
    const messages: ChatMessage[] = [{ role: "user", content: "a".repeat(5000) }, { role: "assistant", content: "b" }, { role: "user", content: "c" }];
    const copy = structuredClone(messages);
    trimConversation(messages);
    expect(messages).toEqual(copy);
  });
});


describe("isRetryingPendingTurn", () => {
  it("reuses the latest unanswered user message when the exact prompt is retried", () => {
    const newestFirst: ChatMessage[] = [{ role: "user", content: "Plan my week" }, { role: "assistant", content: "Previous answer" }];
    expect(isRetryingPendingTurn("conversation-1", newestFirst, "Plan my week")).toBe(true);
  });

  it("does not collapse a new message or a message after an assistant reply", () => {
    expect(isRetryingPendingTurn("conversation-1", [{ role: "user", content: "Plan my week" }], "Plan tomorrow")).toBe(false);
    expect(isRetryingPendingTurn("conversation-1", [{ role: "assistant", content: "Done" }, { role: "user", content: "Plan my week" }], "Plan my week")).toBe(false);
    expect(isRetryingPendingTurn(undefined, [{ role: "user", content: "Plan my week" }], "Plan my week")).toBe(false);
  });
});
