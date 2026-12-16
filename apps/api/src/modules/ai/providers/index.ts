import { env } from "../../../config/env.js";
import type { AiProvider } from "../provider.js";
import type { AiChatModelProfile } from "../chat-model-routing.js";
import { GapGptProvider } from "./gapgpt.provider.js";
import { MockProvider } from "./mock.provider.js";

export type AiProviderName = "gapgpt" | "mock";

let testProviderOverride: AiProvider | undefined;
export type AiProviderPurpose = "chat" | "agent";
const profileProviders = new Map<string, AiProvider>();

type ProfileModelConfiguration = Pick<typeof env,
  | "AI_AGENT_FAST_MODEL" | "AI_AGENT_BALANCED_MODEL" | "AI_AGENT_REASONING_MODEL" | "AI_AGENT_MODEL_PROFILES_VERIFIED"
  | "AI_CHAT_FAST_MODEL" | "AI_CHAT_BALANCED_MODEL" | "AI_CHAT_REASONING_MODEL"
>;

export function resolveAiProfileModel(
  profile: AiChatModelProfile,
  purpose: AiProviderPurpose,
  configuration: ProfileModelConfiguration = env,
): string | undefined {
  if (purpose === "agent") {
    if (!configuration.AI_AGENT_MODEL_PROFILES_VERIFIED) return undefined;
    if (profile === "fast") return configuration.AI_AGENT_FAST_MODEL;
    if (profile === "reasoning") return configuration.AI_AGENT_REASONING_MODEL;
    return configuration.AI_AGENT_BALANCED_MODEL;
  }
  if (profile === "fast") return configuration.AI_CHAT_FAST_MODEL;
  if (profile === "reasoning") return configuration.AI_CHAT_REASONING_MODEL;
  return configuration.AI_CHAT_BALANCED_MODEL;
}

function createProvider(profile: AiChatModelProfile, purpose: AiProviderPurpose): AiProvider {
  if (env.AI_PROVIDER === "mock" && env.NODE_ENV === "test") return new MockProvider();
  if (env.AI_PROVIDER !== "gapgpt") {
    throw new Error(`Unsupported AI provider: ${env.AI_PROVIDER}`);
  }

  return new GapGptProvider({
    apiKey: env.GAPGPT_API_KEY ?? "",
    baseUrl: env.GAPGPT_BASE_URL,
    model: resolveAiProfileModel(profile, purpose) ?? env.GAPGPT_MODEL,
    timeoutMs: env.AI_TIMEOUT_MS,
    reasoningEffort: env.AI_REASONING_EFFORT,
  });
}

/** Returns the configured provider for a chat or Agent Center model profile. */
export function getAiProviders(profile: AiChatModelProfile = "balanced", purpose: AiProviderPurpose = "chat"): AiProvider[] {
  if (testProviderOverride) return [testProviderOverride];
  const cacheKey = `${purpose}:${profile}`;
  const cached = profileProviders.get(cacheKey);
  if (cached) return [cached];
  const provider = createProvider(profile, purpose);
  profileProviders.set(cacheKey, provider);
  return [provider];
}

/** Backward-compatible single-provider accessor. */
export function getAiProvider(profile: AiChatModelProfile = "balanced", purpose: AiProviderPurpose = "chat"): AiProvider {
  return getAiProviders(profile, purpose)[0]!;
}

/** Test hook: replace the configured provider (pass undefined to reset). */
export function setAiProviderForTests(provider: AiProvider | undefined): void {
  testProviderOverride = provider;
  profileProviders.clear();
}
