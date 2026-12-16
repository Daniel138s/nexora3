import { z } from "zod";
import { instantSchema } from "../../common/http/schemas.js";

const titleSchema = z.string().trim().min(1).max(120);
const messageSchema = z.string().trim().max(1000).nullable().optional();

export const createReminderSchema = z.object({
  title: titleSchema,
  message: messageSchema,
  dueAt: instantSchema,
  taskId: z.uuid().nullable().optional(),
});

export const updateReminderSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("sent") }),
  z.object({ action: z.literal("dismiss") }),
  z.object({ action: z.literal("snooze"), minutes: z.number().int().min(1).max(1440) }),
  z.object({ action: z.literal("reschedule"), dueAt: instantSchema }),
]);

export const listRemindersQuerySchema = z.object({
  status: z.enum(["scheduled", "sent", "dismissed", "cancelled"]).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export type CreateReminderInput = z.infer<typeof createReminderSchema>;
export type UpdateReminderInput = z.infer<typeof updateReminderSchema>;
export type ListRemindersQuery = z.infer<typeof listRemindersQuerySchema>;
