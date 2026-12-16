import { describe, expect, it } from "vitest";
import { buildDialogueFrame } from "../../src/modules/ai/dialogue-intelligence.js";
import {
  buildIntentContextText,
  hasExplicitTaskTitle,
  requiredToolForChatTurn,
  resolveChatContextIntent,
  selectChatToolNames,
} from "../../src/modules/ai/chat-context-router.js";
import { aiIntentBenchmarkCases } from "../fixtures/ai-intent-benchmark.js";

describe("AI intent reliability benchmark", () => {
  it.each(aiIntentBenchmarkCases)("$id — routes to the expected intent and tools", (scenario) => {
    const messages = [{ role: "user" as const, content: scenario.text }];
    const frame = buildDialogueFrame(messages);
    const intent = resolveChatContextIntent(messages, frame);
    const tools = selectChatToolNames(intent, scenario.text);

    expect(intent).toBe(scenario.intent);
    for (const tool of scenario.includes ?? []) expect(tools, `${scenario.id}: missing ${tool}`).toContain(tool);
    for (const tool of scenario.excludes ?? []) expect(tools, `${scenario.id}: unexpectedly exposed ${tool}`).not.toContain(tool);

    const forcedTool = requiredToolForChatTurn(intent, scenario.text, tools, []);
    if (scenario.titleRequired !== undefined) {
      expect(hasExplicitTaskTitle(scenario.text)).toBe(scenario.titleRequired);
      if (scenario.titleRequired) expect(forcedTool).toBe("create_task");
      else expect(forcedTool).not.toBe("create_task");
    }
    if (Object.prototype.hasOwnProperty.call(scenario, "forcedTool")) {
      expect(forcedTool).toBe(scenario.forcedTool ?? undefined);
    }
  });

  it("keeps ordinal task follow-ups attached to the prior My Work list", () => {
    const messages = [
      { role: "user" as const, content: "Show my overdue tasks." },
      { role: "assistant" as const, content: "You have two overdue tasks. Which one should I change?" },
      { role: "user" as const, content: "Delete the second one." },
    ];
    const frame = buildDialogueFrame(messages);
    const intent = resolveChatContextIntent(messages, frame);
    const routingText = buildIntentContextText(messages, frame);
    const tools = selectChatToolNames(intent, routingText);

    expect(intent).toBe("workspace_change");
    expect(tools).toEqual(expect.arrayContaining(["list_my_work_tasks", "delete_task"]));
    expect(requiredToolForChatTurn(intent, routingText, tools, [])).toBe("list_my_work_tasks");

    const ambiguousList = [{
      role: "tool" as const,
      results: [{ callId: "work-list", name: "list_my_work_tasks", content: JSON.stringify({ items: [{ id: "task-1" }, { id: "task-2" }] }) }],
    }];
    // The ordinal is resolved against returned rows by the model; the router
    // must not force a destructive tool while the lookup result is ambiguous.
    expect(requiredToolForChatTurn(intent, routingText, tools, ambiguousList)).toBeUndefined();
  });

  it("routes a task completion follow-up to the task updater", () => {
    const messages = [
      { role: "user" as const, content: "Show my tasks." },
      { role: "assistant" as const, content: "Here are your tasks." },
      { role: "user" as const, content: "Mark the second one done." },
    ];
    const frame = buildDialogueFrame(messages);
    const intent = resolveChatContextIntent(messages, frame);
    const tools = selectChatToolNames(intent, buildIntentContextText(messages, frame));
    expect(intent).toBe("workspace_change");
    expect(tools).toEqual(expect.arrayContaining(["list_my_work_tasks", "update_task"]));
  });
  it("routes a task follow-up move to the task updater without losing prior context", () => {
    const messages = [
      { role: "user" as const, content: "Show my tasks." },
      { role: "assistant" as const, content: "Here are your tasks." },
      { role: "user" as const, content: "Move it to Friday." },
    ];
    const frame = buildDialogueFrame(messages);
    const intent = resolveChatContextIntent(messages, frame);
    const tools = selectChatToolNames(intent, buildIntentContextText(messages, frame));
    expect(intent).toBe("workspace_change");
    expect(tools).toEqual(expect.arrayContaining(["list_my_work_tasks", "update_task"]));
    const routingText = buildIntentContextText(messages, frame);
    expect(requiredToolForChatTurn(intent, routingText, tools, [])).toBe("list_my_work_tasks");
    const singleTaskLookup = [{
      role: "tool" as const,
      results: [{ callId: "work-list", name: "list_my_work_tasks", content: JSON.stringify({ items: [{ id: "task-1", title: "Prepare report" }] }) }],
    }];
    expect(requiredToolForChatTurn(intent, routingText, tools, singleTaskLookup)).toBe("update_task");
  });

  it("does not invent a duration when scheduling an ordinal task follow-up", () => {
    const messages = [
      { role: "user" as const, content: "Show my tasks." },
      { role: "assistant" as const, content: "Here are your tasks." },
      { role: "user" as const, content: "Schedule the second one tomorrow at 9." },
    ];
    const frame = buildDialogueFrame(messages);
    const intent = resolveChatContextIntent(messages, frame);
    const tools = selectChatToolNames(intent, buildIntentContextText(messages, frame));
    expect(tools).toContain("propose_schedule");
    expect(tools).not.toContain("commit_schedule");
  });

});
