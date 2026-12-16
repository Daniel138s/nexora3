import { bilingualStressScenarios } from "../tests/fixtures/ai-bilingual-stress-benchmark.js";
import { evaluateBilingualStressScenario, summarizeBilingualStress } from "../src/modules/ai/bilingual-stress-evaluator.js";

const results = bilingualStressScenarios.map(evaluateBilingualStressScenario);
const summary = summarizeBilingualStress(results);
const report = {
  benchmark: "nexora-bilingual-ai-stress-v1",
  mode: "offline_provider_independent",
  intendedScenarios: 500,
  actualScenarios: summary.total,
  summary,
  providerCalls: 0,
  databaseWrites: 0,
  notice: "Exercises production memory capture/retrieval, routing, task-title/action parsing, and dialogue continuity. It does not generate provider prose; run the capped live conversation benchmark separately to inspect model responses.",
};
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
if (summary.total !== 500 || summary.failed > 0) process.exitCode = 1;
