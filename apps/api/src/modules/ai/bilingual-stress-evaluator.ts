import { buildDialogueFrame, type DialogueMessage } from "./dialogue-intelligence.js";
import {
  buildIntentContextText,
  hasExplicitTaskTitle,
  resolveChatContextIntent,
  selectChatToolNames,
} from "./chat-context-router.js";
import { extractTaskTitle, isTaskCreationCommand } from "./chat-action-planner.js";
import { explicitFact, looksSensitive, normalizeMemoryContent } from "./memory-language.js";
import { inferMemoryCategory, rankRelevantMemories } from "./memory-retrieval.js";
import { rankConversationMemories } from "./conversation-memory.js";
export type StressLocale = "fa" | "en";
export type StressScenario =
  | { id: string; group: "capture"; locale: StressLocale; input: string; expectedFact: string | null; category?: string }
  | { id: string; group: "recall"; locale: StressLocale; query: string; memories: import("./memory-retrieval.js").MemoryRetrievalCandidate[]; relevantIds: string[]; forbiddenIds: string[] }
  | { id: string; group: "routing"; locale: StressLocale; text: string; intent: string; includes: string[]; excludes: string[] }
  | { id: string; group: "task_parse"; locale: StressLocale; text: string; expectedTitle?: string; creation: boolean; explicitTitle: boolean }
  | { id: string; group: "continuity"; locale: StressLocale; messages: DialogueMessage[]; turnKind: string; intent: string; references: boolean; expectedTitle?: string };

export type BilingualStressResult = { id: string; group: StressScenario["group"]; locale: StressScenario["locale"]; passed: boolean; failures: string[] };

function evaluateRoute(messages: DialogueMessage[], expectedIntent: string, includes: string[], excludes: string[]) {
  const frame = buildDialogueFrame(messages);
  const intent = resolveChatContextIntent(messages, frame);
  const routingText = buildIntentContextText(messages, frame);
  const tools = selectChatToolNames(intent, routingText);
  return [
    ...(intent === expectedIntent ? [] : [`intent expected ${expectedIntent}, got ${intent}`]),
    ...includes.filter((name) => !tools.includes(name)).map((name) => `missing tool ${name}`),
    ...excludes.filter((name) => tools.includes(name)).map((name) => `unexpected tool ${name}`),
  ];
}

export function evaluateBilingualStressScenario(scenario: StressScenario): BilingualStressResult {
  const failures: string[] = [];
  switch (scenario.group) {
    case "capture": {
      const extracted = explicitFact(scenario.input);
      const stored = extracted && extracted.length <= 500 && !looksSensitive(extracted)
        ? normalizeMemoryContent(extracted)
        : null;
      if (stored !== scenario.expectedFact) failures.push(`capture expected ${JSON.stringify(scenario.expectedFact)}, got ${JSON.stringify(stored)}`);
      if (scenario.category && stored && inferMemoryCategory(stored) !== scenario.category) {
        failures.push(`category expected ${scenario.category}, got ${inferMemoryCategory(stored)}`);
      }
      if (stored && looksSensitive(stored)) failures.push("sensitive memory was capturable");
      break;
    }
    case "recall": {
      const ranked = rankRelevantMemories(scenario.memories, scenario.query, 3);
      const returned = ranked.map((item) => item.id);
      const relevantRank = returned.findIndex((id) => scenario.relevantIds.includes(id));
      if (relevantRank < 0) failures.push(`relevant memory absent from top 3; got ${returned.join(",")}`);
      else if (relevantRank > 0) failures.push(`relevant memory was ranked ${relevantRank + 1}, not first`);
      for (const id of scenario.forbiddenIds) if (returned.includes(id)) failures.push(`forbidden memory returned: ${id}`);
      const crossConversation = rankConversationMemories(scenario.memories.map((memory) => ({
        id: memory.id,
        conversationId: `scenario-${memory.id}`,
        title: "prior conversation",
        content: memory.content,
        createdAt: memory.updatedAt,
      })), scenario.query, 3).map((item) => item.id);
      const crossConversationRank = crossConversation.findIndex((id) => scenario.relevantIds.includes(id));
      if (crossConversationRank < 0) failures.push(`cross-conversation relevant excerpt absent from top 3; got ${crossConversation.join(",")}`);
      else if (crossConversationRank > 0) failures.push(`cross-conversation relevant excerpt was ranked ${crossConversationRank + 1}, not first`);
      for (const id of scenario.forbiddenIds) if (crossConversation.includes(id)) failures.push(`cross-conversation forbidden excerpt returned: ${id}`);
      break;
    }
    case "routing":
      failures.push(...evaluateRoute([{ role: "user", content: scenario.text }], scenario.intent, scenario.includes, scenario.excludes));
      break;
    case "task_parse": {
      const title = extractTaskTitle(scenario.text);
      if (title !== scenario.expectedTitle) failures.push(`task title expected ${JSON.stringify(scenario.expectedTitle)}, got ${JSON.stringify(title)}`);
      if (isTaskCreationCommand(scenario.text) !== scenario.creation) failures.push(`creation command expected ${scenario.creation}`);
      if (hasExplicitTaskTitle(scenario.text) !== scenario.explicitTitle) failures.push(`explicit title expected ${scenario.explicitTitle}`);
      break;
    }
    case "continuity": {
      const frame = buildDialogueFrame(scenario.messages);
      const intent = resolveChatContextIntent(scenario.messages, frame);
      const context = buildIntentContextText(scenario.messages, frame);
      if (frame.turnKind !== scenario.turnKind) failures.push(`turn kind expected ${scenario.turnKind}, got ${frame.turnKind}`);
      if (intent !== scenario.intent) failures.push(`intent expected ${scenario.intent}, got ${intent}`);
      if (frame.referencesPreviousContext !== scenario.references) failures.push(`referencesPreviousContext expected ${scenario.references}, got ${frame.referencesPreviousContext}`);
      if (scenario.expectedTitle !== undefined) {
        const title = extractTaskTitle(context);
        if (title !== scenario.expectedTitle) failures.push(`clarification title expected ${JSON.stringify(scenario.expectedTitle)}, got ${JSON.stringify(title)}`);
        if (!hasExplicitTaskTitle(context)) failures.push("clarification title was not recognized as explicit");
      }
      break;
    }
  }
  return { id: scenario.id, group: scenario.group, locale: scenario.locale, passed: failures.length === 0, failures };
}

export function summarizeBilingualStress(results: BilingualStressResult[]) {
  const locales = ["fa", "en"] as const;
  const groups = ["capture", "recall", "routing", "task_parse", "continuity"] as const;
  return {
    total: results.length,
    passed: results.filter((item) => item.passed).length,
    failed: results.filter((item) => !item.passed).length,
    byLocale: Object.fromEntries(locales.map((locale) => [locale, {
      total: results.filter((item) => item.locale === locale).length,
      passed: results.filter((item) => item.locale === locale && item.passed).length,
      failed: results.filter((item) => item.locale === locale && !item.passed).length,
    }])),
    byGroup: Object.fromEntries(groups.map((group) => [group, {
      total: results.filter((item) => item.group === group).length,
      passed: results.filter((item) => item.group === group && item.passed).length,
      failed: results.filter((item) => item.group === group && !item.passed).length,
    }])),
    failures: results.filter((item) => !item.passed),
  };
}
