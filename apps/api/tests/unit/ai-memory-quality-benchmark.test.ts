import { describe, expect, it } from "vitest";
import { memoryCaptureBenchmarkCases, memoryConflictBenchmarkCases, memoryRecallBenchmarkCases } from "../fixtures/ai-memory-quality-benchmark.js";
import { explicitFact, looksSensitive, normalizeMemoryContent, recallKind } from "../../src/modules/ai/memory-language.js";
import { inferMemoryCategory, rankRelevantMemories } from "../../src/modules/ai/memory-retrieval.js";
import { findContradictoryMemories } from "../../src/modules/ai/memory-conflicts.js";

describe("bilingual memory-quality benchmark v1", () => {
  it("has balanced Persian and English consent/safety coverage", () => {
    for (const locale of ["fa", "en"] as const) {
      expect(memoryCaptureBenchmarkCases.filter((item) => item.locale === locale)).toHaveLength(11);
      expect(memoryConflictBenchmarkCases.filter((item) => item.locale === locale)).toHaveLength(4);
      expect(memoryRecallBenchmarkCases.filter((item) => item.locale === locale)).toHaveLength(5);
    }
  });

  it("routes decision, episode, behavior and workspace recall to typed memories", () => {
    const rows = [
      { id: "decision", content: "We decided to prioritize launch quality because reliability matters", category: "decisions", updatedAt: new Date("2026-12-15T00:00:00Z") },
      { id: "episode", content: "Last week I attended a biology conference", category: "episodes", updatedAt: new Date("2026-12-14T00:00:00Z") },
      { id: "behavior", content: "I usually focus best in the morning", category: "behavioral", updatedAt: new Date("2026-12-13T00:00:00Z") },
      { id: "workspace", content: "Project Aurora has two open tasks", category: "workspace", updatedAt: new Date("2026-12-12T00:00:00Z") },
    ];
    const examples = [
      { query: "What did we decide?", kind: "decisions", id: "decision" },
      { query: "What happened last week?", kind: "episodes", id: "episode" },
      { query: "What are my habits?", kind: "behavioral", id: "behavior" },
      { query: "What did I save about project Aurora?", kind: "workspace", id: "workspace" },
    ];
    for (const example of examples) {
      expect(recallKind(example.query)).toBe(example.kind);
      expect(rankRelevantMemories(rows, example.query, 3)[0]?.id, example.query).toBe(example.id);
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

  it("detects only narrowly supported contradictory preference claims", () => {
    for (const scenario of memoryConflictBenchmarkCases) {
      const ids = findContradictoryMemories(scenario.candidate, scenario.existing).map((item) => item.id);
      expect(ids, scenario.id).toEqual(scenario.expectedConflictingIds);
    }
  });

  it("retrieves the expected memories and keeps sensitive candidates out of results", () => {
    for (const scenario of memoryRecallBenchmarkCases) {
      const returnedIds = rankRelevantMemories(scenario.memories, scenario.query, 3).map((item) => item.id);
      if (scenario.id.includes("colloquial-preferences")) expect(recallKind(scenario.query), scenario.id).toBe("preferences");
      for (const id of scenario.relevantIds) expect(returnedIds, `${scenario.id}: missing ${id}`).toContain(id);
      for (const id of scenario.forbiddenIds ?? []) expect(returnedIds, `${scenario.id}: ${id}`).not.toContain(id);
    }
  });
});
