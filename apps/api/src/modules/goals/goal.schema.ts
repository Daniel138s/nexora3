import { z } from "zod";
import { isoDateSchema, paginationQuerySchema } from "../../common/http/schemas.js";

export const goalStatusSchema = z.enum(["active", "paused", "completed", "abandoned"]);
export const milestoneStatusSchema = z.enum(["pending", "in_progress", "done"]);
export const goalLevelSchema = z.enum(["personal", "team", "organization"]);
export const goalPeriodSchema = z.enum(["weekly", "monthly", "quarterly", "yearly", "custom"]);
export const keyResultDirectionSchema = z.enum(["increase", "decrease", "maintain"]);

const text = (max: number) => z.string().trim().max(max);
const finiteMetric = z.number().finite().min(-1_000_000_000_000).max(1_000_000_000_000);

export const createGoalSchema = z.object({
  title: z.string().trim().min(1).max(160),
  description: text(4000).optional(),
  successCriteria: text(2000).optional(),
  blockers: text(2000).optional(),
  deadline: isoDateSchema.optional(),
  startDate: isoDateSchema.optional(),
  level: goalLevelSchema.optional(),
  period: goalPeriodSchema.optional(),
  parentGoalId: z.uuid().nullable().optional(),
  ownerId: z.uuid().optional(),
  projectIds: z.array(z.uuid()).max(20).optional(),
});

export const updateGoalSchema = z.object({
  title: z.string().trim().min(1).max(160),
  description: text(4000).nullable(),
  successCriteria: text(2000).nullable(),
  blockers: text(2000).nullable(),
  deadline: isoDateSchema.nullable(),
  startDate: isoDateSchema.nullable(),
  level: goalLevelSchema,
  period: goalPeriodSchema,
  parentGoalId: z.uuid().nullable(),
  ownerId: z.uuid(),
  status: goalStatusSchema,
  projectIds: z.array(z.uuid()).max(20),
}).partial().strict();

export const listGoalsQuerySchema = paginationQuerySchema.extend({
  status: goalStatusSchema.optional(),
  level: goalLevelSchema.optional(),
  period: goalPeriodSchema.optional(),
  parentGoalId: z.uuid().nullable().optional(),
});

export const createMilestoneSchema = z.object({
  title: z.string().trim().min(1).max(160),
  description: text(2000).optional(),
  dueDate: isoDateSchema.optional(),
  position: z.number().int().min(0).max(1000).optional(),
});

export const updateMilestoneSchema = z.object({
  title: z.string().trim().min(1).max(160),
  description: text(2000).nullable(),
  dueDate: isoDateSchema.nullable(),
  position: z.number().int().min(0).max(1000),
  status: milestoneStatusSchema,
}).partial().strict();

export const createKeyResultSchema = z.object({
  title: z.string().trim().min(1).max(160),
  description: text(2000).nullable().optional(),
  unit: z.string().trim().min(1).max(32).default("%"),
  direction: keyResultDirectionSchema.default("increase"),
  startValue: finiteMetric.default(0),
  currentValue: finiteMetric.optional(),
  targetValue: finiteMetric,
  weight: z.number().finite().positive().max(1000).default(1),
  dueDate: isoDateSchema.nullable().optional(),
  position: z.number().int().min(0).max(1000).optional(),
}).refine((value) => value.direction !== "increase" || value.targetValue > value.startValue, { path: ["targetValue"], message: "An increasing Key Result must have a target above its baseline" })
  .refine((value) => value.direction !== "decrease" || value.targetValue < value.startValue, { path: ["targetValue"], message: "A decreasing Key Result must have a target below its baseline" });

export const updateKeyResultSchema = z.object({
  title: z.string().trim().min(1).max(160),
  description: text(2000).nullable(),
  unit: z.string().trim().min(1).max(32),
  direction: keyResultDirectionSchema,
  startValue: finiteMetric,
  currentValue: finiteMetric,
  targetValue: finiteMetric,
  weight: z.number().finite().positive().max(1000),
  dueDate: isoDateSchema.nullable(),
  position: z.number().int().min(0).max(1000),
  note: text(1000),
}).partial().strict();

export const updateKeyResultValueSchema = z.object({
  currentValue: finiteMetric,
  note: text(1000).optional(),
}).strict();

export const goalMilestoneParamsSchema = z.object({ id: z.uuid(), milestoneId: z.uuid() });
export const goalKeyResultParamsSchema = z.object({ id: z.uuid(), keyResultId: z.uuid() });
export const goalProjectParamsSchema = z.object({ id: z.uuid(), projectId: z.uuid() });

export type CreateGoalInput = z.infer<typeof createGoalSchema>;
export type UpdateGoalInput = z.infer<typeof updateGoalSchema>;
export type ListGoalsQuery = z.infer<typeof listGoalsQuerySchema>;
export type CreateMilestoneInput = z.infer<typeof createMilestoneSchema>;
export type UpdateMilestoneInput = z.infer<typeof updateMilestoneSchema>;
export type CreateKeyResultInput = z.infer<typeof createKeyResultSchema>;
export type UpdateKeyResultInput = z.infer<typeof updateKeyResultSchema>;
export type UpdateKeyResultValueInput = z.infer<typeof updateKeyResultValueSchema>;
