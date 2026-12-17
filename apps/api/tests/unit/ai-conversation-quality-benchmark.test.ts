import { describe, expect, it } from "vitest";
import { buildDialogueFrame } from "../../src/modules/ai/dialogue-intelligence.js";
import {
  buildIntentContextText,
  requiredToolForChatTurn,
  shouldLoadSituation,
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
      const needsSituation = shouldLoadSituation(intent, routingText, {
        hasUnifiedMyWorkPlanner: allowed.includes("get_my_work_next_actions"),
      });
      const providerHistory = scenario.messages.map((message) => message.role === "user"
        ? { role: "user" as const, text: message.content }
        : { role: "assistant" as const, text: message.content });
      expect(intent, scenario.id).toBe(scenario.expectedIntent);
      if (scenario.expectedForcedFirstTool) {
        expect(requiredToolForChatTurn(intent, routingText, allowed, providerHistory), scenario.id).toBe(scenario.expectedForcedFirstTool);
      }
      if (allowed.includes("get_my_work_next_actions")) {
        expect(needsSituation, `${scenario.id}: planner replaces duplicate situation snapshot`).toBe(false);
      }
      for (const name of scenario.expectedAllowedTools) expect(allowed, `${scenario.id}: expected ${name}`).toContain(name);
      for (const name of scenario.forbiddenAllowedTools ?? []) expect(allowed, `${scenario.id}: unexpected ${name}`).not.toContain(name);
    }
  });
});

describe("read-only recommendation execution guard", () => {
  it("forces one planner read, then stops instead of retrying after an error", () => {
    const text = "بیا برنامه منو نگاه کن ببین باید چی کارا بکنم";
    const intent = "workspace_insight" as const;
    const allowed = selectChatToolNames(intent, text);
    expect(allowed).toEqual(["get_my_work_next_actions"]);
    const history = [{ role: "user" as const, text }];
    expect(requiredToolForChatTurn(intent, text, allowed, history)).toBe("get_my_work_next_actions");
    expect(requiredToolForChatTurn(intent, text, allowed, [
      ...history,
      { role: "tool" as const, results: [{ callId: "planner", name: "get_my_work_next_actions", content: "Permission denied.", isError: true }] },
    ])).toBeUndefined();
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
