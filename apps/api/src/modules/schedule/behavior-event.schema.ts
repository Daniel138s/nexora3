import { z } from "zod";

export const behaviorEventSchema = z.object({
  eventType: z.enum(["proposal_rejected", "proposal_edited"]),
  subjectType: z.enum(["proposal", "schedule_block", "task"]).optional(),
  subjectId: z.string().trim().min(1).max(100).optional(),
  idempotencyKey: z.string().trim().min(8).max(100),
  occurredAt: z.iso.datetime({ offset: true }).transform((value) => new Date(value)).optional(),
  metadata: z.object({
    reason: z.enum(["too_busy", "wrong_time", "wrong_priority", "not_relevant", "other"]).optional(),
    editedFields: z.array(z.enum(["start", "end", "task_order", "task_selection", "duration"])).max(8).optional(),
  }).strict().optional(),
}).strict();

export type BehaviorEventInput = z.infer<typeof behaviorEventSchema>;
