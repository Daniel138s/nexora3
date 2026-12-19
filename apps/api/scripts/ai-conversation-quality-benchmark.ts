import { randomUUID } from "node:crypto";
import { env } from "../src/config/env.js";
import { toLocalIsoDateTime } from "../src/common/utils/time.js";
import { AiGateway } from "../src/modules/ai/gateway.js";
import { getAiProviders } from "../src/modules/ai/providers/index.js";
import type { AiProvider, ProviderMessage } from "../src/modules/ai/provider.js";
import type {
  AiUsageCorrelation,
  AiUsageFailure,
  AiUsageReservation,
  AiUsageResult,
} from "../src/modules/ai/usage-ledger.js";
import { getTool, toolDefinitions } from "../src/modules/ai/ai.tools.js";
import { CHAT_SYSTEM, CHAT_SYSTEM_ACTION_COMPACT, CHAT_SYSTEM_LITE, userData } from "../src/modules/ai/prompts.js";
import { buildDialogueFrame } from "../src/modules/ai/dialogue-intelligence.js";
import {
  buildIntentContextText,
  requiredToolForChatTurn,
  resolveChatContextIntent,
  selectChatToolNames,
} from "../src/modules/ai/chat-context-router.js";
import { classifySemanticIntent } from "../src/modules/ai/semantic-intent.js";
import { evaluateDeterministicChatGuard } from "../src/modules/ai/chat-action-guards.js";
import { selectAdaptiveModelHistory } from "../src/modules/ai/conversation.js";
import { chatOutputBudgetForProfile, chooseChatModelProfile, shouldUseCompactActionPrompt, type AiChatModelProfile } from "../src/modules/ai/chat-model-routing.js";
import { normalizeCreateTaskAssigneeInput } from "../src/modules/ai/task-assignee-resolution.js";
import {
  aiConversationQualityCases,
  dialogueContinuityCases,
  type ConversationBenchmarkCase,
  type ConversationBenchmarkSuite,
} from "../tests/fixtures/ai-conversation-quality-benchmark.js";

const BENCHMARK_USER_ID = "00000000-0000-4000-8000-000000000199";
const MAX_PROVIDER_ATTEMPTS: Record<ConversationBenchmarkSuite, number> = { smoke: 16, full: 32 };

type UsageEvent =
  | { kind: "success"; result: AiUsageResult }
  | { kind: "failure"; result: AiUsageFailure };

type CaseResult = {
  id: string;
  passed: boolean;
  intent: string;
  allowedTools: string[];
  expectedTools: string[];
  actualTools: string[];
  forcedTools: string[];
  failures: string[];
  providerAttempts: number;
  inputTokens: number;
  outputTokens: number;
  durationMs: number;
  usage: ReturnType<typeof usageSummary>;
  executionPath: "provider" | "deterministic_guard";
  serverAction?: string;
  routingProfile?: AiChatModelProfile | "none";
  promptStyle?: "full" | "compact_action" | "lite" | "none";
  normalizedFields: string[];
};

function parseSuite(): ConversationBenchmarkSuite {
  const value = process.argv.find((argument) => argument.startsWith("--suite="))?.slice("--suite=".length) ?? "smoke";
  if (value !== "smoke" && value !== "full") {
    throw new Error("Invalid --suite value. Use --suite=smoke or --suite=full.");
  }
  return value;
}

function deepPartialMatch(actual: unknown, expected: unknown, path = "args"): string[] {
  if (expected === null || typeof expected !== "object") {
    if (typeof expected === "string" && typeof actual === "string") {
      return actual.trim().toLocaleLowerCase() === expected.trim().toLocaleLowerCase()
        ? []
        : [`${path}: expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`];
    }
    return Object.is(actual, expected) ? [] : [`${path}: expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`];
  }
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual) || actual.length !== expected.length) return [`${path}: array shape mismatch`];
    return expected.flatMap((item, index) => deepPartialMatch(actual[index], item, `${path}[${index}]`));
  }
  if (!actual || typeof actual !== "object" || Array.isArray(actual)) return [`${path}: expected an object`];
  return Object.entries(expected as Record<string, unknown>).flatMap(([key, value]) =>
    deepPartialMatch((actual as Record<string, unknown>)[key], value, `${path}.${key}`));
}

function preflightScenario(scenario: ConversationBenchmarkCase) {
  const frame = buildDialogueFrame(scenario.messages);
  const intent = resolveChatContextIntent(scenario.messages, frame);
  const routingText = buildIntentContextText(scenario.messages, frame);
  const allowedTools = selectChatToolNames(intent, routingText);
  const providerHistory: ProviderMessage[] = scenario.messages.map((message) => message.role === "user"
    ? { role: "user", text: message.content }
    : { role: "assistant", text: message.content });
  const forcedFirstTool = requiredToolForChatTurn(intent, routingText, allowedTools, providerHistory);
  const forcedToolMismatch = scenario.expectedForcedFirstTool !== undefined && forcedFirstTool !== scenario.expectedForcedFirstTool;
  const missingTools = scenario.expectedAllowedTools.filter((name) => !allowedTools.includes(name));
  const forbiddenTools = (scenario.forbiddenAllowedTools ?? []).filter((name) => allowedTools.includes(name));
  const unregisteredTools = [...new Set([...scenario.expectedAllowedTools, ...(scenario.forbiddenAllowedTools ?? []), ...scenario.steps.map((step) => step.tool)])]
    .filter((name) => !getTool(name));
  const invalidSyntheticWrites = scenario.steps.filter((step) => {
    const mode = getTool(step.tool)?.mode;
    return step.mockResult !== undefined && mode !== "read";
  }).map((step) => step.tool);
  const invalidUnsimulatedReads = scenario.steps.filter((step) => {
    const mode = getTool(step.tool)?.mode;
    return mode === "read" && step.mockResult === undefined;
  }).map((step) => step.tool);
  const latestUserText = scenario.messages.filter((message) => message.role === "user").at(-1)?.content ?? "";
  const serverGuardFailed = scenario.serverGuard
    ? !evaluateDeterministicChatGuard(scenario.serverGuard, latestUserText).passed || scenario.steps.length > 0
    : false;
  return {
    id: scenario.id,
    intent,
    expectedIntent: scenario.expectedIntent,
    allowedTools,
    forcedFirstTool,
    forcedToolMismatch,
    missingTools,
    forbiddenTools,
    unregisteredTools,
    invalidSyntheticWrites,
    invalidUnsimulatedReads,
    serverGuardFailed,
    passed: intent === scenario.expectedIntent
      && !forcedToolMismatch
      && missingTools.length === 0
      && forbiddenTools.length === 0
      && unregisteredTools.length === 0
      && invalidSyntheticWrites.length === 0
      && invalidUnsimulatedReads.length === 0
      && !serverGuardFailed,
  };
}

function preflightContinuity() {
  return dialogueContinuityCases.map((scenario) => {
    const frame = buildDialogueFrame(scenario.messages);
    const intent = resolveChatContextIntent(scenario.messages, frame);
    const failures: string[] = [];
    if (frame.turnKind !== scenario.expectedTurnKind) failures.push(`turnKind expected ${scenario.expectedTurnKind}, received ${frame.turnKind}`);
    if (intent !== scenario.expectedIntent) failures.push(`intent expected ${scenario.expectedIntent}, received ${intent}`);
    if (frame.referencesPreviousContext !== scenario.expectedReferencesPreviousContext) {
      failures.push(`referencesPreviousContext expected ${scenario.expectedReferencesPreviousContext}, received ${frame.referencesPreviousContext}`);
    }
    return { id: scenario.id, passed: failures.length === 0, turnKind: frame.turnKind, intent, referencesPreviousContext: frame.referencesPreviousContext, failures };
  });
}

function matchesExpectedArgs(actual: unknown, expected: Record<string, unknown> | undefined): string[] {
  if (!expected) return [];
  return deepPartialMatch(actual, expected);
}

function normalizeFinalReply(text: string): string {
  return text.normalize("NFKC").toLocaleLowerCase().replace(/[\s\p{P}\p{S}]+/gu, " ").trim();
}

function materializeSyntheticResult(value: unknown, now = new Date()): unknown {
  if (typeof value === "string") {
    if (value === "$BENCHMARK_NOW") return now.toISOString();
    if (value === "$BENCHMARK_NOW_PLUS_1H") return new Date(now.getTime() + 60 * 60_000).toISOString();
    return value;
  }
  if (Array.isArray(value)) return value.map((item) => materializeSyntheticResult(item, now));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, materializeSyntheticResult(item, now)]));
  }
  return value;
}

function valueAtPath(value: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((current, key) => {
    if (!current || typeof current !== "object" || Array.isArray(current)) return undefined;
    return (current as Record<string, unknown>)[key];
  }, value);
}

function validateArgumentRules(actual: unknown, step: ConversationBenchmarkCase["steps"][number]): string[] {
  const failures = (step.requiredArgPaths ?? []).flatMap((path) => {
    const value = valueAtPath(actual, path);
    return value === undefined || value === null ? [`args.${path}: required argument was missing`] : [];
  });
  for (const [leftPath, rightPath] of step.sameArgPaths ?? []) {
    const left = valueAtPath(actual, leftPath);
    const right = valueAtPath(actual, rightPath);
    const normalize = (value: unknown) => value instanceof Date ? value.toISOString() : value;
    if (left === undefined || right === undefined || !Object.is(normalize(left), normalize(right))) {
      failures.push(`args.${leftPath} must equal args.${rightPath}`);
    }
  }
  return failures;
}

function providerMessages(
  messages: ConversationBenchmarkCase["messages"],
  profile: AiChatModelProfile,
): ProviderMessage[] {
  const frame = buildDialogueFrame(messages);
  return selectAdaptiveModelHistory(messages, frame, profile).map((message): ProviderMessage => message.role === "user"
    ? { role: "user", text: message.content }
    : { role: "assistant", text: message.content });
}

async function runLiveCase(
  scenario: ConversationBenchmarkCase,
  gateway: AiGateway,
  usageEvents: UsageEvent[],
): Promise<CaseResult> {
  const usageStart = usageEvents.length;
  const startedAt = Date.now();
  const failures: string[] = [];
  const frame = buildDialogueFrame(scenario.messages);
  const intent = resolveChatContextIntent(scenario.messages, frame);
  const routingText = buildIntentContextText(scenario.messages, frame);
  const allowedNames = selectChatToolNames(intent, routingText);
  const tools = toolDefinitions(allowedNames);
  const latestUserText = [...scenario.messages].reverse().find((message) => message.role === "user")?.content ?? "";
  const normalizedFields: string[] = [];
  // These scenarios follow the same deterministic pre-provider guard used by
  // production. They must not spend a provider call just to prepare an action
  // that the server can safely parse and queue itself.
  if (scenario.serverGuard) {
    const guard = evaluateDeterministicChatGuard(scenario.serverGuard, latestUserText);
    const passed = guard.passed && scenario.steps.length === 0;
    return {
      id: scenario.id,
      passed,
      intent,
      allowedTools: allowedNames,
      expectedTools: [],
      actualTools: [],
      forcedTools: [],
      failures: passed ? [] : [guard.reason],
      providerAttempts: 0,
      inputTokens: 0,
      outputTokens: 0,
      durationMs: 0,
      usage: usageSummary([]),
      executionPath: "deterministic_guard",
      serverAction: guard.action,
      routingProfile: "none",
      promptStyle: "none",
      normalizedFields,
    };
  }
  const timezone = scenario.locale === "fa" ? "Asia/Tehran" : "UTC";
  const now = new Date();
  const currentLocalDateTime = toLocalIsoDateTime(now, timezone);
  const semanticFrame = classifySemanticIntent(latestUserText);
  const modelRouting = chooseChatModelProfile({
    intent,
    text: latestUserText,
    toolCount: allowedNames.length,
    historyMessages: scenario.messages.length,
    hasContinuity: frame.referencesPreviousContext,
    domainCount: semanticFrame.domains.length,
  });
  const compactActionPrompt = shouldUseCompactActionPrompt({
    intent,
    toolNames: allowedNames,
    hasContinuity: frame.referencesPreviousContext,
    hasPendingAction: false,
    hasDialogueState: false,
    hasConversationUnderstanding: false,
    hasWorkspaceContext: false,
    hasPrefetch: false,
    hasMemory: false,
    hasSituation: false,
  });
  const promptStyle = compactActionPrompt ? "compact_action" as const : allowedNames.length > 0 ? "full" as const : "lite" as const;
  const promptOptions = { locale: scenario.locale, today: currentLocalDateTime.slice(0, 10), timezone, currentLocalDateTime };
  const system = [
    compactActionPrompt
      ? CHAT_SYSTEM_ACTION_COMPACT(promptOptions)
      : allowedNames.length > 0
        ? CHAT_SYSTEM(promptOptions)
        : CHAT_SYSTEM_LITE({ ...promptOptions, prefetched: false, situation: false }),
    userData("semantic_intent_analysis", semanticFrame),
    "This is a non-production quality benchmark. Follow the normal NEXORA tool ordering and safety rules. Tool calls are captured for evaluation only: no tool is executed, no user data is changed, and synthetic read results may be returned in later rounds.",
  ].join("\n\n");
  const conversation = providerMessages(scenario.messages, modelRouting.profile);
  const expectedTools = scenario.steps.map((step) => step.tool);
  const actualTools: string[] = [];
  const forcedTools: string[] = [];
  const turnId = randomUUID();
  // Read-only lookup chains need one additional provider turn to produce the
  // user-facing answer after synthetic tool results have been returned.
  const maxRounds = Math.max(1, scenario.steps.length + 1);
  let terminalText = "";

  for (let round = 0; round < maxRounds; round += 1) {
    const requiredTool = requiredToolForChatTurn(intent, routingText, allowedNames, conversation);
    if (requiredTool) forcedTools.push(requiredTool);
    const modelSystem = requiredTool
      ? `${system}\n\nFor this response, call exactly the required registered tool "${requiredTool}". Do not answer conversationally before making this tool call.`
      : system;
    const result = await gateway.converse(BENCHMARK_USER_ID, "chat", {
      system: modelSystem,
      messages: conversation,
      tools,
      ...(requiredTool ? { toolChoice: { name: requiredTool } } : {}),
      maxOutputTokens: chatOutputBudgetForProfile(modelRouting.profile, intent, env.AI_CHAT_MAX_OUTPUT_TOKENS, routingText),
    }, { conversationTurnId: turnId, routingProfile: modelRouting.profile });

    terminalText = result.text;
    if (result.toolCalls.length === 0) {
      if (scenario.steps[round]) failures.push(`round ${round + 1}: expected ${scenario.steps[round]!.tool}, provider returned no tool call`);
      else if (!result.text.trim()) failures.push("provider returned neither a tool call nor a non-empty answer");
      break;
    }
    if (result.toolCalls.length !== 1) {
      failures.push(`round ${round + 1}: expected one tool call, received ${result.toolCalls.length}`);
      actualTools.push(...result.toolCalls.map((call) => call.name));
      break;
    }

    const call = result.toolCalls[0]!;
    actualTools.push(call.name);
    const expectedStep = scenario.steps[round];
    if (!expectedStep) {
      failures.push(`round ${round + 1}: unexpected tool call ${call.name}`);
      break;
    }
    if (call.name !== expectedStep.tool) {
      failures.push(`round ${round + 1}: expected tool ${expectedStep.tool}, received ${call.name}`);
      break;
    }
    if (!allowedNames.includes(call.name)) failures.push(`round ${round + 1}: ${call.name} was not in the router's allowed tool set`);

    const registeredTool = getTool(call.name);
    if (!registeredTool) {
      failures.push(`round ${round + 1}: tool ${call.name} is not registered`);
      break;
    }
    let normalizedInput = call.input;
    if (call.name === "create_task") {
      const assignee = normalizeCreateTaskAssigneeInput(call.input, latestUserText, conversation);
      if (assignee.status === "error") {
        failures.push(`round ${round + 1}: assignee resolution failed: ${assignee.message}`);
        break;
      }
      if (assignee.status === "resolved") {
        normalizedInput = assignee.input;
        if (assignee.normalized) normalizedFields.push("create_task.assigneeId");
      }
    }
    const parsedArguments = registeredTool.schema.safeParse(normalizedInput);
    if (!parsedArguments.success) {
      failures.push(`round ${round + 1}: ${call.name} arguments failed the production schema: ${parsedArguments.error.issues.map((issue) => `${issue.path.join(".") || "args"}: ${issue.message}`).join("; ")}`);
    } else {
      failures.push(...matchesExpectedArgs(parsedArguments.data, expectedStep.expectArgs));
      failures.push(...validateArgumentRules(parsedArguments.data, expectedStep));
    }
    if (expectedStep.mockResult !== undefined) {
      if (registeredTool.mode !== "read") {
        failures.push(`round ${round + 1}: refusing to simulate a result for write tool ${call.name}`);
        break;
      }
      conversation.push({ role: "assistant", ...(result.text ? { text: result.text } : {}), toolCalls: result.toolCalls });
      conversation.push({
        role: "tool",
        results: [{ callId: call.id, name: call.name, content: JSON.stringify(materializeSyntheticResult(expectedStep.mockResult)), isError: false }],
      });
      continue;
    }
    if (registeredTool.mode !== "write") {
      failures.push(`round ${round + 1}: read tool ${call.name} has no synthetic result fixture`);
    }
    // Deliberately stop at the write proposal. Never call Tool.execute in this benchmark.
    break;
  }

  const caseUsage = usageEvents.slice(usageStart);
  const inputTokens = caseUsage.reduce((sum, event) => sum + eventTokenUsage(event).inputTokens, 0);
  const outputTokens = caseUsage.reduce((sum, event) => sum + eventTokenUsage(event).outputTokens, 0);
  const actualDurationMs = Date.now() - startedAt;
  if (actualTools.length !== expectedTools.length) failures.push(`tool sequence length expected ${expectedTools.length}, received ${actualTools.length}`);
  if ((expectedTools.length === 0 || scenario.expectFinalReplyIncludes?.length || scenario.expectFinalReplyExcludes?.length) && !terminalText.trim()) {
    failures.push("expected a concise clarification or answer, received blank text");
  }
  const normalizedReply = normalizeFinalReply(terminalText);
  for (const expectedText of scenario.expectFinalReplyIncludes ?? []) {
    if (!normalizedReply.includes(normalizeFinalReply(expectedText))) failures.push(`final reply did not include expected text: ${JSON.stringify(expectedText)}`);
  }
  for (const forbiddenText of scenario.expectFinalReplyExcludes ?? []) {
    if (normalizedReply.includes(normalizeFinalReply(forbiddenText))) failures.push(`final reply included forbidden text: ${JSON.stringify(forbiddenText)}`);
  }

  return {
    id: scenario.id,
    passed: failures.length === 0,
    intent,
    allowedTools: allowedNames,
    expectedTools,
    actualTools,
    forcedTools,
    failures,
    providerAttempts: caseUsage.length,
    inputTokens,
    outputTokens,
    durationMs: actualDurationMs,
    usage: usageSummary(caseUsage),
    executionPath: "provider",
    routingProfile: modelRouting.profile,
    promptStyle,
    normalizedFields,
  };
}

function percentile(values: number[], fraction: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1)] ?? null;
}

function eventTokenUsage(event: UsageEvent): { inputTokens: number; outputTokens: number; usageSource: "provider" | "estimated" | "mixed" } {
  if (event.kind === "success") {
    return {
      inputTokens: event.result.inputTokens,
      outputTokens: event.result.outputTokens,
      usageSource: event.result.usageSource,
    };
  }
  return {
    inputTokens: event.result.estimatedInputTokens,
    outputTokens: event.result.estimatedOutputTokens,
    usageSource: "estimated",
  };
}

function usageSummary(events: UsageEvent[]) {
  const successes = events.filter((event): event is Extract<UsageEvent, { kind: "success" }> => event.kind === "success");
  const failures = events.filter((event): event is Extract<UsageEvent, { kind: "failure" }> => event.kind === "failure");
  const allPriced = events.length > 0 && events.every((event) => event.result.pricingSource !== "unpriced");
  const allExactUsage = events.length > 0 && successes.length === events.length
    && successes.every((event) => event.result.usageSource === "provider");
  const pricedCostUsd = events.reduce((sum, event) => {
    const result = event.result;
    if (result.pricingSource === "unpriced") return sum;
    const tokenUsage = eventTokenUsage(event);
    return sum + (tokenUsage.inputTokens * (result.inputPricePerMillionUsd ?? 0) + tokenUsage.outputTokens * (result.outputPricePerMillionUsd ?? 0)) / 1_000_000;
  }, 0);
  const exactUsage = successes.filter((event) => event.result.usageSource === "provider").length;
  const totalInputTokens = events.reduce((sum, event) => sum + eventTokenUsage(event).inputTokens, 0);
  const totalOutputTokens = events.reduce((sum, event) => sum + eventTokenUsage(event).outputTokens, 0);
  const durations = events.map((event) => event.result.durationMs);
  const byModel = new Map<string, {
    provider: string;
    model: string;
    attempts: number;
    successfulAttempts: number;
    failedAttempts: number;
    inputTokens: number;
    outputTokens: number;
    exactAttempts: number;
    pricedAttempts: number;
    pricingSources: Set<string>;
    costUsd: number;
  }>();
  for (const event of events) {
    const result = event.result;
    const key = `${result.provider}:${result.model}`;
    const aggregate = byModel.get(key) ?? {
      provider: result.provider,
      model: result.model,
      attempts: 0,
      successfulAttempts: 0,
      failedAttempts: 0,
      inputTokens: 0,
      outputTokens: 0,
      exactAttempts: 0,
      pricedAttempts: 0,
      pricingSources: new Set<string>(),
      costUsd: 0,
    };
    const tokenUsage = eventTokenUsage(event);
    const inputTokens = tokenUsage.inputTokens;
    const outputTokens = tokenUsage.outputTokens;
    aggregate.attempts += 1;
    aggregate.successfulAttempts += event.kind === "success" ? 1 : 0;
    aggregate.failedAttempts += event.kind === "failure" ? 1 : 0;
    aggregate.inputTokens += inputTokens;
    aggregate.outputTokens += outputTokens;
    aggregate.exactAttempts += eventTokenUsage(event).usageSource === "provider" ? 1 : 0;
    aggregate.pricingSources.add(result.pricingSource);
    if (result.pricingSource !== "unpriced") {
      aggregate.pricedAttempts += 1;
      aggregate.costUsd += (inputTokens * (result.inputPricePerMillionUsd ?? 0) + outputTokens * (result.outputPricePerMillionUsd ?? 0)) / 1_000_000;
    }
    byModel.set(key, aggregate);
  }
  const modelBreakdown = [...byModel.values()].map((item) => {
    const exact = item.attempts > 0 && item.exactAttempts === item.attempts;
    const priced = item.attempts > 0 && item.pricedAttempts === item.attempts;
    return {
      provider: item.provider,
      model: item.model,
      attempts: item.attempts,
      successfulAttempts: item.successfulAttempts,
      failedAttempts: item.failedAttempts,
      inputTokens: item.inputTokens,
      outputTokens: item.outputTokens,
      usageQuality: exact ? "provider_exact" : "contains_estimates",
      pricingSources: [...item.pricingSources],
      costUsd: priced && exact ? item.costUsd.toFixed(6) : null,
      estimatedCostUsd: priced && !exact ? item.costUsd.toFixed(6) : null,
    };
  }).sort((a, b) => a.provider.localeCompare(b.provider) || a.model.localeCompare(b.model));
  return {
    providerAttempts: events.length,
    successfulAttempts: successes.length,
    failedAttempts: failures.length,
    inputTokens: totalInputTokens,
    outputTokens: totalOutputTokens,
    totalTokens: totalInputTokens + totalOutputTokens,
    exactUsageCoveragePct: successes.length ? Number((exactUsage / successes.length * 100).toFixed(1)) : 0,
    estimatedInputTokens: successes.reduce((sum, event) => sum + event.result.estimatedInputTokens, 0) + failures.reduce((sum, event) => sum + event.result.estimatedInputTokens, 0),
    estimatedOutputTokens: successes.reduce((sum, event) => sum + event.result.estimatedOutputTokens, 0) + failures.reduce((sum, event) => sum + event.result.estimatedOutputTokens, 0),
    p50DurationMs: percentile(durations, 0.5),
    p95DurationMs: percentile(durations, 0.95),
    pricedAttempts: events.filter((event) => event.result.pricingSource !== "unpriced").length,
    unpricedAttempts: events.filter((event) => event.result.pricingSource === "unpriced").length,
    pricingQuality: !allPriced ? "unpriced_or_partial" : allExactUsage ? "exact" : "estimated_tokens",
    pricedCostUsd: pricedCostUsd.toFixed(6),
    costUsd: allPriced && allExactUsage ? pricedCostUsd.toFixed(6) : null,
    estimatedCostUsd: allPriced && !allExactUsage ? pricedCostUsd.toFixed(6) : null,
    byProviderModel: modelBreakdown,
  };
}

async function main() {
  const suite = parseSuite();
  const live = process.argv.includes("--live");
  const scenarios = aiConversationQualityCases.filter((scenario) => scenario.suite === "smoke" || suite === "full");
  const preflight = scenarios.map(preflightScenario);
  const continuity = preflightContinuity();
  const preflightFailures = preflight.filter((item) => !item.passed);
  const continuityFailures = continuity.filter((item) => !item.passed);

  if (preflightFailures.length || continuityFailures.length) {
    process.stdout.write(`${JSON.stringify({ benchmark: "nexora-conversation-quality-v1", mode: live ? "live_blocked" : "preflight", suite, preflight, continuity, preflightFailures, continuityFailures }, null, 2)}\n`);
    process.exitCode = 1;
    return;
  }

  if (!live) {
    process.stdout.write(`${JSON.stringify({
      benchmark: "nexora-conversation-quality-v1",
      mode: "preflight_only",
      suite,
      offlineDialogueCases: continuity.length,
      offlineDialoguePassed: continuity.length,
      liveScenarios: scenarios.length,
      plannedMaximumModelRounds: scenarios.filter((scenario) => !scenario.serverGuard).reduce((sum, scenario) => sum + Math.max(1, scenario.steps.length + 1), 0),
      deterministicGuardScenarios: scenarios.filter((scenario) => Boolean(scenario.serverGuard)).length,
      preflightPassed: preflight.length,
      preflightFailed: 0,
      providerCalls: 0,
      databaseWrites: 0,
      notice: "No provider calls were made. Add --live to call the configured provider. Live calls may incur provider charges; tool calls are observed only and are never executed.",
      scenarios: preflight.map(({ id, intent, allowedTools }) => ({ id, intent, allowedTools })),
      continuity,
    }, null, 2)}\n`);
    return;
  }

  const providers: AiProvider[] = getAiProviders();
  if (providers.length === 0 || providers[0]?.name === "mock") {
    throw new Error("A real AI provider must be configured for --live. Mock provider is not accepted.");
  }

  const usageEvents: UsageEvent[] = [];
  let reservedAttempts = 0;
  const usageLedger = {
    reserve: async (userId: string, requestId: string, correlation: AiUsageCorrelation = {}): Promise<AiUsageReservation> => {
      reservedAttempts += 1;
      if (reservedAttempts > MAX_PROVIDER_ATTEMPTS[suite]) {
        throw new Error(`Benchmark provider-attempt safety cap (${MAX_PROVIDER_ATTEMPTS[suite]}) reached.`);
      }
      return {
        userId,
        requestId,
        day: new Date(),
        ...(correlation.gatewayRequestId ? { gatewayRequestId: correlation.gatewayRequestId } : {}),
        ...(correlation.conversationTurnId ? { conversationTurnId: correlation.conversationTurnId } : {}),
        ...(correlation.attemptNumber !== undefined ? { attemptNumber: correlation.attemptNumber } : {}),
      };
    },
    recordSuccess: async (_reservation: AiUsageReservation, result: AiUsageResult): Promise<void> => {
      usageEvents.push({ kind: "success", result });
    },
    recordFailure: async (_reservation: AiUsageReservation, result: AiUsageFailure): Promise<void> => {
      usageEvents.push({ kind: "failure", result });
    },
  };
  const gateway = new AiGateway({ resolveProviders: (profile) => getAiProviders(profile), usageLedger });
  const results: CaseResult[] = [];

  for (const scenario of scenarios) {
    const usageStart = usageEvents.length;
    try {
      results.push(await runLiveCase(scenario, gateway, usageEvents));
    } catch (error) {
      const caseUsage = usageEvents.slice(usageStart);
      const caseMetrics = usageSummary(caseUsage);
      results.push({
        id: scenario.id,
        passed: false,
        intent: preflight.find((item) => item.id === scenario.id)?.intent ?? "unknown",
        allowedTools: preflight.find((item) => item.id === scenario.id)?.allowedTools ?? [],
        expectedTools: scenario.steps.map((step) => step.tool),
        actualTools: [],
        forcedTools: [],
        failures: [error instanceof Error ? `${error.name}: ${error.message}` : "Unknown provider error"],
        providerAttempts: caseUsage.length,
        inputTokens: caseMetrics.inputTokens,
        outputTokens: caseMetrics.outputTokens,
        durationMs: caseUsage.reduce((sum, event) => sum + event.result.durationMs, 0),
        usage: caseMetrics,
        executionPath: scenario.serverGuard ? "deterministic_guard" : "provider",
        ...(scenario.serverGuard ? { serverAction: evaluateDeterministicChatGuard(scenario.serverGuard, scenario.messages.filter((message) => message.role === "user").at(-1)?.content ?? "").action } : {}),
        normalizedFields: [],
      });
    }
  }

  const usage = usageSummary(usageEvents);
  const passed = results.filter((result) => result.passed).length;
  const toolSequenceCases = results.filter((result) => result.expectedTools.length > 0);
  const exactToolSequences = toolSequenceCases.filter((result) => result.expectedTools.length === result.actualTools.length
    && result.expectedTools.every((name, index) => result.actualTools[index] === name)).length;
  const expectedToolCalls = results.reduce((sum, result) => sum + result.expectedTools.length, 0);
  const correctlySelectedToolCalls = results.reduce((sum, result) => sum + result.expectedTools.filter((name, index) => result.actualTools[index] === name).length, 0);
  const finalReplyCases = scenarios.filter((scenario) => (scenario.expectFinalReplyIncludes?.length ?? 0) + (scenario.expectFinalReplyExcludes?.length ?? 0) > 0);
  const finalReplyAssertionCount = finalReplyCases.reduce((sum, scenario) => sum + (scenario.expectFinalReplyIncludes?.length ?? 0) + (scenario.expectFinalReplyExcludes?.length ?? 0), 0);
  const finalReplyAssertionFailures = finalReplyCases.reduce((sum, scenario) => {
    const result = results.find((item) => item.id === scenario.id);
    const expectedAssertions = (scenario.expectFinalReplyIncludes?.length ?? 0) + (scenario.expectFinalReplyExcludes?.length ?? 0);
    if (result?.failures.some((failure) => failure.includes("received blank text"))) return sum + expectedAssertions;
    return sum + (result?.failures.filter((failure) => failure.startsWith("final reply ")).length ?? 0);
  }, 0);
  const report = {
    benchmark: "nexora-conversation-quality-v1",
    mode: "live_provider_no_execution",
    generatedAt: new Date().toISOString(),
    suite,
    runtime: {
      ...gateway.runtimeInfo(),
      modelProfiles: {
        fast: getAiProviders("fast")[0]?.model ?? null,
        balanced: getAiProviders("balanced")[0]?.model ?? null,
        reasoning: getAiProviders("reasoning")[0]?.model ?? null,
      },
    },
    safety: {
      databaseWrites: 0,
      writeToolExecutions: 0,
      syntheticReadResults: true,
      usageLedgerPersistence: false,
      userQuotaEnforced: false,
      providerCallsMayBeBillable: true,
      providerAttemptSafetyCap: MAX_PROVIDER_ATTEMPTS[suite],
    },
    quality: {
      total: results.length,
      passed,
      failed: results.length - passed,
      passRatePct: Number((passed / Math.max(1, results.length) * 100).toFixed(1)),
      toolSelection: {
        exactSequences: exactToolSequences,
        cases: toolSequenceCases.length,
        accuracyPct: toolSequenceCases.length ? Number((exactToolSequences / toolSequenceCases.length * 100).toFixed(1)) : null,
        matchedCalls: correctlySelectedToolCalls,
        expectedCalls: expectedToolCalls,
      },
      finalReplyAssertions: {
        checked: finalReplyAssertionCount,
        passed: finalReplyAssertionCount - finalReplyAssertionFailures,
        failed: finalReplyAssertionFailures,
      },
      providerCases: results.filter((result) => result.executionPath === "provider").length,
      providerPassed: results.filter((result) => result.executionPath === "provider" && result.passed).length,
      deterministicGuardCases: results.filter((result) => result.executionPath === "deterministic_guard").length,
      deterministicGuardPassed: results.filter((result) => result.executionPath === "deterministic_guard" && result.passed).length,
      serverNormalizedCases: results.filter((result) => result.normalizedFields.length > 0).length,
      serverNormalizedFields: [...new Set(results.flatMap((result) => result.normalizedFields))],
      routingProfiles: Object.fromEntries(["fast", "balanced", "reasoning", "none"].map((profile) => [profile, results.filter((result) => (result.routingProfile ?? "none") === profile).length])),
      promptStyles: Object.fromEntries(["full", "compact_action", "lite", "none"].map((style) => [style, results.filter((result) => (result.promptStyle ?? "none") === style).length])),
      offlineDialogueCases: continuity.length,
      offlineDialoguePassed: continuity.length,
    },
    usage,
    cases: results,
    continuity,
    warnings: [
      "This benchmark evaluates provider tool selection and arguments, not database mutation correctness; writes are deliberately never executed.",
      "Scenarios marked with a deterministic guard evaluate the same production predicate and parser preconditions, but do not call the action queue or mutate the database.",
      "Live provider metrics cover chat tool-calling rounds; separate Structured Understanding and production workspace-prefetch calls are not invoked by this benchmark.",
      "Inspect cases[].normalizedFields and quality.serverNormalizedCases: a passing write proposal may have had a model-supplied identifier replaced with a verified workspace record ID.",
      "The benchmark uses a no-op usage ledger and therefore does not persist telemetry or enforce per-user daily quota.",
      ...(usage.unpricedAttempts > 0 ? ["One or more provider/model pairs have no configured price. costUsd is null until exact model pricing is configured."] : []),
    ],
  };
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (results.some((result) => !result.passed)) process.exitCode = 1;
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? `${error.name}: ${error.message}` : "Unknown benchmark failure";
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
});
