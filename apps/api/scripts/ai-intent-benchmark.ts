import { buildDialogueFrame } from "../src/modules/ai/dialogue-intelligence.js";
import {
  hasExplicitTaskTitle,
  requiredToolForChatTurn,
  resolveChatContextIntent,
  selectChatToolNames,
} from "../src/modules/ai/chat-context-router.js";
import { aiIntentBenchmarkCases } from "../tests/fixtures/ai-intent-benchmark.js";

const failures: Array<{ id: string; expectedIntent: string; actualIntent: string; missingTools: string[]; unexpectedTools: string[] }> = [];
for (const scenario of aiIntentBenchmarkCases) {
  const messages = [{ role: "user" as const, content: scenario.text }];
  const intent = resolveChatContextIntent(messages, buildDialogueFrame(messages));
  const tools = selectChatToolNames(intent, scenario.text);
  const missingTools = (scenario.includes ?? []).filter((tool) => !tools.includes(tool));
  const unexpectedTools = (scenario.excludes ?? []).filter((tool) => tools.includes(tool));
  const titleMismatch = scenario.titleRequired !== undefined && hasExplicitTaskTitle(scenario.text) !== scenario.titleRequired;
  const forcedTool = requiredToolForChatTurn(intent, scenario.text, tools, []);
  const titleForceMismatch = scenario.titleRequired === true
    ? forcedTool !== "create_task"
    : scenario.titleRequired === false && forcedTool === "create_task";
  const expectedForceIsSpecified = Object.prototype.hasOwnProperty.call(scenario, "forcedTool");
  const forceMismatch = expectedForceIsSpecified && forcedTool !== (scenario.forcedTool ?? undefined);
  if (intent !== scenario.intent || missingTools.length || unexpectedTools.length || titleMismatch || titleForceMismatch || forceMismatch) {
    failures.push({ id: scenario.id, expectedIntent: scenario.intent, actualIntent: intent, missingTools, unexpectedTools });
  }
}

const total = aiIntentBenchmarkCases.length;
const passed = total - failures.length;
const report = { benchmark: "ai-intent-routing", total, passed, failed: failures.length, accuracy: Number((passed / total * 100).toFixed(1)), failures };
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
if (failures.length > 0) process.exitCode = 1;
