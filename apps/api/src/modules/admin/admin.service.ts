import { AppError } from "../../common/errors/app-error.js";
import { pageMeta } from "../../common/http/schemas.js";
import { lockUserMutation } from "../../common/utils/lock-user.js";
import { prisma, type Prisma } from "../../infrastructure/prisma.js";
import type { AdminAuditQuery, AdminListQuery, AdminPaymentQuery, CreatePlanInput, GrantSubscriptionInput, UpdatePlanInput } from "./admin.schema.js";

function addPlanPeriod(start: Date, interval: "month" | "year" | "lifetime", intervalCount: number, durationDays?: number): Date | null {
  if (interval === "lifetime" && durationDays === undefined) return null;
  if (durationDays !== undefined) {
    const end = new Date(start);
    end.setUTCDate(end.getUTCDate() + durationDays);
    return end;
  }

  const targetYear = start.getUTCFullYear() + (interval === "year" ? intervalCount : 0);
  const targetMonth = start.getUTCMonth() + (interval === "month" ? intervalCount : 0);
  const normalizedYear = targetYear + Math.floor(targetMonth / 12);
  const normalizedMonth = ((targetMonth % 12) + 12) % 12;
  const lastDay = new Date(Date.UTC(normalizedYear, normalizedMonth + 1, 0)).getUTCDate();
  return new Date(Date.UTC(
    normalizedYear,
    normalizedMonth,
    Math.min(start.getUTCDate(), lastDay),
    start.getUTCHours(),
    start.getUTCMinutes(),
    start.getUTCSeconds(),
    start.getUTCMilliseconds(),
  ));
}

export async function getOverview() {
  const now = new Date();
  const monthAgo = new Date(now);
  monthAgo.setUTCDate(monthAgo.getUTCDate() - 30);

  const [users, activeUsers, activeSubscriptions, overdueSubscriptions, paymentsByCurrency, aiSpend, aiRequests, recentSignups] = await Promise.all([
    prisma.user.count(),
    prisma.user.count({ where: { status: "active" } }),
    prisma.subscription.count({ where: { status: { in: ["active", "trialing"] }, OR: [{ currentPeriodEnd: null }, { currentPeriodEnd: { gt: now } }] } }),
    prisma.subscription.count({ where: { status: "past_due" } }),
    prisma.billingPayment.groupBy({ by: ["currency"], where: { status: "succeeded", paidAt: { gte: monthAgo } }, _sum: { amountMinor: true }, _count: { _all: true } }),
    prisma.aiUsageDaily.aggregate({ where: { day: { gte: monthAgo } }, _sum: { costMicrosUsd: true } }),
    prisma.aiUsageDaily.aggregate({ where: { day: { gte: monthAgo } }, _sum: { requestCount: true, inputTokens: true, outputTokens: true } }),
    prisma.user.count({ where: { createdAt: { gte: monthAgo } } }),
  ]);

  return {
    generatedAt: now.toISOString(),
    periodDays: 30,
    users: { total: users, active: activeUsers, suspended: users - activeUsers, newLast30Days: recentSignups },
    subscriptions: { active: activeSubscriptions, pastDue: overdueSubscriptions },
    payments: {
      successfulCount: paymentsByCurrency.reduce((sum, group) => sum + group._count._all, 0),
      grossByCurrency: paymentsByCurrency.map((group) => ({ currency: group.currency, amountMinor: group._sum.amountMinor ?? 0, count: group._count._all })),
    },
    ai: {
      requests: aiRequests._sum.requestCount ?? 0,
      inputTokens: (aiRequests._sum.inputTokens ?? 0n).toString(),
      outputTokens: (aiRequests._sum.outputTokens ?? 0n).toString(),
      recordedCostMicrosUsd: (aiSpend._sum.costMicrosUsd ?? 0n).toString(),
    },
  };
}

export async function listUsers(query: AdminListQuery) {
  const where: Prisma.UserWhereInput = {
    ...(query.role ? { role: query.role } : {}),
    ...(query.status ? { status: query.status } : {}),
    ...(query.search ? { OR: [
      { email: { contains: query.search, mode: "insensitive" } },
      { name: { contains: query.search, mode: "insensitive" } },
    ] } : {}),
  };
  const [items, total] = await prisma.$transaction([
    prisma.user.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      select: {
        id: true, email: true, name: true, role: true, status: true,
        emailVerifiedAt: true, createdAt: true, updatedAt: true,
        subscriptions: {
          where: { status: { in: ["active", "trialing", "past_due"] } },
          take: 1, orderBy: { createdAt: "desc" }, include: { plan: { select: { code: true, name: true } } },
        },
      },
    }),
    prisma.user.count({ where }),
  ]);
  return { items, meta: pageMeta(total, query) };
}

export async function updateUserStatus(adminId: string, targetUserId: string, status: "active" | "suspended") {
  if (adminId === targetUserId && status === "suspended") {
    throw AppError.conflict("You cannot suspend your own administrator account", "SELF_SUSPENSION_NOT_ALLOWED");
  }

  const target = await prisma.user.findUnique({ where: { id: targetUserId }, select: { id: true, role: true, status: true } });
  if (!target) throw AppError.notFound("User");
  return prisma.$transaction(async (tx) => {
    // Lock administrator rows in a stable order. This serializes governance
    // changes without relying on advisory locks or driver-specific void values.
    await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "User" WHERE "role" = 'admin' ORDER BY "id" FOR UPDATE
    `;
    await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "User" WHERE "id" = ${targetUserId}::uuid FOR UPDATE
    `;
    const currentTarget = await tx.user.findUnique({ where: { id: targetUserId }, select: { id: true, role: true, status: true } });
    if (!currentTarget) throw AppError.notFound("User");
    if (currentTarget.role === "admin" && status === "suspended" && currentTarget.status === "active") {
      const activeAdmins = await tx.user.count({ where: { role: "admin", status: "active" } });
      if (activeAdmins <= 1) throw AppError.conflict("The last active administrator cannot be suspended", "LAST_ADMIN_PROTECTED");
    }
    const updated = await tx.user.update({
      where: { id: targetUserId },
      data: {
        status,
        ...(status === "suspended" && currentTarget.status !== "suspended" ? { authVersion: { increment: 1 } } : {}),
      },
      select: { id: true, email: true, role: true, status: true, updatedAt: true },
    });
    if (status === "suspended") {
      await tx.refreshToken.updateMany({ where: { userId: targetUserId, revokedAt: null }, data: { revokedAt: new Date() } });
    }
    await tx.auditLog.create({ data: { userId: adminId, action: `admin.user.${status}`, entity: "User", entityId: targetUserId } });
    return updated;
  });
}

export async function listPlans(includeInactive = true) {
  return prisma.plan.findMany({
    where: includeInactive ? {} : { isActive: true },
    orderBy: [{ sortOrder: "asc" }, { amountMinor: "asc" }],
    include: { _count: { select: { subscriptions: true } } },
  });
}

export async function createPlan(adminId: string, input: CreatePlanInput) {
  return prisma.$transaction(async (tx) => {
    const plan = await tx.plan.create({
      data: {
        ...Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined)),
        features: input.features as Prisma.InputJsonValue,
      } as Prisma.PlanCreateInput,
    });
    await tx.auditLog.create({
      data: {
        userId: adminId,
        action: "admin.plan.created",
        entity: "Plan",
        entityId: plan.id,
        metadata: { code: plan.code, amountMinor: plan.amountMinor, currency: plan.currency } as Prisma.InputJsonValue,
      },
    });
    return plan;
  });
}

export async function updatePlan(adminId: string, planId: string, input: UpdatePlanInput) {
  return prisma.$transaction(async (tx) => {
    const existing = await tx.plan.findUnique({ where: { id: planId } });
    if (!existing) throw AppError.notFound("Plan");
    if (existing.code === "free" && input.isActive === false) {
      throw AppError.conflict("The default free plan must remain active", "FREE_PLAN_REQUIRED");
    }
    const plan = await tx.plan.update({
      where: { id: planId },
      data: {
        ...Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined)),
        ...(input.features !== undefined ? { features: input.features as Prisma.InputJsonValue } : {}),
      } as Prisma.PlanUpdateInput,
    });
    await tx.auditLog.create({
      data: {
        userId: adminId,
        action: "admin.plan.updated",
        entity: "Plan",
        entityId: plan.id,
        metadata: { changedFields: Object.keys(input) } as Prisma.InputJsonValue,
      },
    });
    return plan;
  });
}

export async function listSubscriptions(query: { page: number; pageSize: number; status?: "active" | "trialing" | "past_due" | "canceled" | "expired" }) {
  const where: Prisma.SubscriptionWhereInput = query.status ? { status: query.status } : {};
  const [items, total] = await prisma.$transaction([
    prisma.subscription.findMany({
      where, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (query.page - 1) * query.pageSize, take: query.pageSize,
      include: {
        plan: { select: { code: true, name: true, amountMinor: true, currency: true, billingInterval: true } },
        user: { select: { id: true, email: true, name: true, status: true } },
      },
    }),
    prisma.subscription.count({ where }),
  ]);
  return { items, meta: pageMeta(total, query) };
}

export async function grantSubscription(adminId: string, input: GrantSubscriptionInput) {
  const [user, plan] = await Promise.all([
    prisma.user.findUnique({ where: { id: input.userId }, select: { id: true, status: true } }),
    prisma.plan.findUnique({ where: { code: input.planCode } }),
  ]);
  if (!user) throw AppError.notFound("User");
  if (user.status !== "active") throw AppError.conflict("Cannot grant a subscription to a suspended account", "USER_SUSPENDED");
  if (!plan || !plan.isActive) throw AppError.notFound("Active plan");

  const now = new Date();
  const end = addPlanPeriod(now, plan.billingInterval, plan.intervalCount, input.durationDays);

  return prisma.$transaction(async (tx) => {
    await lockUserMutation(tx, input.userId);
    const targetStillActive = await tx.user.findUnique({ where: { id: input.userId }, select: { status: true } });
    if (!targetStillActive || targetStillActive.status !== "active") {
      throw AppError.conflict("The account is not available for a subscription grant", "USER_NOT_AVAILABLE");
    }
    await tx.subscription.updateMany({
      where: { userId: input.userId, status: { in: ["active", "trialing", "past_due"] } },
      data: { status: "canceled", canceledAt: now, cancelAtPeriodEnd: false },
    });
    const subscription = await tx.subscription.create({
      data: {
        userId: input.userId,
        planId: plan.id,
        status: "active",
        currentPeriodStart: now,
        currentPeriodEnd: end,
        provider: "manual_admin",
        metadata: { grantedBy: adminId, reason: input.reason } as Prisma.InputJsonValue,
      },
      include: { plan: { select: { code: true, name: true } } },
    });
    await tx.auditLog.create({
      data: {
        userId: adminId,
        action: "admin.subscription.granted",
        entity: "Subscription",
        entityId: subscription.id,
        metadata: { targetUserId: input.userId, planCode: plan.code, reason: input.reason } as Prisma.InputJsonValue,
      },
    });
    return subscription;
  });
}


export async function listPayments(query: AdminPaymentQuery) {
  const where: Prisma.BillingPaymentWhereInput = {
    ...(query.status ? { status: query.status } : {}),
    ...(query.provider ? { provider: query.provider } : {}),
  };
  const [items, total] = await prisma.$transaction([
    prisma.billingPayment.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      include: {
        user: { select: { id: true, email: true, name: true } },
        plan: { select: { code: true, name: true } },
      },
    }),
    prisma.billingPayment.count({ where }),
  ]);
  return { items, meta: pageMeta(total, query) };
}

export async function cancelSubscription(adminId: string, subscriptionId: string, reason: string) {
  return prisma.$transaction(async (tx) => {
    const subscription = await tx.subscription.findUnique({ where: { id: subscriptionId }, select: { id: true, userId: true, status: true } });
    if (!subscription) throw AppError.notFound("Subscription");
    await lockUserMutation(tx, subscription.userId);
    const updated = await tx.subscription.update({
      where: { id: subscription.id },
      data: { status: "canceled", canceledAt: new Date(), cancelAtPeriodEnd: false, cancelReason: reason.slice(0, 500) },
      include: { plan: { select: { code: true, name: true } } },
    });
    await tx.auditLog.create({
      data: {
        userId: adminId,
        action: "admin.subscription.canceled",
        entity: "Subscription",
        entityId: subscription.id,
        metadata: { targetUserId: subscription.userId, reason: reason.slice(0, 500) } as Prisma.InputJsonValue,
      },
    });
    return updated;
  });
}


export async function listAuditLogs(query: AdminAuditQuery) {
  const where: Prisma.AuditLogWhereInput = {
    ...(query.action ? { action: { contains: query.action, mode: "insensitive" } } : {}),
    ...(query.entity ? { entity: query.entity } : {}),
    ...(query.entityId ? { entityId: query.entityId } : {}),
    ...(query.actorUserId ? { userId: query.actorUserId } : {}),
    ...(query.from || query.to ? { createdAt: { ...(query.from ? { gte: query.from } : {}), ...(query.to ? { lte: query.to } : {}) } } : {}),
  };
  const [items, total] = await prisma.$transaction([
    prisma.auditLog.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      select: {
        id: true,
        userId: true,
        action: true,
        entity: true,
        entityId: true,
        metadata: true,
        createdAt: true,
        user: { select: { id: true, email: true, name: true, role: true } },
      },
    }),
    prisma.auditLog.count({ where }),
  ]);
  return { items, meta: pageMeta(total, query) };
}
