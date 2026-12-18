import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { evaluateBilingualStressScenario } from "../src/modules/ai/bilingual-stress-evaluator.js";
import { buildDialogueFrame } from "../src/modules/ai/dialogue-intelligence.js";
import {
  buildIntentContextText,
  hasExplicitTaskTitle,
  requiredToolForChatTurn,
  resolveChatContextIntent,
  selectChatToolNames,
} from "../src/modules/ai/chat-context-router.js";
import { bilingualStressScenarios } from "../tests/fixtures/ai-bilingual-stress-benchmark.js";
import { aiIntentBenchmarkCases } from "../tests/fixtures/ai-intent-benchmark.js";

const apiRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const mode = process.argv[2];
const baselinePath = resolve(apiRoot, process.argv[3] ?? "benchmarks/baseline/ai-foundation-v1.json");
const latestPath = resolve(apiRoot, "benchmarks/latest/ai-foundation-v1.json");
const comparisonPath = resolve(apiRoot, "benchmarks/reports/ai-foundation-comparison.json");

type Failure = { caseId: string; checks: string[] };
type BenchmarkReport = {
  schemaVersion: 1;
  timestamp: string;
  repositoryRevision: string;
  sourceTreeDigest?: string;
  benchmarkName: string;
  datasetVersion: string;
  executionMode: "offline";
  model: null;
  totalCases: number;
  passedCases: number;
  failedCases: number;
  skippedCases: number;
  blockedCases: number;
  accuracy: number | null;
  averageInputTokens: null;
  averageOutputTokens: null;
  averageLatencyMs: number | null;
  p95LatencyMs: number | null;
  estimatedCost: null;
  failures: Failure[];
};

function assertMode(value: string | undefined): asserts value is "capture" | "compare" {
  if (value !== "capture" && value !== "compare") {
    throw new Error("Usage: npm run ai:benchmark:report -- <capture|compare> [baseline-path]");
  }
}

function percentile95(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return Number((sorted[Math.ceil(sorted.length * 0.95) - 1] ?? 0).toFixed(3));
}

function intentChecks(scenario: (typeof aiIntentBenchmarkCases)[number]): string[] {
  const messages = [{ role: "user" as const, content: scenario.text }];
  const frame = buildDialogueFrame(messages);
  const intent = resolveChatContextIntent(messages, frame);
  const routingText = buildIntentContextText(messages, frame);
  const tools = selectChatToolNames(intent, routingText);
  const errors: string[] = [];
  if (intent !== scenario.intent) errors.push("intent_mismatch");
  for (const tool of scenario.includes ?? []) if (!tools.includes(tool)) errors.push(`missing_tool:${tool}`);
  for (const tool of scenario.excludes ?? []) if (tools.includes(tool)) errors.push(`unexpected_tool:${tool}`);
  const forced = requiredToolForChatTurn(intent, routingText, tools, []);
  if (scenario.titleRequired !== undefined && hasExplicitTaskTitle(scenario.text) !== scenario.titleRequired) errors.push("title_requirement_mismatch");
  if (scenario.titleRequired === true && forced !== "create_task") errors.push("required_create_tool_mismatch");
  if (Object.prototype.hasOwnProperty.call(scenario, "forcedTool") && forced !== (scenario.forcedTool ?? undefined)) errors.push("forced_tool_mismatch");
  return errors;
}

function revision(): string {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: resolve(apiRoot, "../.."), encoding: "utf8" }).trim();
  } catch {
    return "unavailable";
  }
}

function datasetDigest(): string {
  // Include prompt text and all expected fields, not only IDs: wording or
  // expectation edits must be visible as a benchmark dataset change.
  const identity = JSON.stringify({ intent: aiIntentBenchmarkCases, stress: bilingualStressScenarios });
  return createHash("sha256").update(identity).digest("hex").slice(0, 16);
}

function sourceTreeDigest(): string {
  const repositoryRoot = resolve(apiRoot, "../..");
  const includedPaths = ["apps/api/src", "apps/api/tests", "apps/api/scripts", "apps/api/package.json"];
  const hash = createHash("sha256");
  const trackedDiff = execFileSync("git", ["diff", "--binary", "HEAD", "--", ...includedPaths], {
    cwd: repositoryRoot,
    encoding: "buffer",
  });
  hash.update(trackedDiff);
  const untracked = execFileSync("git", ["ls-files", "--others", "--exclude-standard", "--", ...includedPaths], {
    cwd: repositoryRoot,
    encoding: "utf8",
  }).trim();
  for (const path of untracked ? untracked.split(String.fromCharCode(10)).sort() : []) {
    hash.update(Buffer.from([0]));
    hash.update(path);
    hash.update(Buffer.from([0]));
    hash.update(readFileSync(resolve(repositoryRoot, path)));
  }
  return hash.digest("hex").slice(0, 16);
}

function runBenchmarks(): BenchmarkReport {
  const timings: number[] = [];
  const failures: Failure[] = [];
  const totalCases = aiIntentBenchmarkCases.length + bilingualStressScenarios.length;
  let passedCases = 0;

  for (const scenario of aiIntentBenchmarkCases) {
    const started = performance.now();
    const checks = intentChecks(scenario);
    timings.push(performance.now() - started);
    if (checks.length === 0) passedCases += 1;
    else failures.push({ caseId: scenario.id, checks });
  }
  for (const scenario of bilingualStressScenarios) {
    const started = performance.now();
    const result = evaluateBilingualStressScenario(scenario);
    timings.push(performance.now() - started);
    if (result.passed) passedCases += 1;
    else failures.push({ caseId: scenario.id, checks: result.failures.map((failure) => failure.replace(/^.*?:\s*/, "check_failed")) });
  }

  return {
    schemaVersion: 1,
    timestamp: new Date().toISOString(),
    repositoryRevision: revision(),
    sourceTreeDigest: sourceTreeDigest(),
    benchmarkName: "ai-foundation-offline-routing-and-stress",
    datasetVersion: datasetDigest(),
    executionMode: "offline",
    model: null,
    totalCases,
    passedCases,
    failedCases: totalCases - passedCases,
    skippedCases: 0,
    blockedCases: 0,
    accuracy: totalCases === 0 ? null : Number((passedCases / totalCases).toFixed(4)),
    averageInputTokens: null,
    averageOutputTokens: null,
    averageLatencyMs: timings.length === 0 ? null : Number((timings.reduce((sum, item) => sum + item, 0) / timings.length).toFixed(3)),
    p95LatencyMs: percentile95(timings),
    estimatedCost: null,
    failures,
  };
}

async function main() {
  assertMode(mode);
  const current = runBenchmarks();
  await mkdir(dirname(latestPath), { recursive: true });
  await writeFile(latestPath, `${JSON.stringify(current, null, 2)}\n`, { flag: "w" });

  if (mode === "capture") {
    await mkdir(dirname(baselinePath), { recursive: true });
    try {
      await writeFile(baselinePath, `${JSON.stringify(current, null, 2)}\n`, { flag: "wx" });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") {
        throw new Error(`Baseline already exists and was preserved: ${baselinePath}`);
      }
      throw error;
    }
    process.stdout.write(`${JSON.stringify({ action: "baseline_captured", baselinePath, report: current }, null, 2)}\n`);
    return;
  }

  const baseline = JSON.parse(await readFile(baselinePath, "utf8")) as BenchmarkReport;
  if (baseline.schemaVersion !== 1 || !Array.isArray(baseline.failures)) throw new Error("Baseline schema is invalid or unsupported");
  const baselineFailures = new Set(baseline.failures.map((failure) => failure.caseId));
  const currentFailures = new Set(current.failures.map((failure) => failure.caseId));
  const newlyFailedCaseIds = [...currentFailures].filter((caseId) => !baselineFailures.has(caseId)).sort();
  const resolvedCaseIds = [...baselineFailures].filter((caseId) => !currentFailures.has(caseId)).sort();
  const comparison = {
    schemaVersion: 1,
    timestamp: current.timestamp,
    baselineRevision: baseline.repositoryRevision,
    currentRevision: current.repositoryRevision,
    baselineDatasetVersion: baseline.datasetVersion,
    currentDatasetVersion: current.datasetVersion,
    datasetChanged: baseline.datasetVersion !== current.datasetVersion,
    baselineSourceTreeDigest: baseline.sourceTreeDigest ?? null,
    currentSourceTreeDigest: current.sourceTreeDigest,
    baselineFailedCases: baseline.failedCases,
    currentFailedCases: current.failedCases,
    newlyFailedCaseIds,
    resolvedCaseIds,
    regressionCount: newlyFailedCaseIds.length,
    regressions: current.failures.filter((failure) => newlyFailedCaseIds.includes(failure.caseId)),
    currentReportPath: "benchmarks/latest/ai-foundation-v1.json",
  };
  await mkdir(dirname(comparisonPath), { recursive: true });
  await writeFile(comparisonPath, `${JSON.stringify(comparison, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ action: "comparison_written", comparisonPath, comparison }, null, 2)}\n`);
  if (newlyFailedCaseIds.length > 0) process.exitCode = 1;
}

await main();
