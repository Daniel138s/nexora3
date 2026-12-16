import { env } from "../src/config/env.js";
import { resolveAiModelPricing } from "../src/modules/ai/model-pricing.js";
import { getAiProviders } from "../src/modules/ai/providers/index.js";
import type { AiChatModelProfile } from "../src/modules/ai/chat-model-routing.js";

const profiles: AiChatModelProfile[] = ["fast", "balanced", "reasoning"];
function rowsForPurpose(purpose: "chat" | "agent") {
  return profiles.map((profile) => ({
    profile,
    providers: getAiProviders(profile, purpose).map((provider) => {
    const model = provider.model ?? "unknown";
    const pricing = resolveAiModelPricing(provider.name, model);
    return {
      provider: provider.name,
      model,
      pricingSource: pricing.source,
      inputUsdPerMillionTokens: pricing.source === "unpriced" ? null : pricing.inputUsdPerMillionTokens,
      outputUsdPerMillionTokens: pricing.source === "unpriced" ? null : pricing.outputUsdPerMillionTokens,
    };
    }),
  }));
}

const chatProfiles = rowsForPurpose("chat");
const agentProfiles = rowsForPurpose("agent");
const allProfileRows = [...chatProfiles, ...agentProfiles];
const primaryModels = chatProfiles.map((row) => row.providers[0]?.model ?? "unknown");
const unpricedByKey = new Map<string, { provider: string; model: string }>();
for (const provider of allProfileRows.flatMap((row) => row.providers)) {
  if (provider.pricingSource === "unpriced") {
    unpricedByKey.set(`${provider.provider}:${provider.model}`, { provider: provider.provider, model: provider.model });
  }
}
const unpricedPairs = [...unpricedByKey.values()];

const report = {
  check: "nexora-ai-model-pricing",
  mode: "offline_configuration_only",
  generatedAt: new Date().toISOString(),
  primaryProvider: env.AI_PROVIDER,
  chatProfilesSharePrimaryModel: new Set(primaryModels).size === 1,
  agentProfilesSharePrimaryModel: new Set(agentProfiles.map((row) => row.providers[0]?.model ?? "unknown")).size === 1,
  agentModelOverridesVerified: env.AI_AGENT_MODEL_PROFILES_VERIFIED,
  chatProfiles,
  agentProfiles,
  unpricedPairs,
  pricingComplete: unpricedPairs.length === 0,
  providerCalls: 0,
  databaseWrites: 0,
  notes: [
    "This command does not call any AI provider and does not access or modify the database.",
    "Configure exact USD-per-million-token rates from the provider's current billing information.",
    "Agent Center has independent AI_AGENT_FAST_MODEL, AI_AGENT_BALANCED_MODEL and AI_AGENT_REASONING_MODEL overrides; unset values fall back to GAPGPT_MODEL.",
    "Agent Center overrides remain inactive unless AI_AGENT_MODEL_PROFILES_VERIFIED=true after live tool-calling and quality benchmarks.",
    "A fast Agent Center model must support reliable function/tool calling and pass the live Agent Center benchmark before activation.",
    "Do not enter zero unless the provider actually bills zero; unconfigured rates remain null in usage reports.",
  ],
};

process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
if (process.argv.includes("--strict") && !report.pricingComplete) process.exitCode = 1;
