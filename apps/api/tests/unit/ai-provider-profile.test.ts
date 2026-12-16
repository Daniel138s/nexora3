import { describe, expect, it } from "vitest";
import { resolveAiProfileModel } from "../../src/modules/ai/providers/index.js";

describe("independent chat and Agent Center model profiles", () => {
  const configuration = {
    AI_CHAT_FAST_MODEL: "chat-fast",
    AI_CHAT_BALANCED_MODEL: "chat-balanced",
    AI_CHAT_REASONING_MODEL: "chat-reasoning",
    AI_AGENT_FAST_MODEL: "agent-fast",
    AI_AGENT_BALANCED_MODEL: undefined,
    AI_AGENT_REASONING_MODEL: "agent-reasoning",
    AI_AGENT_MODEL_PROFILES_VERIFIED: true,
  };

  it("keeps Agent Center model overrides isolated from chat overrides", () => {
    expect(resolveAiProfileModel("fast", "chat", configuration)).toBe("chat-fast");
    expect(resolveAiProfileModel("fast", "agent", configuration)).toBe("agent-fast");
    expect(resolveAiProfileModel("reasoning", "chat", configuration)).toBe("chat-reasoning");
    expect(resolveAiProfileModel("reasoning", "agent", configuration)).toBe("agent-reasoning");
  });

  it("leaves unconfigured Agent Center profiles on the caller's primary-model fallback", () => {
    expect(resolveAiProfileModel("balanced", "agent", configuration)).toBeUndefined();
  });

  it("does not activate Agent Center overrides before benchmark verification", () => {
    expect(resolveAiProfileModel("fast", "agent", { ...configuration, AI_AGENT_MODEL_PROFILES_VERIFIED: false })).toBeUndefined();
  });
});
