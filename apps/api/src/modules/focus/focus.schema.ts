import { z } from "zod";

export const focusModeSchema = z.enum(["focus", "short_break", "long_break"]);
export const createFocusSessionSchema = z.object({
  title: z.string().trim().min(1).max(120),
  mode: focusModeSchema.default("focus"),
  plannedMinutes: z.number().int().min(1).max(180),
  taskId: z.uuid().nullable().optional(),
});

export const updateFocusSessionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("pause") }),
  z.object({ action: z.literal("resume") }),
  z.object({ action: z.literal("complete") }),
  z.object({ action: z.literal("timer_elapsed") }),
  z.object({ action: z.literal("abandon") }),
  z.object({ action: z.literal("rate"), rating: z.number().int().min(1).max(5), distractionCount: z.number().int().min(0).max(100).optional() }),
]);
export const listFocusSessionsQuerySchema = z.object({ limit: z.coerce.number().int().min(1).max(100).default(30) });

export type CreateFocusSessionInput = z.infer<typeof createFocusSessionSchema>;
export type UpdateFocusSessionInput = z.infer<typeof updateFocusSessionSchema>;
export type ListFocusSessionsQuery = z.infer<typeof listFocusSessionsQuerySchema>;
