import { z } from "zod";
import { instantSchema } from "../../common/http/schemas.js";

const MAX_BLOCK_MS = 12 * 60 * 60 * 1000;

const blockFields = {
  taskId: z.uuid().optional(),
  title: z.string().trim().min(1).max(160).optional(),
  startsAt: instantSchema,
  endsAt: instantSchema,
};

export const blockInputSchema = z
  .object(blockFields)
  .refine((b) => b.endsAt > b.startsAt, { message: "endsAt must be after startsAt", path: ["endsAt"] })
  .refine((b) => b.endsAt.getTime() - b.startsAt.getTime() <= MAX_BLOCK_MS, {
    message: "A block cannot be longer than 12 hours",
    path: ["endsAt"],
  });

export const commitBlocksSchema = z.object({
  blocks: z.array(blockInputSchema).min(1).max(200),
});

export const adaptiveCommitSchema = z.object({
  scenarioId: z.enum(["balanced", "lighter_load", "longer_focus"]),
  blocks: z.array(blockInputSchema).min(1).max(200),
});

export const updateBlockSchema = z
  .object({
    title: z.string().trim().min(1).max(160),
    startsAt: instantSchema,
    endsAt: instantSchema,
    status: z.enum(["planned", "completed", "missed", "cancelled"]),
    lockedByUser: z.boolean(),
  })
  .partial()
  .strict();

export const proposeScheduleSchema = z.object({
  horizonDays: z.number().int().min(1).max(30).default(14),
  taskIds: z.array(z.uuid()).max(100).optional(),
  /** Include tasks that already have future planned blocks. */
  includeScheduled: z.boolean().default(false),
});

export const listBlocksQuerySchema = z.object({
  from: instantSchema.optional(),
  to: instantSchema.optional(),
  status: z.enum(["planned", "completed", "missed", "cancelled"]).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});

export type BlockInput = z.infer<typeof blockInputSchema>;
export type UpdateBlockInput = z.infer<typeof updateBlockSchema>;
export type ProposeScheduleInput = z.infer<typeof proposeScheduleSchema>;
export type ListBlocksQuery = z.infer<typeof listBlocksQuerySchema>;


export const calendarFeedQuerySchema = z.object({
  from: instantSchema.optional(),
  to: instantSchema.optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
  includeExternal: z.enum(["true", "false"]).transform((value) => value === "true").default(true),
}).strict();
export type CalendarFeedQuery = z.infer<typeof calendarFeedQuerySchema>;
