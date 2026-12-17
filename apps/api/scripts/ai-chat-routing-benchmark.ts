import { buildDialogueFrame } from "../src/modules/ai/dialogue-intelligence.js";
import {
  buildIntentContextText,
  requiredToolForChatTurn,
  resolveChatContextIntent,
  selectChatToolNames,
  shouldLoadDecisionBriefing,
  shouldLoadMemories,
  shouldLoadSituation,
} from "../src/modules/ai/chat-context-router.js";
import type { ProviderMessage } from "../src/modules/ai/provider.js";
import {
  aiConversationQualityCases,
  chatRecommendationRoutingCases,
  dialogueContinuityCases,
} from "../tests/fixtures/ai-conversation-quality-benchmark.js";

const WRITE_TOOLS = new Set([
  "commit_schedule",
  "create_task",
  "create_routine",
  "propose_schedule",
  "propose_reschedule",
  "update_task",
  "delete_task",
  "complete_task",
  "update_calendar_block",
  "delete_calendar_block",
]);

function providerHistory(messages: Array<{ role: "user" | "assistant"; content: string }>): ProviderMessage[] {
  return messages.map((message) => message.role === "user"
    ? { role: "user", text: message.content }
    : { role: "assistant", text: message.content });
}

function runRoutingCase(scenario: (typeof aiConversationQualityCases)[number]) {
  const frame = buildDialogueFrame(scenario.messages);
  const intent = resolveChatContextIntent(scenario.messages, frame);
  const routingText = buildIntentContextText(scenario.messages, frame);
  const allowedTools = selectChatToolNames(intent, routingText);
  const firstTool = requiredToolForChatTurn(intent, routingText, allowedTools, providerHistory(scenario.messages));
  const failures = [
    ...(intent !== scenario.expectedIntent ? [`intent expected ${scenario.expectedIntent}, got ${intent}`] : []),
    ...scenario.expectedAllowedTools.filter((tool) => !allowedTools.includes(tool)).map((tool) => `missing required tool ${tool}`),
    ...(scenario.forbiddenAllowedTools ?? []).filter((tool) => allowedTools.includes(tool)).map((tool) => `forbidden tool ${tool} is allowed`),
    ...(scenario.expectedForcedFirstTool !== undefined && firstTool !== scenario.expectedForcedFirstTool
      ? [`forced first tool expected ${scenario.expectedForcedFirstTool}, got ${firstTool ?? "none"}`]
      : []),
  ];
  return { id: scenario.id, passed: failures.length === 0, intent, allowedTools, firstTool, failures };
}

function runRecommendationCase(scenario: (typeof chatRecommendationRoutingCases)[number]) {
  const frame = buildDialogueFrame(scenario.messages);
  const intent = resolveChatContextIntent(scenario.messages, frame);
  const routingText = buildIntentContextText(scenario.messages, frame);
  const allowedTools = selectChatToolNames(intent, routingText);
  const firstTool = requiredToolForChatTurn(intent, routingText, allowedTools, providerHistory(scenario.messages));
  const text = routingText;
  const failures = [
    ...(intent !== scenario.expectedIntent ? [`intent expected ${scenario.expectedIntent}, got ${intent}`] : []),
    ...(scenario.expectedAllowedTools.includes("get_my_work_next_actions") && firstTool !== "get_my_work_next_actions"
      ? [`first planner tool expected get_my_work_next_actions, got ${firstTool ?? "none"}`]
      : []),
    ...scenario.expectedAllowedTools.filter((tool) => !allowedTools.includes(tool)).map((tool) => `missing required tool ${tool}`),
    ...scenario.forbiddenAllowedTools.filter((tool) => allowedTools.includes(tool)).map((tool) => `forbidden tool ${tool} is allowed`),
    ...(shouldLoadMemories(intent, text) ? [] : ["recommendation did not load relevant memories"]),
    ...(shouldLoadSituation(intent, text, { hasUnifiedMyWorkPlanner: allowedTools.includes("get_my_work_next_actions") })
      ? ["recommendation would load a duplicate or out-of-scope situation snapshot"]
      : []),
    ...(!shouldLoadDecisionBriefing(intent, text) ? [] : ["recommendation loaded the legacy selected-workspace decision briefing"]),
    ...allowedTools.filter((tool) => WRITE_TOOLS.has(tool)).map((tool) => `advisory request exposed write tool ${tool}`),
  ];
  return { id: scenario.id, passed: failures.length === 0, intent, allowedTools, failures };
}

function runContinuityCase(scenario: (typeof dialogueContinuityCases)[number]) {
  const frame = buildDialogueFrame(scenario.messages);
  const intent = resolveChatContextIntent(scenario.messages, frame);
  const failures = [
    ...(frame.turnKind !== scenario.expectedTurnKind ? [`turn kind expected ${scenario.expectedTurnKind}, got ${frame.turnKind}`] : []),
    ...(intent !== scenario.expectedIntent ? [`intent expected ${scenario.expectedIntent}, got ${intent}`] : []),
    ...(frame.referencesPreviousContext !== scenario.expectedReferencesPreviousContext
      ? [`referencesPreviousContext expected ${scenario.expectedReferencesPreviousContext}, got ${frame.referencesPreviousContext}`]
      : []),
  ];
  return { id: scenario.id, passed: failures.length === 0, turnKind: frame.turnKind, intent, failures };
}

const qualityRouting = aiConversationQualityCases.map(runRoutingCase);
const recommendations = chatRecommendationRoutingCases.map(runRecommendationCase);
const continuity = dialogueContinuityCases.map(runContinuityCase);
const all = [...qualityRouting, ...recommendations, ...continuity];
const passed = all.filter((result) => result.passed).length;
const report = {
  benchmark: "nexora-offline-chat-routing-v1",
  mode: "offline_provider_independent",
  qualityRouting: { total: qualityRouting.length, passed: qualityRouting.filter((item) => item.passed).length, cases: qualityRouting },
  recommendations: { total: recommendations.length, passed: recommendations.filter((item) => item.passed).length, cases: recommendations },
  continuity: { total: continuity.length, passed: continuity.filter((item) => item.passed).length, cases: continuity },
  summary: { total: all.length, passed, failed: all.length - passed },
  providerCalls: 0,
  databaseWrites: 0,
};
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
if (passed !== all.length) process.exitCode = 1;
