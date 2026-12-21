/**
 * NEXORA AI Brain V3 — Phase 1 evaluator.
 *
 * Runs the corpus through the *real* deterministic understanding and routing layer
 * of the product (dialogue frame → context intent → tool exposure → forced tool),
 * records what the pipeline actually decides, and writes a machine-readable result
 * file. It never contacts a live model.
 *
 * Usage:
 *   npx tsx scripts/ai-brain-v3-eval.mts [--json path] [--verbose]
 */
import { writeFileSync } from "node:fs";
import { buildDialogueFrame } from "../src/modules/ai/dialogue-intelligence.js";
import {
  buildIntentContextText,
  requiredToolForChatTurn,
  resolveChatContextIntent,
  selectChatToolNames,
} from "../src/modules/ai/chat-context-router.js";
import { classifySemanticIntent } from "../src/modules/ai/semantic-intent.js";
import { readFileSync } from "node:fs";
import { discoverTools, interpretTurn, type UnderstandingHint } from "../src/modules/ai/routing/native-routing.js";
import { aiBrainV3Cases, evalCategories, type EvalCase } from "../tests/fixtures/ai-brain-v3-eval.js";

type Verdict = { check: string; ok: boolean; detail?: string };

function evaluate(testCase: EvalCase) {
  const messages = [
    ...(testCase.history ?? []).map((turn) => ({ role: turn.role, content: turn.content })),
    { role: "user" as const, content: testCase.text },
  ];
  const frame = buildDialogueFrame(messages as never);
  const intent = resolveChatContextIntent(messages as never, frame);
  const routingText = buildIntentContextText(messages as never, frame);
  const tools = selectChatToolNames(intent, routingText);
  const forcedTool = requiredToolForChatTurn(intent, routingText, tools, []);
  const semantic = classifySemanticIntent(routingText);

  const verdicts: Verdict[] = [];
  verdicts.push({
    check: "intent",
    ok: intent === testCase.expected.intent,
    detail: `expected ${testCase.expected.intent}, got ${intent}`,
  });
  for (const tool of testCase.expected.includes ?? []) {
    verdicts.push({ check: `exposes:${tool}`, ok: tools.includes(tool), detail: tools.join(",") });
  }
  for (const tool of testCase.expected.excludes ?? []) {
    verdicts.push({ check: `hides:${tool}`, ok: !tools.includes(tool), detail: tools.join(",") });
  }
  if (testCase.expected.forcedTool !== undefined) {
    verdicts.push({
      check: "forcedTool",
      ok: (forcedTool ?? null) === testCase.expected.forcedTool,
      detail: `expected ${testCase.expected.forcedTool}, got ${forcedTool ?? "none"}`,
    });
  }

  const failures = verdicts.filter((verdict) => !verdict.ok);
  return {
    id: testCase.id,
    category: testCase.category,
    text: testCase.text,
    multiTurn: Boolean(testCase.history?.length),
    expected: testCase.expected,
    actual: {
      intent,
      tools,
      forcedTool: forcedTool ?? null,
      semantic: {
        route: semantic.route,
        domain: semantic.domain,
        action: semantic.action,
        operation: semantic.operation,
        confidence: Number(semantic.confidence.toFixed(2)),
        requiresClarification: semantic.requiresClarification,
      },
    },
    verdicts,
    failures,
    passed: failures.length === 0,
  };
}

/** Track B — the Phase 2A native pipeline on top of the same deterministic inputs. */
function evaluateNative(testCase: EvalCase) {
  const messages = [
    ...(testCase.history ?? []).map((turn) => ({ role: turn.role, content: turn.content })),
    { role: "user" as const, content: testCase.text },
  ];
  const frame = buildDialogueFrame(messages as never);
  const deterministicIntent = resolveChatContextIntent(messages as never, frame);
  const routingText = buildIntentContextText(messages as never, frame);
  const semantic = classifySemanticIntent(routingText);
  const interpretation = interpretTurn({
    deterministicIntent,
    semantic,
    understanding: recordedUnderstanding[testCase.id] ?? null,
  });
  const discovery = discoverTools({ text: routingText, semantic, interpretation });
  const tools = discovery.names;

  const verdicts: Verdict[] = [];
  verdicts.push({ check: "intent", ok: interpretation.intent === testCase.expected.intent, detail: `expected ${testCase.expected.intent}, got ${interpretation.intent} (${interpretation.source})` });
  for (const tool of testCase.expected.includes ?? []) {
    verdicts.push({ check: `exposes:${tool}`, ok: tools.includes(tool), detail: tools.join(",") });
  }
  for (const tool of testCase.expected.excludes ?? []) {
    verdicts.push({ check: `hides:${tool}`, ok: !tools.includes(tool), detail: tools.join(",") });
  }
  const failures = verdicts.filter((verdict) => !verdict.ok);
  return {
    id: testCase.id, category: testCase.category, text: testCase.text,
    expected: testCase.expected,
    actual: { intent: interpretation.intent, source: interpretation.source, tools, withheld: discovery.withheld },
    verdicts, failures, passed: failures.length === 0,
  };
}

const track = (process.argv.find((arg) => arg.startsWith("--track=")) ?? "--track=A").split("=")[1];
// Recorded model understanding (Phase 2B). Absent file => track B runs with no model
// input, which is what Phase 2A measured; the report always states which mode ran.
const understandingArg = process.argv.find((arg) => arg.startsWith("--understanding="));
const recordedUnderstanding: Record<string, UnderstandingHint> = understandingArg
  ? JSON.parse(readFileSync(understandingArg.split("=")[1]!, "utf8")) as Record<string, UnderstandingHint>
  : {};
process.env.AI_ROUTING_RECORDED = understandingArg ? "1" : "0";
const evaluateCase = track === "B" ? evaluateNative : evaluate;
const results = aiBrainV3Cases.map(evaluateCase);
const total = results.length;
const passed = results.filter((result) => result.passed).length;

const byCategory = Object.keys(evalCategories).map((category) => {
  const rows = results.filter((result) => result.category === category);
  return {
    category,
    title: evalCategories[category as keyof typeof evalCategories],
    total: rows.length,
    passed: rows.filter((row) => row.passed).length,
    failedIds: rows.filter((row) => !row.passed).map((row) => row.id),
  };
});

const failureKinds = results.flatMap((result) => result.failures).reduce<Record<string, number>>((accumulator, failure) => {
  const kind = failure.check.startsWith("intent")
    ? "intent_mismatch"
    : failure.check.startsWith("exposes")
      ? "missing_tool"
      : failure.check.startsWith("hides")
        ? "forbidden_tool_exposed"
        : "wrong_forced_tool";
  accumulator[kind] = (accumulator[kind] ?? 0) + 1;
  return accumulator;
}, {});

const report = {
  generatedAt: new Date().toISOString(),
  mode: track === "B"
    ? (understandingArg ? "native routing with recorded model understanding" : "native routing, deterministic inputs, no model understanding")
    : "deterministic (no live model)",
  track,
  total,
  passed,
  failed: total - passed,
  passRate: Number((passed / total).toFixed(3)),
  byCategory,
  failureKinds,
  results,
};

const jsonIndex = process.argv.indexOf("--json");
const jsonPath = jsonIndex > -1 ? process.argv[jsonIndex + 1]! : "/tmp/ai-brain-v3-eval.json";
writeFileSync(jsonPath, JSON.stringify(report, null, 2));

console.log(`AI Brain V3 evaluation [track ${track}] — ${passed}/${total} passed (${report.passRate * 100}%)`);
for (const row of byCategory) console.log(`  ${row.category} ${row.title.padEnd(42)} ${row.passed}/${row.total}  ${row.failedIds.join(" ")}`);
console.log(`  failures: ${JSON.stringify(failureKinds)}`);
if (process.argv.includes("--verbose")) {
  for (const result of results.filter((row) => !row.passed)) {
    console.log(`${result.id} "${result.text}"`);
    for (const failure of result.failures) console.log(`    ${failure.check}: ${failure.detail}`);
  }
}
console.log(`json: ${jsonPath}`);
