import { z } from "zod";

const nonNegativeOrUnlimited = z.number().int().min(-1).max(1_000_000);
const featuresSchema = z.record(z.string().trim().min(1).max(60), z.boolean()).default({});

export const adminListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  search: z.string().trim().max(120).optional(),
  role: z.enum(["user", "support", "admin"]).optional(),
  status: z.enum(["active", "suspended"]).optional(),
});

export const updateUserStatusSchema = z.object({ status: z.enum(["active", "suspended"]) });

export const createPlanSchema = z.object({
  code: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9_-]{1,39}$/),
  name: z.string().trim().min(2).max(100),
  description: z.string().trim().max(2000).nullable().optional(),
  amountMinor: z.number().int().min(0).max(2_000_000_000),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/),
  billingInterval: z.enum(["month", "year", "lifetime"]),
  intervalCount: z.number().int().min(1).max(24).default(1),
  dailyAiRequests: z.number().int().min(0).max(100_000),
  /** Daily AI cost budget in micro-USD; 0 = unlimited (INTEGER ceiling ≈ $2147.48/day). */
  dailyAiCostMicrosUsd: z.number().int().min(0).max(2_147_483_647).default(0),
  maxActiveGoals: nonNegativeOrUnlimited,
  maxActiveProjects: nonNegativeOrUnlimited,
  maxActiveTasks: nonNegativeOrUnlimited,
  maxActiveRoutines: nonNegativeOrUnlimited,
  features: featuresSchema,
  isActive: z.boolean().default(true),
  isPublic: z.boolean().default(true),
  sortOrder: z.number().int().min(-10_000).max(10_000).default(0),
});

export const updatePlanSchema = createPlanSchema.partial().omit({ code: true });

export const grantSubscriptionSchema = z.object({
  userId: z.string().uuid(),
  planCode: z.string().trim().toLowerCase().min(2).max(40),
  durationDays: z.number().int().min(1).max(3660).optional(),
  reason: z.string().trim().min(3).max(500),
});

export type AdminListQuery = z.infer<typeof adminListQuerySchema>;
export type CreatePlanInput = z.infer<typeof createPlanSchema>;
export type UpdatePlanInput = z.infer<typeof updatePlanSchema>;
export type GrantSubscriptionInput = z.infer<typeof grantSubscriptionSchema>;


export const adminPaymentQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  status: z.enum(["pending", "succeeded", "failed", "refunded"]).optional(),
  provider: z.string().trim().min(1).max(32).optional(),
});
export type AdminPaymentQuery = z.infer<typeof adminPaymentQuerySchema>;


export const adminAuditQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  action: z.string().trim().min(2).max(120).optional(),
  entity: z.string().trim().min(1).max(80).optional(),
  entityId: z.string().trim().min(1).max(80).optional(),
  actorUserId: z.uuid().optional(),
  from: z.iso.datetime({ offset: true }).transform((value) => new Date(value)).optional(),
  to: z.iso.datetime({ offset: true }).transform((value) => new Date(value)).optional(),
}).refine((value) => !value.from || !value.to || value.from <= value.to, {
  message: "The from date must be earlier than or equal to the to date",
  path: ["to"],
});
export type AdminAuditQuery = z.infer<typeof adminAuditQuerySchema>;
