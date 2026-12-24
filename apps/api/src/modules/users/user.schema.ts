import { z } from "zod";
import { isValidTimezone } from "../../common/utils/time.js";
import { availabilitySchema } from "./availability.js";

export const timezoneSchema = z
  .string()
  .refine(isValidTimezone, "Invalid IANA timezone (example: Asia/Tehran)");

export const updateProfileSchema = z
  .object({
    name: z.string().trim().min(1).max(80).nullable().optional(),
    timezone: timezoneSchema.optional(),
  })
  .strict();

export const updatePreferencesSchema = z
  .object({
    locale: z.enum(["fa", "en"]).optional(),
    weekStartsOn: z.number().int().min(0).max(6).optional(),
    remindersEnabled: z.boolean().optional(),
    morningBriefingEnabled: z.boolean().optional(),
    morningBriefingTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).optional(),
    eveningReviewEnabled: z.boolean().optional(),
    eveningReviewTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).optional(),
    maxDailyWorkMinutes: z.number().int().min(60).max(960).optional(),
    bufferMinutes: z.number().int().min(0).max(120).optional(),
    autoScheduleNewTasks: z.boolean().optional(),
    automationLevel: z.enum(["manual", "suggest", "auto_schedule", "auto_reschedule"]).optional(),
    shareAvailabilityWithWorkspace: z.boolean().optional(),
    availability: availabilitySchema.optional(),
  })
  .strict();

export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
export type UpdatePreferencesInput = z.infer<typeof updatePreferencesSchema>;
