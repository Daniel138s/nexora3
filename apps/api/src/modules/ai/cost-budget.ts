import { env } from "../../config/env.js";

export const MICROS_PER_USD = 1_000_000;

/** Converts a USD amount to whole micro-USD, rounding to the nearest micro. */
export function usdToMicros(usd: number): number {
  if (!Number.isFinite(usd) || usd <= 0) return 0;
  return Math.max(1, Math.round(usd * MICROS_PER_USD));
}

/**
 * Effective daily AI cost cap in micro-USD: the smallest positive value among
 * the platform ceiling (`AI_USER_DAILY_COST_BUDGET_USD`) and the entitled
 * plan's cap. Returns null when neither is configured (no cost cap).
 * Enforcement still requires `ENFORCE_PLAN_LIMITS=true`; callers must not treat
 * a resolved cap as active while plan limits are switched off.
 */
export function resolveDailyCostBudgetMicros(
  platformBudgetUsd: number,
  planDailyAiCostMicrosUsd: number,
): number | null {
  const candidates: number[] = [];
  if (platformBudgetUsd > 0) candidates.push(usdToMicros(platformBudgetUsd));
  if (Number.isInteger(planDailyAiCostMicrosUsd) && planDailyAiCostMicrosUsd > 0) {
    candidates.push(planDailyAiCostMicrosUsd);
  }
  if (candidates.length === 0) return null;
  return Math.min(...candidates);
}

/** Percent of the cap already spent, with one decimal place (e.g. 80.5). */
export function costBudgetPercentUsed(costMicrosUsd: bigint | number, capMicrosUsd: number): number | null {
  if (!Number.isFinite(capMicrosUsd) || capMicrosUsd <= 0) return null;
  const cost = typeof costMicrosUsd === "bigint" ? costMicrosUsd : BigInt(Math.max(0, Math.round(costMicrosUsd)));
  if (cost <= 0n) return 0;
  // Integer math only: tenths of a percent, then one decimal place.
  const tenths = (cost * 1000n) / BigInt(Math.round(capMicrosUsd));
  return Number(tenths) / 10;
}

/**
 * True when recorded spend has reached the warning threshold of the cap.
 * Comparison is exact integer math on micro-USD to avoid float boundary drift.
 */
export function isCostBudgetWarning(
  costMicrosUsd: bigint | number,
  capMicrosUsd: number,
  warningPercent: number,
): boolean {
  if (!Number.isFinite(capMicrosUsd) || capMicrosUsd <= 0) return false;
  if (!Number.isFinite(warningPercent) || warningPercent <= 0) return false;
  const cost = typeof costMicrosUsd === "bigint" ? costMicrosUsd : BigInt(Math.max(0, Math.round(costMicrosUsd)));
  const cap = BigInt(Math.round(capMicrosUsd));
  const percent = BigInt(Math.round(warningPercent));
  return cost * 100n >= cap * percent;
}

/**
 * Crossing detection for logging: warn only on the request that first reaches
 * the threshold, not on every later request of the same day.
 */
export function shouldWarnCostBudgetCrossing(
  previousCostMicrosUsd: bigint | number,
  newCostMicrosUsd: bigint | number,
  capMicrosUsd: number | null,
  warningPercent: number,
): boolean {
  if (capMicrosUsd === null) return false;
  return (
    !isCostBudgetWarning(previousCostMicrosUsd, capMicrosUsd, warningPercent) &&
    isCostBudgetWarning(newCostMicrosUsd, capMicrosUsd, warningPercent)
  );
}

/** Resolves the caller's effective cap from environment + entitled plan fields. */
export function effectiveDailyCostBudgetMicros(planDailyAiCostMicrosUsd: number): number | null {
  return resolveDailyCostBudgetMicros(env.AI_USER_DAILY_COST_BUDGET_USD, planDailyAiCostMicrosUsd);
}
