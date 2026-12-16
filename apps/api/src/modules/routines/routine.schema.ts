import { z } from "zod";
import { isoDateSchema } from "../../common/http/schemas.js";

const timeOfDaySchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Expected HH:mm").nullable();

const routineFields = {
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().max(2000).nullable().optional(),
  frequency: z.enum(["daily", "weekly", "monthly"]),
  interval: z.number().int().min(1).max(52).default(1),
  weekdays: z.array(z.number().int().min(0).max(6)).max(7).default([]),
  dayOfMonth: z.number().int().min(1).max(31).nullable().optional(),
  startDate: isoDateSchema,
  endDate: isoDateSchema.nullable().optional(),
  timeOfDay: timeOfDaySchema.optional(),
  durationMinutes: z.number().int().min(1).max(720).default(30),
  isActive: z.boolean().optional(),
};

export const createRoutineSchema = z.object(routineFields).superRefine((value, ctx) => {
  if (value.frequency === "weekly" && value.weekdays.length === 0) {
    ctx.addIssue({ code: "custom", path: ["weekdays"], message: "Choose at least one weekday for a weekly routine" });
  }
  if (value.endDate && value.endDate < value.startDate) {
    ctx.addIssue({ code: "custom", path: ["endDate"], message: "End date must be on or after the start date" });
  }
});

export const updateRoutineSchema = z.object({
  title: routineFields.title.optional(),
  description: routineFields.description,
  frequency: routineFields.frequency.optional(),
  interval: routineFields.interval.optional(),
  weekdays: routineFields.weekdays.optional(),
  dayOfMonth: routineFields.dayOfMonth,
  startDate: routineFields.startDate.optional(),
  endDate: routineFields.endDate,
  timeOfDay: routineFields.timeOfDay,
  durationMinutes: routineFields.durationMinutes.optional(),
  isActive: routineFields.isActive,
}).refine((value) => Object.values(value).some((item) => item !== undefined), "Provide at least one field to update");

export const listRoutineOccurrencesSchema = z.object({
  from: isoDateSchema.optional(),
  to: isoDateSchema.optional(),
});

export const occurrenceStatusSchema = z.object({
  status: z.enum(["planned", "completed", "skipped"]),
  note: z.string().trim().max(1000).nullable().optional(),
});

export type CreateRoutineInput = z.infer<typeof createRoutineSchema>;
export type UpdateRoutineInput = z.infer<typeof updateRoutineSchema>;
export type ListRoutineOccurrencesQuery = z.infer<typeof listRoutineOccurrencesSchema>;
export type OccurrenceStatusInput = z.infer<typeof occurrenceStatusSchema>;
