import { describe, expect, it } from "vitest";
import { agentOutputBudgetForProfile, chooseAgentModelProfile } from "../../src/modules/ai/agent-model-routing.js";
import type { SemanticIntentFrame } from "../../src/modules/ai/semantic-intent.js";

const readIntent: SemanticIntentFrame = {
  version: 1,
  route: "workspace_insight",
  domain: "task",
  domains: ["task"],
  action: "inspect",
  actions: ["inspect"],
  operation: "read",
  confidence: 0.92,
  explicitMutation: false,
  instructional: false,
  hasTemporalReference: false,
  requiresClarification: false,
  evidence: ["tasks"],
};

const writeIntent: SemanticIntentFrame = {
  ...readIntent,
  route: "workspace_change",
  action: "create",
  actions: ["create"],
  operation: "write",
  explicitMutation: true,
};

describe("Agent Center adaptive model routing", () => {
  it("routes only short, confident, standalone read missions to fast", () => {
    expect(chooseAgentModelProfile({
      objective: "Show my open tasks",
      intent: readIntent,
      roundsUsed: 0,
      toolCallsUsed: 0,
      conversationMessages: 1,
    })).toEqual({ profile: "fast", reason: "short_confident_read_only_mission" });
  });

  it("keeps all mutations at least balanced", () => {
    expect(chooseAgentModelProfile({
      objective: "Create a task called Prepare release notes",
      intent: writeIntent,
      roundsUsed: 0,
      toolCallsUsed: 0,
      conversationMessages: 1,
    }).profile).toBe("balanced");
  });

  it("escalates planning, mixed, multi-domain and explicit complex missions to reasoning", () => {
    expect(chooseAgentModelProfile({
      objective: "Plan my week",
      intent: { ...readIntent, route: "planning", operation: "planning" },
      roundsUsed: 0,
      toolCallsUsed: 0,
      conversationMessages: 1,
    }).profile).toBe("reasoning");
    expect(chooseAgentModelProfile({
      objective: "Review project and team workload",
      intent: { ...readIntent, domain: "mixed", domains: ["project", "team"] },
      roundsUsed: 0,
      toolCallsUsed: 0,
      conversationMessages: 1,
    }).profile).toBe("reasoning");
    expect(chooseAgentModelProfile({
      objective: "Analyze risks and dependencies in detail",
      intent: readIntent,
      roundsUsed: 0,
      toolCallsUsed: 0,
      conversationMessages: 1,
    }).profile).toBe("reasoning");
  });

  it("keeps broad and time-scoped reads on balanced for safer evidence handling", () => {
    expect(chooseAgentModelProfile({
      objective: "Show all my open tasks",
      intent: readIntent,
      roundsUsed: 0,
      toolCallsUsed: 0,
      conversationMessages: 1,
    }).profile).toBe("balanced");
    expect(chooseAgentModelProfile({
      objective: "Show my open tasks due tomorrow",
      intent: { ...readIntent, hasTemporalReference: true },
      roundsUsed: 0,
      toolCallsUsed: 0,
      conversationMessages: 1,
    }).profile).toBe("balanced");
  });

  it("does not route ambiguous or resumed missions to fast", () => {
    expect(chooseAgentModelProfile({
      objective: "Show my tasks",
      intent: { ...readIntent, confidence: 0.3, requiresClarification: true },
      roundsUsed: 0,
      toolCallsUsed: 0,
      conversationMessages: 1,
    }).profile).toBe("reasoning");
    expect(chooseAgentModelProfile({
      objective: "Show my open tasks",
      intent: readIntent,
      roundsUsed: 0,
      toolCallsUsed: 0,
      conversationMessages: 3,
    }).profile).toBe("balanced");
  });

  it("escalates a mission as its execution scope expands", () => {
    expect(chooseAgentModelProfile({
      objective: "Show my open tasks",
      intent: readIntent,
      roundsUsed: 2,
      toolCallsUsed: 2,
      conversationMessages: 5,
    }).profile).toBe("balanced");
    expect(chooseAgentModelProfile({
      objective: "Show my open tasks",
      intent: readIntent,
      roundsUsed: 4,
      toolCallsUsed: 10,
      conversationMessages: 9,
    }).profile).toBe("reasoning");
  });

  it("caps output budgets for fast and balanced without exceeding the configured ceiling", () => {
    expect(agentOutputBudgetForProfile("fast", 1024)).toBe(512);
    expect(agentOutputBudgetForProfile("balanced", 1024)).toBe(768);
    expect(agentOutputBudgetForProfile("reasoning", 1024)).toBe(1024);
    expect(agentOutputBudgetForProfile("balanced", 512)).toBe(512);
  });
});
