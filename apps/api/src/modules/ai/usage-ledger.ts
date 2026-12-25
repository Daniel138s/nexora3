import { AppError } from "../../common/errors/app-error.js";
import { env } from "../../config/env.js";
import { logger } from "../../infrastructure/logger.js";
import { prisma } from "../../infrastructure/prisma.js";
import { getEntitledPlan } from "../billing/entitlements.js";
import { getAiProviders } from "./providers/index.js";
import { calculateCostMicrosUsd, resolveAiModelPricing } from "./model-pricing.js";
import {
  costBudgetPercentUsed,
  effectiveDailyCostBudgetMicros,
  isCostBudgetWarning,
  shouldWarnCostBudgetCrossing,
} from "./cost-budget.js";

export type AiUsageCorrelation = {
  gatewayRequestId?: string;
  conversationTurnId?: string;
  agentRunId?: string;
  routingProfile?: "fast" | "balanced" | "reasoning";
  attemptNumber?: number;
};

export type AiUsageReservation = {
  userId: string;
  requestId: string;
  day: Date;
  gatewayRequestId?: string;
  conversationTurnId?: string;
  agentRunId?: string;
  routingProfile?: "fast" | "balanced" | "reasoning";
  attemptNumber?: number;
  /** Effective daily cost cap resolved at reservation time; null = no cost cap configured. */
  dailyCostBudgetMicrosUsd?: number | null;
};

export type AiUsagePricing = {
  pricingSource: "model_catalog" | "legacy_primary" | "unpriced";
  inputPricePerMillionUsd: number | null;
  outputPricePerMillionUsd: number | null;
};

export type AiUsageResult = AiUsagePricing & {
  feature: string;
  operation: "conversation" | "structured";
  provider: string;
  model: string;
  inputChars: number;
  outputChars: number;
  /** Best-effort totals used for aggregate usage; exact values are also retained below. */
  inputTokens: number;
  outputTokens: number;
  providerInputTokens: number | null;
  providerOutputTokens: number | null;
  estimatedInputTokens: number;
  estimatedOutputTokens: number;
  reservedOutputBudgetTokens: number;
  usageSource: "provider" | "estimated" | "mixed";
  durationMs: number;
  queueWaitMs: number;
};

export type AiUsageFailure = AiUsagePricing & {
  feature: string;
  operation: "conversation" | "structured";
  provider: string;
  model: string;
  inputChars: number;
  outputChars: 0;
  estimatedInputTokens: number;
  estimatedOutputTokens: 0;
  reservedOutputBudgetTokens: number;
  durationMs: number;
  queueWaitMs: number;
  errorCode: string;
  errorStatusCode: number | null;
};

function utcDay(date = new Date()): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

function toSafeUsd(micros: bigint): string {
  return (Number(micros) / 1_000_000).toFixed(6);
}


/**
 * PostgreSQL-backed usage ledger. It is deliberately the source of truth for
 * per-user quota/accounting across API and worker processes. Redis is not used
 * for durable billing counters: database commits must remain authoritative.
 */
function costBudgetExceededError(): AppError {
  return new AppError(
    "You have reached today's AI cost budget. AI requests resume tomorrow (UTC).",
    429,
    { code: "AI_DAILY_COST_BUDGET_EXCEEDED" },
  );
}

export class AiUsageLedger {
  async reserve(userId: string, requestId: string, correlation: AiUsageCorrelation = {}): Promise<AiUsageReservation> {
    const day = utcDay();
    const metadata = {
      gatewayRequestId: correlation.gatewayRequestId ?? requestId,
      ...(correlation.conversationTurnId ? { conversationTurnId: correlation.conversationTurnId } : {}),
      ...(correlation.agentRunId ? { agentRunId: correlation.agentRunId } : {}),
      ...(correlation.routingProfile ? { routingProfile: correlation.routingProfile } : {}),
      attemptNumber: correlation.attemptNumber ?? 1,
    };
    if (!env.ENFORCE_PLAN_LIMITS) {
      // Limits are switched off: still count the request for reporting, but never block it
      // (and skip the plan lookup, which saves a database round trip on every model call).
      await prisma.$executeRaw`
        INSERT INTO "AiUsageDaily" ("userId", "day", "requestCount", "successCount", "failedCount", "inputTokens", "outputTokens", "costMicrosUsd", "createdAt", "updatedAt")
        VALUES (${userId}::uuid, ${day}::date, 1, 0, 0, 0, 0, 0, NOW(), NOW())
        ON CONFLICT ("userId", "day") DO UPDATE
        SET "requestCount" = "AiUsageDaily"."requestCount" + 1, "updatedAt" = NOW()
      `;
      return { userId, requestId, day, ...metadata };
    }
    const plan = await getEntitledPlan(userId);
    // The platform setting is a hard safety ceiling; the user's plan may be lower.
    const dailyLimit = Math.min(env.AI_USER_DAILY_REQUEST_LIMIT, plan.dailyAiRequests);
    // Same pattern for cost: the smallest positive platform/plan cap wins; null = no cost cap.
    const costBudgetMicros = effectiveDailyCostBudgetMicros(plan.dailyAiCostMicrosUsd);

    // Cost is recorded after each request finishes, so the cap is checked against
    // already-recorded spend; a single in-flight request may overshoot slightly.
    if (costBudgetMicros !== null) {
      const current = await prisma.aiUsageDaily.findUnique({
        where: { userId_day: { userId, day } },
        select: { costMicrosUsd: true },
      });
      if (current && current.costMicrosUsd >= BigInt(costBudgetMicros)) {
        throw costBudgetExceededError();
      }
    }

    // One atomic UPSERT enforces the plan-aware daily caps across all replicas/processes.
    // Each provider round is a billable model invocation and consumes one unit.
    const reserved = costBudgetMicros === null
      ? await prisma.$queryRaw<Array<{ userId: string }>>`
        INSERT INTO "AiUsageDaily" ("userId", "day", "requestCount", "successCount", "failedCount", "inputTokens", "outputTokens", "costMicrosUsd", "createdAt", "updatedAt")
        SELECT ${userId}::uuid, ${day}::date, 1, 0, 0, 0, 0, 0, NOW(), NOW()
        WHERE 1 <= ${dailyLimit}
        ON CONFLICT ("userId", "day") DO UPDATE
        SET "requestCount" = "AiUsageDaily"."requestCount" + 1,
            "updatedAt" = NOW()
        WHERE "AiUsageDaily"."requestCount" < ${dailyLimit}
        RETURNING "userId"
      `
      : await prisma.$queryRaw<Array<{ userId: string }>>`
        INSERT INTO "AiUsageDaily" ("userId", "day", "requestCount", "successCount", "failedCount", "inputTokens", "outputTokens", "costMicrosUsd", "createdAt", "updatedAt")
        SELECT ${userId}::uuid, ${day}::date, 1, 0, 0, 0, 0, 0, NOW(), NOW()
        WHERE 1 <= ${dailyLimit}
        ON CONFLICT ("userId", "day") DO UPDATE
        SET "requestCount" = "AiUsageDaily"."requestCount" + 1,
            "updatedAt" = NOW()
        WHERE "AiUsageDaily"."requestCount" < ${dailyLimit}
          AND "AiUsageDaily"."costMicrosUsd" < ${BigInt(costBudgetMicros)}
        RETURNING "userId"
      `;

    if (reserved.length === 0) {
      // Distinguish which cap denied the reservation so the caller sees the right code.
      const current = await prisma.aiUsageDaily.findUnique({
        where: { userId_day: { userId, day } },
        select: { costMicrosUsd: true },
      });
      if (costBudgetMicros !== null && current && current.costMicrosUsd >= BigInt(costBudgetMicros)) {
        throw costBudgetExceededError();
      }
      throw new AppError(
        "You have reached today's AI usage allowance. Please try again tomorrow.",
        429,
        { code: "AI_DAILY_QUOTA_EXCEEDED" },
      );
    }

    return { userId, requestId, day, dailyCostBudgetMicrosUsd: costBudgetMicros, ...metadata };
  }

  async recordSuccess(reservation: AiUsageReservation, result: AiUsageResult): Promise<void> {
    const pricing = {
      source: result.pricingSource,
      inputUsdPerMillionTokens: result.inputPricePerMillionUsd ?? 0,
      outputUsdPerMillionTokens: result.outputPricePerMillionUsd ?? 0,
    } as const;
    const cost = calculateCostMicrosUsd(result.inputTokens, result.outputTokens, pricing);
    await prisma.$transaction(async (tx) => {
      // Read the previous cost inside the same transaction so the near-limit
      // warning fires only on the request that crosses the threshold.
      const previous = await tx.aiUsageDaily.findUnique({
        where: { userId_day: { userId: reservation.userId, day: reservation.day } },
        select: { costMicrosUsd: true },
      });
      await tx.aiUsageDaily.update({
        where: { userId_day: { userId: reservation.userId, day: reservation.day } },
        data: {
          successCount: { increment: 1 },
          inputTokens: { increment: BigInt(result.inputTokens) },
          outputTokens: { increment: BigInt(result.outputTokens) },
          costMicrosUsd: { increment: cost },
        },
      });
      const budgetMicros = reservation.dailyCostBudgetMicrosUsd ?? null;
      const beforeCost = previous?.costMicrosUsd ?? 0n;
      if (shouldWarnCostBudgetCrossing(beforeCost, beforeCost + cost, budgetMicros, env.AI_COST_BUDGET_WARNING_PERCENT)) {
        logger.warn(
          {
            event: "ai.cost_budget.warning",
            userId: reservation.userId,
            day: reservation.day.toISOString().slice(0, 10),
            costMicrosUsd: (beforeCost + cost).toString(),
            budgetMicrosUsd: budgetMicros,
            warningPercent: env.AI_COST_BUDGET_WARNING_PERCENT,
          },
          "AI daily cost budget warning threshold reached",
        );
      }
      await tx.aiUsageEvent.create({
        data: {
          requestId: reservation.requestId,
          gatewayRequestId: reservation.gatewayRequestId ?? reservation.requestId,
          ...(reservation.conversationTurnId ? { conversationTurnId: reservation.conversationTurnId } : {}),
          ...(reservation.agentRunId ? { agentRunId: reservation.agentRunId } : {}),
          ...(reservation.routingProfile ? { routingProfile: reservation.routingProfile } : {}),
          attemptNumber: reservation.attemptNumber ?? 1,
          userId: reservation.userId,
          day: reservation.day,
          feature: result.feature,
          operation: result.operation,
          provider: result.provider,
          model: result.model,
          status: "succeeded",
          usageSource: result.usageSource,
          inputTokens: result.inputTokens,
          outputTokens: result.outputTokens,
          providerInputTokens: result.providerInputTokens,
          providerOutputTokens: result.providerOutputTokens,
          estimatedInputTokens: result.estimatedInputTokens,
          estimatedOutputTokens: result.estimatedOutputTokens,
          reservedOutputBudgetTokens: result.reservedOutputBudgetTokens,
          inputChars: result.inputChars,
          outputChars: result.outputChars,
          durationMs: result.durationMs,
          queueWaitMs: result.queueWaitMs,
          costMicrosUsd: cost,
          pricingSource: result.pricingSource,
          inputPricePerMillionUsd: result.inputPricePerMillionUsd,
          outputPricePerMillionUsd: result.outputPricePerMillionUsd,
        },
      });
    });
  }

  async recordFailure(reservation: AiUsageReservation, result: AiUsageFailure): Promise<void> {
    const pricing = {
      source: result.pricingSource,
      inputUsdPerMillionTokens: result.inputPricePerMillionUsd ?? 0,
      outputUsdPerMillionTokens: result.outputPricePerMillionUsd ?? 0,
    } as const;
    // Provider failures often do not return usage. The input estimate is kept
    // explicitly marked as estimated; it is not presented as provider-exact.
    const cost = calculateCostMicrosUsd(result.estimatedInputTokens, 0, pricing);
    await prisma.$transaction(async (tx) => {
      await tx.aiUsageDaily.update({
        where: { userId_day: { userId: reservation.userId, day: reservation.day } },
        data: {
          failedCount: { increment: 1 },
          inputTokens: { increment: BigInt(result.estimatedInputTokens) },
          costMicrosUsd: { increment: cost },
        },
      });
      await tx.aiUsageEvent.create({
        data: {
          requestId: reservation.requestId,
          gatewayRequestId: reservation.gatewayRequestId ?? reservation.requestId,
          ...(reservation.conversationTurnId ? { conversationTurnId: reservation.conversationTurnId } : {}),
          ...(reservation.agentRunId ? { agentRunId: reservation.agentRunId } : {}),
          ...(reservation.routingProfile ? { routingProfile: reservation.routingProfile } : {}),
          attemptNumber: reservation.attemptNumber ?? 1,
          userId: reservation.userId,
          day: reservation.day,
          feature: result.feature,
          operation: result.operation,
          provider: result.provider,
          model: result.model,
          status: "failed",
          usageSource: "unknown",
          inputTokens: null,
          outputTokens: null,
          providerInputTokens: null,
          providerOutputTokens: null,
          estimatedInputTokens: result.estimatedInputTokens,
          estimatedOutputTokens: 0,
          reservedOutputBudgetTokens: result.reservedOutputBudgetTokens,
          inputChars: result.inputChars,
          outputChars: 0,
          durationMs: result.durationMs,
          queueWaitMs: result.queueWaitMs,
          costMicrosUsd: cost,
          pricingSource: result.pricingSource,
          inputPricePerMillionUsd: result.inputPricePerMillionUsd,
          outputPricePerMillionUsd: result.outputPricePerMillionUsd,
          errorCode: result.errorCode,
          errorStatusCode: result.errorStatusCode,
        },
      });
    });
  }

  async pruneOldEvents(): Promise<number> {
    const cutoff = new Date(Date.now() - env.AI_USAGE_EVENT_RETENTION_DAYS * 86_400_000);
    const batchSize = 5_000;
    const maxBatchesPerRun = 10;
    let deletedTotal = 0;

    // Avoid one unbounded DELETE on a large installation. The createdAt index
    // keeps each bounded batch predictable; later scheduler runs catch up.
    for (let batch = 0; batch < maxBatchesPerRun; batch += 1) {
      const deleted = await prisma.$queryRaw<Array<{ id: string }>>`
        DELETE FROM "AiUsageEvent"
        WHERE "id" IN (
          SELECT "id"
          FROM "AiUsageEvent"
          WHERE "createdAt" < ${cutoff}
          ORDER BY "createdAt" ASC
          LIMIT ${batchSize}
        )
        RETURNING "id"
      `;
      deletedTotal += deleted.length;
      if (deleted.length < batchSize) break;
    }

    return deletedTotal;
  }

  async getSummary(userId: string) {
    const today = utcDay();
    const since = new Date(today);
    since.setUTCDate(since.getUTCDate() - 29);

    const [current, recent] = await Promise.all([
      prisma.aiUsageDaily.findUnique({ where: { userId_day: { userId, day: today } } }),
      prisma.aiUsageDaily.findMany({
        where: { userId, day: { gte: since } },
        orderBy: { day: "desc" },
        take: 30,
      }),
    ]);

    const inputTokens = current?.inputTokens ?? 0n;
    const outputTokens = current?.outputTokens ?? 0n;
    const costMicrosUsd = current?.costMicrosUsd ?? 0n;
    const plan = await getEntitledPlan(userId);
    const effectiveDailyLimit = Math.min(env.AI_USER_DAILY_REQUEST_LIMIT, plan.dailyAiRequests);
    const costBudgetMicros = effectiveDailyCostBudgetMicros(plan.dailyAiCostMicrosUsd);

    return {
      period: { day: today.toISOString().slice(0, 10), timezone: "UTC" },
      limits: {
        dailyModelRequests: effectiveDailyLimit,
        planCode: plan.code,
        dailyCostBudgetMicrosUsd: costBudgetMicros === null ? null : String(costBudgetMicros),
        costBudgetWarningPercent: env.AI_COST_BUDGET_WARNING_PERCENT,
        costBudgetEnforced: env.ENFORCE_PLAN_LIMITS && costBudgetMicros !== null,
      },
      today: {
        requests: current?.requestCount ?? 0,
        successfulRequests: current?.successCount ?? 0,
        failedRequests: current?.failedCount ?? 0,
        remainingRequests: Math.max(0, effectiveDailyLimit - (current?.requestCount ?? 0)),
        inputTokens: inputTokens.toString(),
        outputTokens: outputTokens.toString(),
        totalTokens: (inputTokens + outputTokens).toString(),
        costUsd: toSafeUsd(costMicrosUsd),
        costBudgetPercentUsed: costBudgetMicros === null ? null : costBudgetPercentUsed(costMicrosUsd, costBudgetMicros),
        costBudgetWarning: costBudgetMicros === null
          ? null
          : isCostBudgetWarning(costMicrosUsd, costBudgetMicros, env.AI_COST_BUDGET_WARNING_PERCENT),
        // Call the daily cost total fully configured only when every active chat and Agent Center profile has a rate.
        costConfigured: (["fast", "balanced", "reasoning"] as const).every((profile) =>
          (["chat", "agent"] as const).every((purpose) =>
            getAiProviders(profile, purpose).every((provider) =>
              resolveAiModelPricing(provider.name, provider.model ?? "unknown").source !== "unpriced",
            ),
          ),
        ),
      },
      recent: recent.map((day) => ({
        day: day.day.toISOString().slice(0, 10),
        requests: day.requestCount,
        successfulRequests: day.successCount,
        failedRequests: day.failedCount,
        inputTokens: day.inputTokens.toString(),
        outputTokens: day.outputTokens.toString(),
        totalTokens: (day.inputTokens + day.outputTokens).toString(),
        costUsd: toSafeUsd(day.costMicrosUsd),
      })),
    };
  }
}

export const aiUsageLedger = new AiUsageLedger();

/** Metering must never turn an already successful AI response into a user-visible failure. */
export async function recordUsageSafely(action: () => Promise<void>, requestId: string): Promise<void> {
  try {
    await action();
  } catch (error) {
    logger.error({ event: "ai.usage_ledger.write_failed", requestId, errorType: error instanceof Error ? error.name : typeof error }, "AI usage ledger write failed");
  }
}
