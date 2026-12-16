import { describe, expect, it } from "vitest";
import { trimConversation } from "../../src/modules/ai/conversation.js";

describe("bounded conversation history", () => {
  it("preserves pending action IDs while shortening older assistant messages", () => {
    const messages = [
      { role: "user" as const, content: "Create a task" },
      { role: "assistant" as const, content: "A".repeat(900), pendingActionIds: ["action-1"] },
      { role: "user" as const, content: "same task" },
    ];

    const trimmed = trimConversation(messages);
    expect(trimmed[1]).toMatchObject({ role: "assistant", pendingActionIds: ["action-1"] });
    expect(trimmed[1]?.content.length).toBeLessThan(900);
  });
});
