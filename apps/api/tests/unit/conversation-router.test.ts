import { describe, expect, it } from "vitest";
import { resolveConversationPlan } from "../../src/modules/ai/conversation-router.js";
import type { ConversationUnderstanding } from "../../src/modules/ai/conversation-understanding.js";
import { classifySemanticIntent } from "../../src/modules/ai/semantic-intent.js";

function understanding(overrides: Partial<ConversationUnderstanding> = {}): ConversationUnderstanding {
  return {
    turnKind: "request",
    route: "workspace_change",
    domains: ["task"],
    action: "create",
    operation: "write",
    confidence: 0.96,
    explicitness: "explicit",
    referencesPreviousContext: false,
    slots: {
      taskTitle: { value: "فیزیک ۴", evidence: "فیزیک ۴" },
      calendarTitle: null,
      goalTitle: null,
      projectTitle: null,
      dateExpression: null,
      timeRange: null,
      normalizedTimeRange24: null,
      dayPart: null,
      targetReference: null,
      assigneeName: null,
    },
    missingSlots: [],
    clarification: null,
    ...overrides,
  };
}

describe("central conversation router", () => {
  it("uses the model interpretation to select the narrow task tool", () => {
    const plan = resolveConversationPlan({
      contextText: "برای فیزیک ۴ یک تسک بساز",
      deterministicIntent: "workspace_change",
      deterministicSemanticIntent: classifySemanticIntent("برای فیزیک ۴ یک تسک بساز"),
      understanding: understanding(),
    });
    expect(plan.intent).toBe("workspace_change");
    expect(plan.selectedToolNames).toEqual(["create_task"]);
    expect(plan.blocksUnconfirmedWrite).toBe(false);
  });

  it("blocks deterministic write candidates when the model sees inferred intent", () => {
    const plan = resolveConversationPlan({
      contextText: "شاید یک تسک برای فیزیک بسازم",
      deterministicIntent: "workspace_change",
      deterministicSemanticIntent: classifySemanticIntent("شاید یک تسک برای فیزیک بسازم"),
      understanding: understanding({ explicitness: "inferred" }),
    });
    expect(plan.intent).toBe("general_assistance");
    expect(plan.selectedToolNames).toEqual([]);
    expect(plan.semanticIntent).toMatchObject({
      route: "general_assistance",
      action: "unknown",
      operation: "unknown",
      explicitMutation: false,
      requiresClarification: true,
    });
    expect(plan.blocksUnconfirmedWrite).toBe(true);
  });

  it("blocks a write-shaped action when the user is asking a read-only hypothetical question", () => {
    const plan = resolveConversationPlan({
      contextText: "به نظرت یک تسک برای فیزیک بسازم؟",
      deterministicIntent: "workspace_change",
      deterministicSemanticIntent: classifySemanticIntent("به نظرت یک تسک برای فیزیک بسازم؟"),
      understanding: understanding({
        route: "general_assistance",
        operation: "read",
        explicitness: "none",
        turnKind: "question",
      }),
    });
    expect(plan.intent).toBe("general_assistance");
    expect(plan.selectedToolNames).toEqual([]);
    expect(plan.blocksUnconfirmedWrite).toBe(true);
  });

  it("keeps planning proposals available without treating them as writes", () => {
    const plan = resolveConversationPlan({
      contextText: "برنامه کارهای عقب افتاده را دوباره بچین",
      deterministicIntent: "planning",
      deterministicSemanticIntent: classifySemanticIntent("برنامه کارهای عقب افتاده را دوباره بچین"),
      understanding: understanding({
        route: "planning",
        domains: ["task"],
        action: "reschedule",
        operation: "planning",
        explicitness: "inferred",
      }),
    });
    expect(plan.blocksUnconfirmedWrite).toBe(false);
    expect(plan.selectedToolNames).toEqual(expect.arrayContaining(["list_my_work_tasks", "propose_reschedule"]));
  });

  it("falls back to the deterministic candidate when model confidence is below threshold", () => {
    const plan = resolveConversationPlan({
      contextText: "Add task: Buy a notebook",
      deterministicIntent: "workspace_change",
      deterministicSemanticIntent: classifySemanticIntent("Add task: Buy a notebook"),
      understanding: understanding({ confidence: 0.5 }),
    });
    expect(plan.intent).toBe("workspace_change");
    expect(plan.trustedUnderstanding).toBeNull();
    expect(plan.selectedToolNames).toEqual(["create_task"]);
  });
});

describe("agent-first tool offering (v18.90)", () => {
  it("exposes the full read catalog on planning/insight turns so the model can discover facts itself", () => {
    const plan = resolveConversationPlan({
      contextText: "امروز چی دارم؟",
      deterministicIntent: "workspace_insight",
      deterministicSemanticIntent: classifySemanticIntent("امروز چی دارم؟"),
      understanding: understanding({ route: "workspace_insight", domains: ["task", "calendar"], action: "inspect", operation: "read" }),
    });
    expect(plan.selectedToolNames).toEqual(expect.arrayContaining([
      "list_my_work_tasks", "get_my_work_calendar", "list_goals", "list_projects", "get_progress", "search_workspace",
    ]));
  });

  it("keeps the narrow deterministic create-task path free of speculative reads", () => {
    const plan = resolveConversationPlan({
      contextText: "برای فیزیک ۴ یک تسک بساز",
      deterministicIntent: "workspace_change",
      deterministicSemanticIntent: classifySemanticIntent("برای فیزیک ۴ یک تسک بساز"),
      understanding: understanding(),
    });
    expect(plan.selectedToolNames).toEqual(["create_task"]);
  });

  it("adds member lookup when the model understood an assignee", () => {
    const plan = resolveConversationPlan({
      contextText: "یک تسک برای فیزیک ۴ بساز و بده به سارا",
      deterministicIntent: "workspace_change",
      deterministicSemanticIntent: classifySemanticIntent("یک تسک برای فیزیک ۴ بساز و بده به سارا"),
      understanding: understanding({
        slots: {
          taskTitle: { value: "فیزیک ۴", evidence: "فیزیک ۴" },
          calendarTitle: null, goalTitle: null, projectTitle: null, dateExpression: null,
          timeRange: null, normalizedTimeRange24: null, dayPart: null, targetReference: null,
          assigneeName: { value: "سارا", evidence: "سارا" },
        },
      }),
    });
    expect(plan.selectedToolNames).toContain("list_workspace_members");
  });
});
