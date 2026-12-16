import { z } from "zod";
import { isoDateSchema } from "../../common/http/schemas.js";

const localTimeSchema = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, "Expected HH:mm");

export const createTaskRecurrenceSchema = z.object({
  frequency: z.enum(["daily", "weekly", "monthly"]),
  interval: z.number().int().min(1).max(30).default(1),
  weekdays: z.array(z.number().int().min(0).max(6)).max(7).default([]),
  dayOfMonth: z.number().int().min(1).max(31).nullable().optional(),
  startDate: isoDateSchema,
  endDate: isoDateSchema.nullable().optional(),
  localTime: localTimeSchema.default("09:00"),
  timezone: z.string().trim().min(1).max(64).optional(),
  maxOccurrences: z.number().int().min(1).max(1000).nullable().optional(),
}).strict().superRefine((value, ctx) => {
  if (value.frequency === "weekly" && value.weekdays.length === 0) {
    ctx.addIssue({ code: "custom", path: ["weekdays"], message: "Weekly recurrence requires at least one weekday" });
  }
  if (value.frequency !== "weekly" && value.weekdays.length > 0) {
    ctx.addIssue({ code: "custom", path: ["weekdays"], message: "Weekdays are only valid for weekly recurrence" });
  }
  if (value.frequency !== "monthly" && value.dayOfMonth != null) {
    ctx.addIssue({ code: "custom", path: ["dayOfMonth"], message: "dayOfMonth is only valid for monthly recurrence" });
  }
  if (value.endDate && value.endDate < value.startDate) {
    ctx.addIssue({ code: "custom", path: ["endDate"], message: "endDate must be on or after startDate" });
  }
});

export const updateTaskRecurrenceSchema = z.object({
  isActive: z.boolean().optional(),
  localTime: localTimeSchema.optional(),
}).strict().refine((value) => Object.keys(value).length > 0, { message: "At least one field is required" });

export type CreateTaskRecurrenceInput = z.infer<typeof createTaskRecurrenceSchema>;
export type UpdateTaskRecurrenceInput = z.infer<typeof updateTaskRecurrenceSchema>;
