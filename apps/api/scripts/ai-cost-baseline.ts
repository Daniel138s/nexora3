import { env } from "../src/config/env.js";
import { NEXORA_AI_VERSION } from "../src/config/version.js";
import { prisma } from "../src/infrastructure/prisma.js";
import { getAiProviders } from "../src/modules/ai/providers/index.js";
import { resolveAiModelPricing } from "../src/modules/ai/model-pricing.js";

type UsageGroup = {
  feature: string;
  operation: string;
  routingProfile: string | null;
  provider: string;
  model: string;
  status: string;
  usageSource: string;
  pricingSource: string;
  errorCode: string | null;
  errorStatusCode: number | null;
  attemptNumber: number;
  calls: number;
  activeUsers: number;
  gatewayRequests: number;
  conversationTurns: number;
  pricedCalls: number;
  unpricedCalls: number;
  providerInputTokens: string;
  providerOutputTokens: string;
  estimatedInputTokens: string;
  estimatedOutputTokens: string;
  bestEffortInputTokens: string;
  bestEffortOutputTokens: string;
  reservedOutputBudgetTokens: string;
  costMicrosUsd: string;
  avgDurationMs: number | null;
  p50DurationMs: number | null;
  p95DurationMs: number | null;
  avgQueueWaitMs: number | null;
};

type AgentRunUsageSummary = {
  missions: number;
  completedMissions: number;
  failedMissions: number;
  cancelledMissions: number;
  correlatedCalls: number;
  completedMissionCostMicrosUsd: string;
  totalMissionCostMicrosUsd: string;
  providerMeteredCalls: number;
  mixedUsageCalls: number;
  estimatedCalls: number;
  pricedCalls: number;
  unpricedCalls: number;
};

type UsageTotals = Omit<UsageGroup,
  | "feature" | "operation" | "routingProfile" | "provider" | "model" | "status" | "usageSource" | "pricingSource"
  | "errorCode" | "errorStatusCode" | "attemptNumber"
> & {
  successfulCalls: number;
  failedCalls: number;
  providerMeteredCalls: number;
  mixedUsageCalls: number;
  estimatedCalls: number;
  unknownUsageCalls: number;
  correlatedCalls: number;
  uncorrelatedCalls: number;
};

function readDays(args: string[]): number {
  const index = args.indexOf("--days");
  if (index < 0) return 30;
  const parsed = Number(args[index + 1]);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 365) {
    throw new Error("--days must be an integer between 1 and 365");
  }
  return parsed;
}

function microsToUsd(value: string): string {
  return (Number(value) / 1_000_000).toFixed(6);
}

function readPricingCatalogKeys(): string[] {
  try {
    const parsed: unknown = JSON.parse(env.AI_MODEL_PRICING_JSON);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return [];
    return Object.keys(parsed as Record<string, unknown>).sort();
  } catch {
    return [];
  }
}

async function main(): Promise<void> {
  const days = readDays(process.argv.slice(2));
  const generatedAt = new Date();
  const since = new Date(generatedAt.getTime() - days * 86_400_000);
  const configuredProviders = getAiProviders();
  const primary = configuredProviders[0];
  const pricingCatalogKeys = readPricingCatalogKeys();
  const legacyPrimaryPricingConfigured = env.AI_INPUT_PRICE_PER_MILLION_USD > 0
    || env.AI_OUTPUT_PRICE_PER_MILLION_USD > 0;
  const primaryModel = primary?.model ?? env.GAPGPT_MODEL;
  const primaryPricing = resolveAiModelPricing(primary?.name ?? env.AI_PROVIDER, primaryModel);
  const configuredChatProfilesFullyPriced = (["fast", "balanced", "reasoning"] as const).every((profile) =>
    getAiProviders(profile, "chat").every((provider) =>
      resolveAiModelPricing(provider.name, provider.model ?? "unknown").source !== "unpriced",
    ),
  );
  const configuredAgentProfilesFullyPriced = (["fast", "balanced", "reasoning"] as const).every((profile) =>
    getAiProviders(profile, "agent").every((provider) =>
      resolveAiModelPricing(provider.name, provider.model ?? "unknown").source !== "unpriced",
    ),
  );

  const [totalsRows, groups, agentRunRows] = await Promise.all([
    prisma.$queryRaw<UsageTotals[]>`
      SELECT
        COUNT(*)::int AS "calls",
        COUNT(DISTINCT "userId")::int AS "activeUsers",
        COUNT(DISTINCT "gatewayRequestId")::int AS "gatewayRequests",
        COUNT(DISTINCT "conversationTurnId") FILTER (WHERE "conversationTurnId" IS NOT NULL)::int AS "conversationTurns",
        COUNT(*) FILTER (WHERE "conversationTurnId" IS NOT NULL)::int AS "correlatedCalls",
        COUNT(*) FILTER (WHERE "conversationTurnId" IS NULL)::int AS "uncorrelatedCalls",
        COUNT(*) FILTER (WHERE "status" = 'succeeded')::int AS "successfulCalls",
        COUNT(*) FILTER (WHERE "status" = 'failed')::int AS "failedCalls",
        COUNT(*) FILTER (WHERE "usageSource" = 'provider')::int AS "providerMeteredCalls",
        COUNT(*) FILTER (WHERE "usageSource" = 'mixed')::int AS "mixedUsageCalls",
        COUNT(*) FILTER (WHERE "usageSource" = 'estimated')::int AS "estimatedCalls",
        COUNT(*) FILTER (WHERE "usageSource" = 'unknown')::int AS "unknownUsageCalls",
        COUNT(*) FILTER (WHERE "pricingSource" <> 'unpriced')::int AS "pricedCalls",
        COUNT(*) FILTER (WHERE "pricingSource" = 'unpriced')::int AS "unpricedCalls",
        COALESCE(SUM("providerInputTokens"), 0)::text AS "providerInputTokens",
        COALESCE(SUM("providerOutputTokens"), 0)::text AS "providerOutputTokens",
        COALESCE(SUM("estimatedInputTokens"), 0)::text AS "estimatedInputTokens",
        COALESCE(SUM("estimatedOutputTokens"), 0)::text AS "estimatedOutputTokens",
        COALESCE(SUM(COALESCE("inputTokens", "estimatedInputTokens")), 0)::text AS "bestEffortInputTokens",
        COALESCE(SUM(COALESCE("outputTokens", "estimatedOutputTokens")), 0)::text AS "bestEffortOutputTokens",
        COALESCE(SUM("reservedOutputBudgetTokens"), 0)::text AS "reservedOutputBudgetTokens",
        COALESCE(SUM("costMicrosUsd"), 0)::text AS "costMicrosUsd",
        ROUND(AVG("durationMs"))::int AS "avgDurationMs",
        PERCENTILE_CONT(0.50) WITHIN GROUP (ORDER BY "durationMs")::float8 AS "p50DurationMs",
        PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY "durationMs")::float8 AS "p95DurationMs",
        ROUND(AVG("queueWaitMs"))::int AS "avgQueueWaitMs"
      FROM "AiUsageEvent"
      WHERE "createdAt" >= ${since}
    `,
    prisma.$queryRaw<UsageGroup[]>`
      SELECT
        "feature",
        "operation",
        "routingProfile",
        "provider",
        "model",
        "status",
        "usageSource",
        "pricingSource",
        "errorCode",
        "errorStatusCode",
        "attemptNumber",
        COUNT(*)::int AS "calls",
        COUNT(DISTINCT "userId")::int AS "activeUsers",
        COUNT(DISTINCT "gatewayRequestId")::int AS "gatewayRequests",
        COUNT(DISTINCT "conversationTurnId") FILTER (WHERE "conversationTurnId" IS NOT NULL)::int AS "conversationTurns",
        COUNT(*) FILTER (WHERE "pricingSource" <> 'unpriced')::int AS "pricedCalls",
        COUNT(*) FILTER (WHERE "pricingSource" = 'unpriced')::int AS "unpricedCalls",
        COALESCE(SUM("providerInputTokens"), 0)::text AS "providerInputTokens",
        COALESCE(SUM("providerOutputTokens"), 0)::text AS "providerOutputTokens",
        COALESCE(SUM("estimatedInputTokens"), 0)::text AS "estimatedInputTokens",
        COALESCE(SUM("estimatedOutputTokens"), 0)::text AS "estimatedOutputTokens",
        COALESCE(SUM(COALESCE("inputTokens", "estimatedInputTokens")), 0)::text AS "bestEffortInputTokens",
        COALESCE(SUM(COALESCE("outputTokens", "estimatedOutputTokens")), 0)::text AS "bestEffortOutputTokens",
        COALESCE(SUM("reservedOutputBudgetTokens"), 0)::text AS "reservedOutputBudgetTokens",
        COALESCE(SUM("costMicrosUsd"), 0)::text AS "costMicrosUsd",
        ROUND(AVG("durationMs"))::int AS "avgDurationMs",
        PERCENTILE_CONT(0.50) WITHIN GROUP (ORDER BY "durationMs")::float8 AS "p50DurationMs",
        PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY "durationMs")::float8 AS "p95DurationMs",
        ROUND(AVG("queueWaitMs"))::int AS "avgQueueWaitMs"
      FROM "AiUsageEvent"
      WHERE "createdAt" >= ${since}
      GROUP BY "feature", "operation", "routingProfile", "provider", "model", "status", "usageSource", "pricingSource", "errorCode", "errorStatusCode", "attemptNumber"
      ORDER BY COUNT(*) DESC, "feature", "routingProfile", "provider", "model", "attemptNumber"
    `,
    prisma.$queryRaw<AgentRunUsageSummary[]>`
      SELECT
        COUNT(DISTINCT usage_event."agentRunId")::int AS "missions",
        COUNT(DISTINCT usage_event."agentRunId") FILTER (WHERE run."status" = 'completed')::int AS "completedMissions",
        COUNT(DISTINCT usage_event."agentRunId") FILTER (WHERE run."status" = 'failed')::int AS "failedMissions",
        COUNT(DISTINCT usage_event."agentRunId") FILTER (WHERE run."status" = 'cancelled')::int AS "cancelledMissions",
        COUNT(*)::int AS "correlatedCalls",
        COALESCE(SUM(usage_event."costMicrosUsd") FILTER (WHERE run."status" = 'completed'), 0)::text AS "completedMissionCostMicrosUsd",
        COALESCE(SUM(usage_event."costMicrosUsd"), 0)::text AS "totalMissionCostMicrosUsd",
        COUNT(*) FILTER (WHERE usage_event."usageSource" = 'provider')::int AS "providerMeteredCalls",
        COUNT(*) FILTER (WHERE usage_event."usageSource" = 'mixed')::int AS "mixedUsageCalls",
        COUNT(*) FILTER (WHERE usage_event."usageSource" IN ('estimated', 'unknown'))::int AS "estimatedCalls",
        COUNT(*) FILTER (WHERE usage_event."pricingSource" <> 'unpriced')::int AS "pricedCalls",
        COUNT(*) FILTER (WHERE usage_event."pricingSource" = 'unpriced')::int AS "unpricedCalls"
      FROM "AiUsageEvent" usage_event
      LEFT JOIN "AgentRun" run ON run."id" = usage_event."agentRunId"
      WHERE usage_event."createdAt" >= ${since}
        AND usage_event."agentRunId" IS NOT NULL
    `,
  ]);

  const agentRunSummary = agentRunRows[0] ?? {
    missions: 0,
    completedMissions: 0,
    failedMissions: 0,
    cancelledMissions: 0,
    correlatedCalls: 0,
    completedMissionCostMicrosUsd: "0",
    totalMissionCostMicrosUsd: "0",
    providerMeteredCalls: 0,
    mixedUsageCalls: 0,
    estimatedCalls: 0,
    pricedCalls: 0,
    unpricedCalls: 0,
  };

  const completedMissionCostUsd = Number(agentRunSummary.completedMissionCostMicrosUsd) / 1_000_000;
  const agentRunCost = {
    ...agentRunSummary,
    completedMissionCostUsd: microsToUsd(agentRunSummary.completedMissionCostMicrosUsd),
    totalMissionCostUsd: microsToUsd(agentRunSummary.totalMissionCostMicrosUsd),
    averageCostPerCompletedMissionUsd: agentRunSummary.completedMissions > 0
      ? (completedMissionCostUsd / agentRunSummary.completedMissions).toFixed(6)
      : null,
    providerUsageCoveragePct: agentRunSummary.correlatedCalls > 0
      ? Number(((agentRunSummary.providerMeteredCalls + agentRunSummary.mixedUsageCalls) / agentRunSummary.correlatedCalls * 100).toFixed(2))
      : null,
    pricedCallsPct: agentRunSummary.correlatedCalls > 0
      ? Number((agentRunSummary.pricedCalls / agentRunSummary.correlatedCalls * 100).toFixed(2))
      : null,
  };

  const totals = totalsRows[0] ?? {
    calls: 0,
    activeUsers: 0,
    gatewayRequests: 0,
    conversationTurns: 0,
    correlatedCalls: 0,
    uncorrelatedCalls: 0,
    successfulCalls: 0,
    failedCalls: 0,
    providerMeteredCalls: 0,
    mixedUsageCalls: 0,
    estimatedCalls: 0,
    unknownUsageCalls: 0,
    pricedCalls: 0,
    unpricedCalls: 0,
    providerInputTokens: "0",
    providerOutputTokens: "0",
    estimatedInputTokens: "0",
    estimatedOutputTokens: "0",
    bestEffortInputTokens: "0",
    bestEffortOutputTokens: "0",
    reservedOutputBudgetTokens: "0",
    costMicrosUsd: "0",
    avgDurationMs: null,
    p50DurationMs: null,
    p95DurationMs: null,
    avgQueueWaitMs: null,
  };

  const report = {
    benchmark: "nexora-ai-cost-baseline",
    applicationVersion: NEXORA_AI_VERSION,
    generatedAt: generatedAt.toISOString(),
    window: { days, since: since.toISOString(), until: generatedAt.toISOString() },
    runtimeConfiguration: {
      primaryProvider: primary?.name ?? env.AI_PROVIDER,
      primaryModel,
      modelProfiles: {
        fast: getAiProviders("fast", "chat")[0]?.model ?? primaryModel,
        balanced: getAiProviders("balanced", "chat")[0]?.model ?? primaryModel,
        reasoning: getAiProviders("reasoning", "chat")[0]?.model ?? primaryModel,
      },
      agentModelProfiles: {
        fast: getAiProviders("fast", "agent")[0]?.model ?? primaryModel,
        balanced: getAiProviders("balanced", "agent")[0]?.model ?? primaryModel,
        reasoning: getAiProviders("reasoning", "agent")[0]?.model ?? primaryModel,
      },
      modelProfileOverridesConfigured: Boolean(env.AI_CHAT_FAST_MODEL || env.AI_CHAT_BALANCED_MODEL || env.AI_CHAT_REASONING_MODEL),
      agentModelProfileOverridesConfigured: Boolean(env.AI_AGENT_FAST_MODEL || env.AI_AGENT_BALANCED_MODEL || env.AI_AGENT_REASONING_MODEL),
      agentModelProfileOverridesVerified: env.AI_AGENT_MODEL_PROFILES_VERIFIED,
      chatPrefetchEnabled: env.AI_CHAT_PREFETCH,
      reasoningEffort: env.AI_REASONING_EFFORT ?? "provider-default",
      maxInputChars: env.AI_MAX_INPUT_CHARS,
      chatMaxOutputTokens: env.AI_CHAT_MAX_OUTPUT_TOKENS,
      structuredMaxOutputTokens: env.AI_STRUCTURED_MAX_OUTPUT_TOKENS,
      pricing: {
        configured: pricingCatalogKeys.length > 0 || legacyPrimaryPricingConfigured,
        primaryModelPriced: primaryPricing.source !== "unpriced",
        primaryModelPricingSource: primaryPricing.source,
        configuredChatProfilesFullyPriced,
        configuredAgentProfilesFullyPriced,
        legacyPrimaryConfigured: legacyPrimaryPricingConfigured,
        modelCatalogEntries: pricingCatalogKeys,
        legacyPrimaryInputUsdPerMillionTokens: env.AI_INPUT_PRICE_PER_MILLION_USD,
        legacyPrimaryOutputUsdPerMillionTokens: env.AI_OUTPUT_PRICE_PER_MILLION_USD,
      },
    },
    totals: {
      ...totals,
      costUsd: microsToUsd(totals.costMicrosUsd),
      exactUsageCoveragePct: totals.calls > 0
        ? Number((totals.providerMeteredCalls / totals.calls * 100).toFixed(2))
        : null,
      providerUsageCoveragePct: totals.calls > 0
        ? Number(((totals.providerMeteredCalls + totals.mixedUsageCalls) / totals.calls * 100).toFixed(2))
        : null,
      conversationCorrelationCoveragePct: totals.calls > 0
        ? Number((totals.correlatedCalls / totals.calls * 100).toFixed(2))
        : null,
      pricedCallsPct: totals.calls > 0
        ? Number((totals.pricedCalls / totals.calls * 100).toFixed(2))
        : null,
    },
    agentRuns: agentRunCost,
    groups: groups.map((group) => ({
      ...group,
      costUsd: microsToUsd(group.costMicrosUsd),
    })),
    interpretationWarnings: [
      "This report reads existing AiUsageEvent rows only; it does not call an AI provider or change user data.",
      "One event now represents one actual GapGPT invocation. gatewayRequestId groups attempts belonging to one Gateway invocation.",
      "conversationTurnId groups structured understanding, conversational answers and tool-repair model calls caused by the same chat turn; older rows remain uncorrelated.",
      "providerInputTokens/providerOutputTokens contain provider-reported counters. estimatedInputTokens/estimatedOutputTokens contain estimates only for missing counters.",
      "Best-effort token totals combine provider counters with estimates. The character-based fallback is not a tokenizer and may be inaccurate for Persian text, JSON and tool schemas.",
      "Failed provider attempts are individually recorded. If a provider consumed tokens but returned no usage metadata, its input cost is an estimate and actual billing may be higher.",
      "Adaptive chat profiles are selected per request. Optional AI_CHAT_FAST_MODEL, AI_CHAT_BALANCED_MODEL and AI_CHAT_REASONING_MODEL override the configured GapGPT model for that profile.",
      "Agent Center uses independent AI_AGENT_FAST_MODEL, AI_AGENT_BALANCED_MODEL and AI_AGENT_REASONING_MODEL overrides; unset values fall back to GAPGPT_MODEL.",
      "Agent Center model overrides are ignored until AI_AGENT_MODEL_PROFILES_VERIFIED=true; keep it false until live tool-calling and quality benchmarks pass.",
      "Chat and Agent Center routing profiles are recorded per model invocation in AiUsageEvent.routingProfile, so profile cost can be compared even when several profiles temporarily share one model ID.",
      "Agent Center fast is restricted to short, confident, read-only missions; mutations stay balanced and planning/multi-domain work use reasoning.",
      "Model catalog pricing uses exact gapgpt:model keys, then gapgpt:*; legacy AI_INPUT/OUTPUT_PRICE values apply only to the configured GapGPT model.",
      "Unpriced calls have zero recorded cost, which does not mean they were free. Configure actual provider/model rates before using dollar totals for commercial decisions.",
      "Agent Center mission costs include only model calls correlated to AgentRun ids after the agent-run usage-correlation migration; historical missions remain uncorrelated.",
      "Average cost per completed Agent Center mission is computed from all correlated model calls for missions whose current status is completed. Missions still running, waiting for approval/input, or crossing the report window may have partial costs outside this completed-only average.",
      "reservedOutputBudgetTokens is the configured output reservation, not actual output consumption.",
      ...(totals.calls > 0 && totals.correlatedCalls === 0
        ? ["No conversation-turn-correlated events were found in this reporting window. If v18.29.1 was just deployed, send at least one new message through the AI Chat and rerun the report; historical events are intentionally not backfilled."]
        : []),
    ],
  };

  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}

main()
  .catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
