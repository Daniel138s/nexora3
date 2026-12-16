import { describe, expect, it } from "vitest";
import { chatSchema } from "../../src/modules/ai/ai.schema.js";

describe("chatSchema", () => {
  it("preserves the explicit regenerate flag when the prior prompt is included", () => {
    const parsed = chatSchema.parse({
      conversationId: "123e4567-e89b-12d3-a456-426614174000",
      regenerate: true,
      message: "Plan my week",
    });
    expect("regenerate" in parsed && parsed.regenerate).toBe(true);
  });

  it("continues to accept ordinary single-message chat requests", () => {
    const parsed = chatSchema.parse({ message: "Plan my week" });
    expect("message" in parsed && parsed.message).toBe("Plan my week");
    expect("regenerate" in parsed).toBe(false);
  });
});
