import { describe, expect, it } from "vitest";
import { agentMemoryPolicy } from "../../src/modules/ai/agent-memory-policy.js";

describe("agent memory context policy", () => {
  it("skips memory, history, and activity for ordinary workspace missions", () => {
    expect(agentMemoryPolicy("Create a task to review the launch checklist")).toMatchObject({
      loadSavedMemories: false,
      loadPriorConversations: false,
      loadSituation: false,
      includeRecentEpisodes: false,
    });
  });

  it("loads only the requested memory category and bounded prior excerpts", () => {
    expect(agentMemoryPolicy("What did we decide about the project rollout?", undefined)).toMatchObject({
      loadSavedMemories: true,
      memoryCategories: ["decisions"],
      loadPriorConversations: true,
    });
    expect(agentMemoryPolicy("What are my preferences?", undefined)).toMatchObject({
      loadSavedMemories: true,
      memoryCategories: ["preference"],
      loadPriorConversations: false,
    });
  });

  it("selects situation data only for situational requests, and episode details only when asked", () => {
    expect(agentMemoryPolicy("Plan my schedule for today")).toMatchObject({ loadSituation: true, includeRecentEpisodes: false });
    expect(agentMemoryPolicy("What did I complete yesterday?", undefined)).toMatchObject({ loadSituation: true, includeRecentEpisodes: true });
  });

  it("treats memory phrasing as retrieval intent, not an unconditional history scan", () => {
    expect(agentMemoryPolicy("Could you remember when we met?")).toMatchObject({
      loadSavedMemories: false,
      loadPriorConversations: true,
      loadSituation: false,
    });
  });
});
