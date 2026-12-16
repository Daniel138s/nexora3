import { z } from "zod";
import { instantSchema, paginationQuerySchema } from "../../common/http/schemas.js";

export const calendarProviderSchema = z.enum(["google", "microsoft"]);
export const calendarConnectionIdSchema = z.object({ connectionId: z.uuid() });
export const calendarEventIdSchema = z.object({ connectionId: z.uuid(), eventId: z.uuid() });

export const calendarCallbackQuerySchema = z.object({
  state: z.string().min(20).max(200).optional(),
  code: z.string().min(1).max(4096).optional(),
  error: z.string().max(200).optional(),
});

export const calendarEventRangeSchema = paginationQuerySchema.extend({
  from: instantSchema,
  to: instantSchema,
}).refine((value) => value.from < value.to, { message: "from must be earlier than to", path: ["to"] });

export const createExternalCalendarEventSchema = z.object({
  title: z.string().trim().min(1).max(500),
  description: z.string().trim().max(10000).optional(),
  location: z.string().trim().max(1000).optional(),
  startAt: instantSchema,
  endAt: instantSchema,
  isAllDay: z.boolean().default(false),
}).strict().refine((value) => value.startAt < value.endAt, { message: "startAt must be earlier than endAt", path: ["endAt"] });

export const updateExternalCalendarEventSchema = z.object({
  title: z.string().trim().min(1).max(500),
  description: z.string().trim().max(10000).nullable(),
  location: z.string().trim().max(1000).nullable(),
  startAt: instantSchema,
  endAt: instantSchema,
  isAllDay: z.boolean(),
}).partial().strict().refine((value) => Object.keys(value).length > 0, { message: "At least one field is required" })
  .refine((value) => !value.startAt || !value.endAt || value.startAt < value.endAt, { message: "startAt must be earlier than endAt", path: ["endAt"] });

export type CalendarProviderName = z.infer<typeof calendarProviderSchema>;
export type CalendarEventInput = z.infer<typeof createExternalCalendarEventSchema>;
export type CalendarEventPatch = z.infer<typeof updateExternalCalendarEventSchema>;
