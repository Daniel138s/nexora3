import { AppError } from "../../common/errors/app-error.js";
import { pageMeta } from "../../common/http/schemas.js";
import { prisma } from "../../infrastructure/prisma.js";
import { env } from "../../config/env.js";
import { getEntitledPlan } from "./entitlements.js";
import { recordAudit } from "../../common/utils/audit.js";
import {
  costBudgetPercentUsed,
  effectiveDailyCostBudgetMicros,
  isCostBudgetWarning,
} from "../ai/cost-budget.js";
import type { PaymentListQuery } from "./billing.schema.js";

export async function listPublicPlans() {
  return prisma.plan.findMany({
    where: { isActive: true, isPublic: true },
    orderBy: [{ sortOrder: "asc" }, { amountMinor: "asc" }],
    select: {
      id: true,
      code: true,
      name: true,
      description: true,
      amountMinor: true,
      currency: true,
      billingInterval: true,
      intervalCount: true,
      dailyAiRequests: true,
      dailyAiCostMicrosUsd: true,
      maxActiveGoals: true,
      maxActiveProjects: true,
      maxActiveTasks: true,
      maxActiveRoutines: true,
      features: true,
    },
  });
}

export async function getBillingOverview(userId: string) {
  const [plan, subscription, usage] = await Promise.all([
    getEntitledPlan(userId),
    prisma.subscription.findFirst({
      where: { userId, status: { in: ["active", "trialing"] }, OR: [{ currentPeriodEnd: null }, { currentPeriodEnd: { gt: new Date() } }] },
      include: { plan: true },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    }),
    prisma.aiUsageDaily.findUnique({
      where: { userId_day: { userId, day: new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`) } },
      select: { requestCount: true, successCount: true, failedCount: true, inputTokens: true, outputTokens: true, costMicrosUsd: true },
    }),
  ]);

  const requests = usage?.requestCount ?? 0;
  const costBudgetMicros = effectiveDailyCostBudgetMicros(plan.dailyAiCostMicrosUsd);
  const costMicrosUsd = usage?.costMicrosUsd ?? 0n;
  return {
    plan: {
      code: plan.code,
      name: plan.name,
      dailyAiRequests: Math.min(env.AI_USER_DAILY_REQUEST_LIMIT, plan.dailyAiRequests),
      dailyAiCostMicrosUsd: plan.dailyAiCostMicrosUsd,
      maxActiveGoals: plan.maxActiveGoals,
      maxActiveProjects: plan.maxActiveProjects,
      maxActiveTasks: plan.maxActiveTasks,
      maxActiveRoutines: plan.maxActiveRoutines,
      features: plan.features,
    },
    subscription: subscription ? {
      id: subscription.id,
      status: subscription.status,
      currentPeriodStart: subscription.currentPeriodStart,
      currentPeriodEnd: subscription.currentPeriodEnd,
      cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
      canceledAt: subscription.canceledAt,
      provider: subscription.provider,
      plan: { code: subscription.plan.code, name: subscription.plan.name, amountMinor: subscription.plan.amountMinor, currency: subscription.plan.currency, billingInterval: subscription.plan.billingInterval },
    } : null,
    usage: {
      day: new Date().toISOString().slice(0, 10),
      aiRequests: requests,
      aiRequestsRemaining: Math.max(0, Math.min(env.AI_USER_DAILY_REQUEST_LIMIT, plan.dailyAiRequests) - requests),
      aiInputTokens: (usage?.inputTokens ?? 0n).toString(),
      aiOutputTokens: (usage?.outputTokens ?? 0n).toString(),
      aiCostMicrosUsd: costMicrosUsd.toString(),
      aiSuccessfulRequests: usage?.successCount ?? 0,
      aiFailedRequests: usage?.failedCount ?? 0,
      // Null when no platform/plan cost budget is configured. `enforced` is false
      // while ENFORCE_PLAN_LIMITS is off: the budget is reported, not applied.
      aiCostBudget: costBudgetMicros === null ? null : {
        capMicrosUsd: String(costBudgetMicros),
        percentUsed: costBudgetPercentUsed(costMicrosUsd, costBudgetMicros),
        warning: isCostBudgetWarning(costMicrosUsd, costBudgetMicros, env.AI_COST_BUDGET_WARNING_PERCENT),
        warningPercent: env.AI_COST_BUDGET_WARNING_PERCENT,
        enforced: env.ENFORCE_PLAN_LIMITS,
      },
    },
  };
}

export async function listPayments(userId: string, query: PaymentListQuery) {
  const where = { userId };
  const [items, total] = await prisma.$transaction([
    prisma.billingPayment.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      select: { id: true, provider: true, amountMinor: true, currency: true, status: true, description: true, paidAt: true, createdAt: true },
    }),
    prisma.billingPayment.count({ where }),
  ]);
  return { items, meta: pageMeta(total, query) };
}

export async function cancelAtPeriodEnd(userId: string, reason?: string) {
  const current = await prisma.subscription.findFirst({
    where: { userId, status: { in: ["active", "trialing"] }, currentPeriodEnd: { gt: new Date() }, cancelAtPeriodEnd: false },
    orderBy: [{ createdAt: "desc" }],
  });
  if (!current) throw AppError.conflict("There is no renewable subscription to cancel", "NO_RENEWABLE_SUBSCRIPTION");
  if (current.cancelAtPeriodEnd) return current;

  const updated = await prisma.subscription.update({
    where: { id: current.id },
    data: { cancelAtPeriodEnd: true, ...(reason ? { cancelReason: reason.slice(0, 500) } : {}) },
  });
  await recordAudit({ userId, action: "billing.subscription.cancel_scheduled", entity: "Subscription", entityId: current.id });
  return updated;
}

export async function reactivateSubscription(userId: string) {
  const current = await prisma.subscription.findFirst({
    where: {
      userId,
      status: { in: ["active", "trialing"] },
      cancelAtPeriodEnd: true,
      currentPeriodEnd: { gt: new Date() },
    },
    orderBy: [{ createdAt: "desc" }],
  });
  if (!current) throw AppError.conflict("There is no subscription eligible for reactivation", "SUBSCRIPTION_NOT_REACTIVATABLE");
  const updated = await prisma.subscription.update({ where: { id: current.id }, data: { cancelAtPeriodEnd: false, canceledAt: null, cancelReason: null } });
  await recordAudit({ userId, action: "billing.subscription.reactivated", entity: "Subscription", entityId: current.id });
  return updated;
}


/** Idempotently expires fixed-term subscriptions so the active-subscription index is released. */
export async function expireSubscriptions(now = new Date()): Promise<number> {
  const result = await prisma.subscription.updateMany({
    where: {
      status: { in: ["active", "trialing"] },
      currentPeriodEnd: { lte: now },
    },
    data: { status: "expired", cancelAtPeriodEnd: false },
  });
  return result.count;
}
