import { describe, expect, it } from "vitest";
import { bilingualStressScenarios } from "../fixtures/ai-bilingual-stress-benchmark.js";
import { evaluateBilingualStressScenario } from "../../src/modules/ai/bilingual-stress-evaluator.js";

const groups = ["capture", "recall", "routing", "task_parse", "continuity"] as const;

describe("500-case bilingual AI stress benchmark", () => {
  it("contains 250 Persian and 250 English scenarios with 100 cases per subsystem", () => {
    expect(bilingualStressScenarios).toHaveLength(500);
    for (const locale of ["fa", "en"] as const) {
      expect(bilingualStressScenarios.filter((scenario) => scenario.locale === locale)).toHaveLength(250);
    }
    for (const group of groups) {
      expect(bilingualStressScenarios.filter((scenario) => scenario.group === group)).toHaveLength(100);
    }
  });

  it("uses 500 distinct user-visible inputs and conversation transcripts", () => {
    const surfaces = bilingualStressScenarios.map((scenario) => {
      if (scenario.group === "capture") return `${scenario.locale}:${scenario.input}`;
      if (scenario.group === "recall") return `${scenario.locale}:${scenario.query}`;
      if (scenario.group === "routing" || scenario.group === "task_parse") return `${scenario.locale}:${scenario.text}`;
      return `${scenario.locale}:${scenario.messages.map((message) => `${message.role}:${message.content}`).join("|")}`;
    });
    expect(new Set(surfaces).size).toBe(500);
  });

  it.each(bilingualStressScenarios)("$id — passes its production-path stress check", (scenario) => {
    const result = evaluateBilingualStressScenario(scenario);
    expect(result.failures, `${scenario.id}: ${result.failures.join("; ")}`).toEqual([]);
  });
});
