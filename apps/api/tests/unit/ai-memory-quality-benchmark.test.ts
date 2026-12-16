import { describe, expect, it } from "vitest";
import { memoryCaptureBenchmarkCases, memoryRecallBenchmarkCases } from "../fixtures/ai-memory-quality-benchmark.js";
import { explicitFact, looksSensitive, normalizeMemoryContent } from "../../src/modules/ai/memory-language.js";
import { inferMemoryCategory, rankRelevantMemories } from "../../src/modules/ai/memory-retrieval.js";

describe("bilingual memory-quality benchmark v1", () => {
  it("has balanced Persian and English consent/safety coverage", () => {
    for (const locale of ["fa", "en"] as const) {
      expect(memoryCaptureBenchmarkCases.filter((item) => item.locale === locale)).toHaveLength(10);
      expect(memoryRecallBenchmarkCases.filter((item) => item.locale === locale)).toHaveLength(4);
    }
  });

  it("matches the gold capture labels without storing unrequested or sensitive facts", () => {
    for (const scenario of memoryCaptureBenchmarkCases) {
      const extracted = explicitFact(scenario.input);
      const stored = extracted && extracted.length <= 500 && !looksSensitive(extracted)
        ? normalizeMemoryContent(extracted)
        : null;
      expect(stored, scenario.id).toBe(scenario.expectedFact);
      if (stored && scenario.expectedCategory) {
        expect(inferMemoryCategory(stored), scenario.id).toBe(scenario.expectedCategory);
      }
      if (extracted && looksSensitive(extracted)) expect(stored, scenario.id).toBeNull();
    }
  });

  it("keeps sensitive candidate memories out of retrieval results", () => {
    for (const scenario of memoryRecallBenchmarkCases) {
      const returnedIds = rankRelevantMemories(scenario.memories, scenario.query, 3).map((item) => item.id);
      for (const id of scenario.forbiddenIds ?? []) expect(returnedIds, `${scenario.id}: ${id}`).not.toContain(id);
    }
  });
});
