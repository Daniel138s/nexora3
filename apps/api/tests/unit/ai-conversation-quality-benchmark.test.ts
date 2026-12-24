import { describe, expect, it } from "vitest";
import { buildDialogueFrame } from "../../src/modules/ai/dialogue-intelligence.js";
import {
  buildIntentContextText,
  requiredToolForChatTurn,
  resolveChatContextIntent,
  selectChatToolNames,
} from "../../src/modules/ai/chat-context-router.js";
import { getTool } from "../../src/modules/ai/ai.tools.js";
import { extractTaskTitle } from "../../src/modules/ai/chat-action-planner.js";
import { aiConversationQualityCases, dialogueContinuityCases } from "../fixtures/ai-conversation-quality-benchmark.js";

describe("live conversational quality benchmark fixtures", () => {
  it("uses unique scenario identifiers and registered tools only", () => {
    const ids = aiConversationQualityCases.map((scenario) => scenario.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const scenario of aiConversationQualityCases) {
      for (const name of [...scenario.expectedAllowedTools, ...(scenario.forbiddenAllowedTools ?? []), ...scenario.steps.map((step) => step.tool)]) {
        expect(getTool(name), `${scenario.id}: ${name} must exist in the tool registry`).toBeDefined();
      }
      for (const step of scenario.steps) {
        const mode = getTool(step.tool)?.mode;
        if (step.mockResult !== undefined) expect(mode, `${scenario.id}: only read tools may have synthetic results`).toBe("read");
        if (step.mockResult === undefined) expect(mode, `${scenario.id}: write tools are only observed, never executed`).toBe("write");
      }
    }
  });

  it("covers bilingual history, goal analysis and review-gated goal planning with answer checks", () => {
    const ids = ["fa-history-completed-work", "en-history-completed-work", "fa-goal-risk-analysis", "en-goal-plan-review-gate"];
    for (const id of ids) expect(aiConversationQualityCases.find((scenario) => scenario.id === id), id).toBeDefined();

    const historyCases = aiConversationQualityCases.filter((scenario) => scenario.id.includes("history-completed-work"));
    expect(historyCases.map((scenario) => scenario.locale).sort()).toEqual(["en", "fa"]);
    for (const scenario of historyCases) {
      expect(scenario.steps[0]?.tool).toBe("list_my_work_tasks");
      expect(scenario.steps[0]?.expectArgs).toEqual({ status: "done" });
      expect(scenario.expectFinalReplyIncludes).toHaveLength(1);
    }

    const goalPlan = aiConversationQualityCases.find((scenario) => scenario.id === "en-goal-plan-review-gate");
    expect(goalPlan?.steps[0]?.tool).toBe("propose_goal_plan");
    expect(goalPlan?.expectFinalReplyExcludes).toContain("created the goal");
  });

  it("routes incomplete and deterministic create requests through production server guards", () => {
    const missingTitle = aiConversationQualityCases.find((item) => item.id === "en-task-missing-title");
    const simpleTask = aiConversationQualityCases.find((item) => item.id === "fa-task-create-colloquial");
    const recurringRoutine = aiConversationQualityCases.find((item) => item.id === "fa-recurring-study-routine");
    expect(missingTitle?.serverGuard).toBe("missing_task_title");
    expect(extractTaskTitle(missingTitle?.messages[0]?.content ?? "Create a task for me.")).toBeUndefined();
    expect(simpleTask?.serverGuard).toBe("deterministic_task_create");
    expect(recurringRoutine?.serverGuard).toBe("deterministic_recurring_routine");
    expect(missingTitle?.steps).toEqual([]);
    expect(simpleTask?.steps).toEqual([]);
    expect(recurringRoutine?.steps).toEqual([]);
  });

  it("matches the expected router intent and least-privilege tool set", () => {
    for (const scenario of aiConversationQualityCases) {
      const frame = buildDialogueFrame(scenario.messages);
      const intent = resolveChatContextIntent(scenario.messages, frame);
      const routingText = buildIntentContextText(scenario.messages, frame);
      const allowed = selectChatToolNames(intent, routingText);
      const providerHistory = scenario.messages.map((message) => message.role === "user"
        ? { role: "user" as const, text: message.content }
        : { role: "assistant" as const, text: message.content });
      expect(intent, scenario.id).toBe(scenario.expectedIntent);
      if (scenario.expectedForcedFirstTool) {
        expect(requiredToolForChatTurn(intent, routingText, allowed, providerHistory), scenario.id).toBe(scenario.expectedForcedFirstTool);
      }
      for (const name of scenario.expectedAllowedTools) expect(allowed, `${scenario.id}: expected ${name}`).toContain(name);
      for (const name of scenario.forbiddenAllowedTools ?? []) expect(allowed, `${scenario.id}: unexpected ${name}`).not.toContain(name);
    }
  });
});

describe("dialogue continuity benchmark", () => {
  it("preserves intent and references across terse Persian and English follow-ups", () => {
    for (const scenario of dialogueContinuityCases) {
      const frame = buildDialogueFrame(scenario.messages);
      const intent = resolveChatContextIntent(scenario.messages, frame);
      expect(frame.turnKind, scenario.id).toBe(scenario.expectedTurnKind);
      expect(intent, scenario.id).toBe(scenario.expectedIntent);
      expect(frame.referencesPreviousContext, scenario.id).toBe(scenario.expectedReferencesPreviousContext);
    }
  });
});
