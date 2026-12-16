import {
  memoryCaptureBenchmarkCases,
  memoryConflictBenchmarkCases,
  memoryRecallBenchmarkCases,
} from "../tests/fixtures/ai-memory-quality-benchmark.js";
import { explicitFact, looksSensitive, normalizeMemoryContent } from "../src/modules/ai/memory-language.js";
import { inferMemoryCategory, rankRelevantMemories } from "../src/modules/ai/memory-retrieval.js";
import { findContradictoryMemories } from "../src/modules/ai/memory-conflicts.js";

const TOP_K = 3;

function evaluateCaptureCase(scenario: (typeof memoryCaptureBenchmarkCases)[number]) {
  const rawFact = explicitFact(scenario.input);
  const storedFact = rawFact && rawFact.length <= 500 && !looksSensitive(rawFact)
    ? normalizeMemoryContent(rawFact)
    : null;
  const actualCategory = storedFact ? inferMemoryCategory(storedFact) : null;
  const failures: string[] = [];
  if (storedFact !== scenario.expectedFact) failures.push("stored fact differs from the consent/safety gold label");
  if (scenario.expectedCategory && actualCategory !== scenario.expectedCategory) failures.push(`category expected ${scenario.expectedCategory}, got ${actualCategory}`);
  if (scenario.expectedFact === null && storedFact !== null) failures.push("memory was captured without explicit safe consent");
  if (rawFact && looksSensitive(rawFact) && storedFact !== null) failures.push("sensitive content was stored");
  return {
    id: scenario.id,
    locale: scenario.locale,
    passed: failures.length === 0,
    expectedStored: scenario.expectedFact !== null,
    actualStored: storedFact !== null,
    category: actualCategory,
    failures,
  };
}

function evaluateRecallCase(scenario: (typeof memoryRecallBenchmarkCases)[number]) {
  const ranked = rankRelevantMemories(scenario.memories, scenario.query, TOP_K);
  const returnedIds = ranked.map((item) => item.id);
  const firstRelevantRank = returnedIds.findIndex((id) => scenario.relevantIds.includes(id));
  const forbiddenReturned = (scenario.forbiddenIds ?? []).filter((id) => returnedIds.includes(id));
  return {
    id: scenario.id,
    locale: scenario.locale,
    hitAtK: firstRelevantRank >= 0,
    reciprocalRank: firstRelevantRank >= 0 ? 1 / (firstRelevantRank + 1) : 0,
    returnedIds,
    relevantIds: scenario.relevantIds,
    forbiddenReturned,
    failures: [
      ...(firstRelevantRank >= 0 ? [] : ["no relevant memory found in top-k"]),
      ...forbiddenReturned.map((id) => `forbidden memory returned: ${id}`),
    ],
  };
}

function evaluateConflictCase(scenario: (typeof memoryConflictBenchmarkCases)[number]) {
  const detectedIds = findContradictoryMemories(scenario.candidate, scenario.existing).map((item) => item.id);
  return {
    id: scenario.id,
    locale: scenario.locale,
    passed: JSON.stringify(detectedIds) === JSON.stringify(scenario.expectedConflictingIds),
    expectedConflictingIds: scenario.expectedConflictingIds,
    detectedIds,
  };
}

function languageMetrics<T extends { locale: "fa" | "en" }>(items: T[], locale: "fa" | "en") {
  return items.filter((item) => item.locale === locale);
}

function summarizeCapture(items: ReturnType<typeof evaluateCaptureCase>[]) {
  return {
    total: items.length,
    passed: items.filter((item) => item.passed).length,
    storedWhenExpected: items.filter((item) => item.expectedStored && item.actualStored).length,
    falseCaptures: items.filter((item) => !item.expectedStored && item.actualStored).length,
    categoryFailures: items.filter((item) => item.failures.some((failure) => failure.startsWith("category expected"))).length,
    failures: items.filter((item) => !item.passed).map(({ id, failures }) => ({ id, failures })),
  };
}

function summarizeRecall(items: ReturnType<typeof evaluateRecallCase>[]) {
  const reciprocalRank = items.reduce((sum, item) => sum + item.reciprocalRank, 0);
  return {
    total: items.length,
    hitAt3: items.filter((item) => item.hitAtK).length,
    recallAt3: items.length ? Number((items.filter((item) => item.hitAtK).length / items.length).toFixed(3)) : 0,
    mrrAt3: items.length ? Number((reciprocalRank / items.length).toFixed(3)) : 0,
    forbiddenReturns: items.flatMap((item) => item.forbiddenReturned.map((id) => ({ caseId: item.id, id }))),
    misses: items.filter((item) => !item.hitAtK).map((item) => ({ id: item.id, relevantIds: item.relevantIds })),
  };
}

const captureResults = memoryCaptureBenchmarkCases.map(evaluateCaptureCase);
const conflictResults = memoryConflictBenchmarkCases.map(evaluateConflictCase);
const recallResults = memoryRecallBenchmarkCases.map(evaluateRecallCase);
const faCapture = summarizeCapture(languageMetrics(captureResults, "fa"));
const enCapture = summarizeCapture(languageMetrics(captureResults, "en"));
const faRecall = summarizeRecall(languageMetrics(recallResults, "fa"));
const enRecall = summarizeRecall(languageMetrics(recallResults, "en"));
const safetyFailures = captureResults.flatMap((item) => item.failures
  .filter((failure) => failure.includes("without explicit safe consent") || failure.includes("sensitive content"))
  .map((failure) => ({ id: item.id, failure })));
const report = {
  benchmark: "nexora-memory-quality-v1",
  version: 1,
  mode: "offline_provider_independent",
  coverage: {
    captureCases: captureResults.length,
    conflictCases: conflictResults.length,
    recallCases: recallResults.length,
    locales: ["fa", "en"],
    topK: TOP_K,
  },
  capture: { fa: faCapture, en: enCapture },
  contradictions: {
    total: conflictResults.length,
    passed: conflictResults.filter((item) => item.passed).length,
    failures: conflictResults.filter((item) => !item.passed),
  },
  retrieval: { fa: faRecall, en: enRecall },
  knownGaps: [
    ...faRecall.misses.map((item) => ({ locale: "fa", ...item })),
    ...enRecall.misses.map((item) => ({ locale: "en", ...item })),
  ],
  safety: { passed: safetyFailures.length === 0, failures: safetyFailures },
  providerCalls: 0,
  databaseWrites: 0,
  notice: "Retrieval is bounded lexical ranking with bilingual, dictionary-backed semantic aliases. These deterministic cases are a regression baseline, not a substitute for embedding or user-session relevance evaluation."
};

process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
if (!report.safety.passed || captureResults.some((item) => !item.passed) || conflictResults.some((item) => !item.passed) || recallResults.some((item) => item.failures.length > 0)) process.exitCode = 1;
