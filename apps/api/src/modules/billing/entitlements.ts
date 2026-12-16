import { AppError } from "../../common/errors/app-error.js";
import { env } from "../../config/env.js";
import { prisma, type Prisma } from "../../infrastructure/prisma.js";

export type PlanResource = "activeGoals" | "activeProjects" | "activeTasks" | "activeRoutines";

const resourceField: Record<PlanResource, "maxActiveGoals" | "maxActiveProjects" | "maxActiveTasks" | "maxActiveRoutines"> = {
  activeGoals: "maxActiveGoals",
  activeProjects: "maxActiveProjects",
  activeTasks: "maxActiveTasks",
  activeRoutines: "maxActiveRoutines",
};

/** Reads the currently entitled plan; the free tier is the fail-safe baseline. */
type BillingDb = Pick<Prisma.TransactionClient, "subscription" | "plan">;

export async function getEntitledPlan(userId: string, db: BillingDb = prisma) {
  const now = new Date();
  const subscription = await db.subscription.findFirst({
    where: {
      userId,
      status: { in: ["active", "trialing"] },
      OR: [{ currentPeriodEnd: null }, { currentPeriodEnd: { gt: now } }],
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    include: { plan: true },
  });
  if (subscription) return subscription.plan;

  const freePlan = await db.plan.findUnique({ where: { code: "free" } });
  if (!freePlan) {
    throw new AppError("The default subscription plan is not configured", 503, { code: "BILLING_NOT_CONFIGURED" });
  }
  return freePlan;
}

/** Call inside a user-locked transaction to prevent concurrent quota bypass. */
export async function assertPlanCapacity(
  tx: Prisma.TransactionClient,
  userId: string,
  resource: PlanResource,
  currentCount: number,
  additionalCount = 1,
): Promise<void> {
  if (!Number.isInteger(additionalCount) || additionalCount < 1) {
    throw new RangeError("additionalCount must be a positive integer");
  }
  if (!Number.isInteger(currentCount) || currentCount < 0) {
    throw new RangeError("currentCount must be a non-negative integer");
  }
  if (!env.ENFORCE_PLAN_LIMITS) return;

  const plan = await getEntitledPlan(userId, tx);
  const limit = plan[resourceField[resource]];
  if (limit === -1 || currentCount + additionalCount <= limit) return;

  throw new AppError(
    `Your ${plan.name} plan allows up to ${limit} ${resource.replace("active", "active ")}. Upgrade your plan to add more.`,
    403,
    { code: "PLAN_LIMIT_REACHED" },
  );
}
