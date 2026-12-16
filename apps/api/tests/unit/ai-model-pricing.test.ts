import { describe, expect, it } from "vitest";
import { calculateCostMicrosUsd, isPrimaryAiModelPriced, resolveAiModelPricing } from "../../src/modules/ai/model-pricing.js";

describe("AI model pricing", () => {
  const base = {
    AI_MODEL_PRICING_JSON: JSON.stringify({
      "gapgpt:gpt-5.6-terra": { inputUsdPerMillionTokens: 0.2, outputUsdPerMillionTokens: 0.8 },
      "gapgpt:*": { inputUsdPerMillionTokens: 0.4, outputUsdPerMillionTokens: 1.6 },
    }),
    AI_PROVIDER: "gapgpt",
    GAPGPT_MODEL: "gpt-5.6-terra",
    AI_INPUT_PRICE_PER_MILLION_USD: 0,
    AI_OUTPUT_PRICE_PER_MILLION_USD: 0,
  } as const;

  it("prefers an exact model price over the GapGPT wildcard", () => {
    expect(resolveAiModelPricing("gapgpt", "gpt-5.6-terra", base)).toEqual({
      source: "model_catalog", inputUsdPerMillionTokens: 0.2, outputUsdPerMillionTokens: 0.8,
    });
  });

  it("uses the GapGPT wildcard for an unlisted model", () => {
    expect(resolveAiModelPricing("gapgpt", "future-gapgpt-model", base)).toEqual({
      source: "model_catalog", inputUsdPerMillionTokens: 0.4, outputUsdPerMillionTokens: 1.6,
    });
  });

  it("applies legacy rates only to the configured GapGPT model", () => {
    const config = { ...base, AI_MODEL_PRICING_JSON: "{}", AI_INPUT_PRICE_PER_MILLION_USD: 0.3, AI_OUTPUT_PRICE_PER_MILLION_USD: 1.2 };
    expect(resolveAiModelPricing("other-provider", "fallback-model", config).source).toBe("unpriced");
    expect(resolveAiModelPricing("gapgpt", "gpt-5.6-terra", config)).toEqual({
      source: "legacy_primary", inputUsdPerMillionTokens: 0.3, outputUsdPerMillionTokens: 1.2,
    });
    expect(resolveAiModelPricing("gapgpt", "changed-model", config).source).toBe("unpriced");
  });

  it("does not mistake test-mock pricing for a priced primary model", () => {
    const mockOnly = { ...base, AI_MODEL_PRICING_JSON: JSON.stringify({ "mock:*": { inputUsdPerMillionTokens: 0.1, outputUsdPerMillionTokens: 0.2 } }) };
    expect(isPrimaryAiModelPriced(mockOnly)).toBe(false);
    expect(isPrimaryAiModelPriced(base)).toBe(true);
  });

  it("calculates USD micro-units from per-million-token rates", () => {
    const pricing = resolveAiModelPricing("gapgpt", "gpt-5.6-terra", base);
    expect(calculateCostMicrosUsd(1_000, 500, pricing)).toBe(600n);
  });
});
