import { env } from "../../config/env.js";

export type AiModelPrice = {
  inputUsdPerMillionTokens: number;
  outputUsdPerMillionTokens: number;
};

export type AiPricingResolution = AiModelPrice & {
  source: "model_catalog" | "legacy_primary" | "unpriced";
};

type PricingEnvironment = Pick<
  typeof env,
  | "AI_MODEL_PRICING_JSON"
  | "AI_PROVIDER"
  | "GAPGPT_MODEL"
  | "AI_INPUT_PRICE_PER_MILLION_USD"
  | "AI_OUTPUT_PRICE_PER_MILLION_USD"
>;

/**
 * Resolve a rate for the exact provider/model pair. The legacy pair of price
 * variables is intentionally restricted to the configured GapGPT model.
 */
export function resolveAiModelPricing(
  provider: string,
  model: string,
  configuration: PricingEnvironment = env,
): AiPricingResolution {
  let catalog: Record<string, AiModelPrice> = {};
  try {
    const parsed: unknown = JSON.parse(configuration.AI_MODEL_PRICING_JSON);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      catalog = parsed as Record<string, AiModelPrice>;
    }
  } catch {
    // Startup env validation rejects invalid JSON. Keep this helper fail-safe
    // for tests and defensive use if a nonstandard configuration is supplied.
  }

  const exact = catalog[`${provider}:${model}`];
  const providerDefault = catalog[`${provider}:*`];
  const configured = exact ?? providerDefault;
  if (configured) {
    return { ...configured, source: "model_catalog" };
  }

  const configuredPrimaryModel = configuration.GAPGPT_MODEL;
  if (provider === configuration.AI_PROVIDER
    && model === configuredPrimaryModel
    && (configuration.AI_INPUT_PRICE_PER_MILLION_USD > 0 || configuration.AI_OUTPUT_PRICE_PER_MILLION_USD > 0)) {
    return {
      inputUsdPerMillionTokens: configuration.AI_INPUT_PRICE_PER_MILLION_USD,
      outputUsdPerMillionTokens: configuration.AI_OUTPUT_PRICE_PER_MILLION_USD,
      source: "legacy_primary",
    };
  }

  return {
    inputUsdPerMillionTokens: 0,
    outputUsdPerMillionTokens: 0,
    source: "unpriced",
  };
}

export function calculateCostMicrosUsd(
  inputTokens: number,
  outputTokens: number,
  pricing: AiPricingResolution,
): bigint {
  if (pricing.source === "unpriced") return 0n;
  const micros = inputTokens * pricing.inputUsdPerMillionTokens
    + outputTokens * pricing.outputUsdPerMillionTokens;
  return BigInt(Math.max(0, Math.round(micros)));
}


/** Whether the currently configured primary provider/model has a usable rate. */
export function isPrimaryAiModelPriced(configuration: PricingEnvironment = env): boolean {
  const primaryModel = configuration.GAPGPT_MODEL;
  return resolveAiModelPricing(configuration.AI_PROVIDER, primaryModel, configuration).source !== "unpriced";
}
