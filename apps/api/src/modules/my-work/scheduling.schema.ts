import { z } from "zod";
import { instantSchema } from "../../common/http/schemas.js";

export const scheduleScenarioIdSchema = z.enum(["balanced", "lighter_load", "longer_focus"]);

export const rescheduleReasonSchema = z.enum(["too_busy", "unexpected_work", "low_energy", "dependency", "unclear", "other"]);

const scheduleInputShape = {
  horizonDays: z.number().int().min(1).max(30).default(14),
  taskIds: z.array(z.uuid()).min(1).max(100).optional(),
  /** Explicit user-requested lower bound, in local calendar days from today. */
  startAfterDays: z.number().int().min(0).max(30).optional(),
  /** A per-request capacity ceiling, never allowed to exceed saved preferences. */
  dailyCapacityMinutes: z.number().int().min(1).max(1440).optional(),
};

export const myWorkNextActionsQuerySchema = z.object({
  horizonDays: z.coerce.number().int().min(1).max(14).default(1),
}).strict();

export const proposeMyWorkScheduleSchema = z.object(scheduleInputShape).strict().superRefine((value, ctx) => {
  if (value.taskIds && new Set(value.taskIds).size !== value.taskIds.length) {
    ctx.addIssue({ code: "custom", path: ["taskIds"], message: "Task IDs must be unique" });
  }
});

export const proposeMyWorkRescheduleSchema = z.object({
  ...scheduleInputShape,
  reason: rescheduleReasonSchema.optional(),
  notes: z.string().trim().max(500).optional(),
}).strict().superRefine((value, ctx) => {
  if (value.taskIds && new Set(value.taskIds).size !== value.taskIds.length) {
    ctx.addIssue({ code: "custom", path: ["taskIds"], message: "Task IDs must be unique" });
  }
});

export const commitMyWorkScheduleSchema = z.object({
  scenarioId: scheduleScenarioIdSchema,
  blockIndexes: z.array(z.number().int().min(0).max(199)).min(1).max(200).optional(),
}).strict().superRefine((value, ctx) => {
  if (value.blockIndexes && new Set(value.blockIndexes).size !== value.blockIndexes.length) {
    ctx.addIssue({ code: "custom", path: ["blockIndexes"], message: "Block indexes must be unique" });
  }
});

export const storedScheduleInputSchema = z.object({
  ...scheduleInputShape,
  snapshotAt: instantSchema,
  mode: z.enum(["standard", "reschedule"]).optional(),
  reason: rescheduleReasonSchema.optional(),
  notes: z.string().trim().max(500).optional(),
}).strict().superRefine((value, ctx) => {
  if (value.taskIds && new Set(value.taskIds).size !== value.taskIds.length) {
    ctx.addIssue({ code: "custom", path: ["taskIds"], message: "Task IDs must be unique" });
  }
});

export const storedScheduleBlockSchema = z.object({
  taskId: z.uuid(),
  title: z.string().min(1),
  startsAt: instantSchema,
  endsAt: instantSchema,
}).passthrough().refine((block) => block.endsAt > block.startsAt, {
  message: "Stored schedule block has invalid time range",
  path: ["endsAt"],
});

export const storedAdaptivePlanSchema = z.object({
  scenarios: z.array(z.object({
    id: scheduleScenarioIdSchema,
    proposal: z.object({ blocks: z.array(storedScheduleBlockSchema) }),
  })),
});

export type ProposeMyWorkScheduleInput = z.infer<typeof proposeMyWorkScheduleSchema>;
export type ProposeMyWorkRescheduleInput = z.infer<typeof proposeMyWorkRescheduleSchema>;
export type CommitMyWorkScheduleInput = z.infer<typeof commitMyWorkScheduleSchema>;


export const storedScheduleCommitResultSchema = z.object({
  scenarioId: scheduleScenarioIdSchema,
  selectionKey: z.string().max(800).optional(),
  blockIds: z.array(z.uuid()),
  summary: z.object({
    blocksCreated: z.number().int().nonnegative(),
    tasksScheduled: z.number().int().nonnegative(),
  }),
});
