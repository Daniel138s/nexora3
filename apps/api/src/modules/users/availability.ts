import { z } from "zod";

const hm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Expected HH:mm");

export const availabilityWindowSchema = z
  .object({
    /** 0 = Sunday ... 6 = Saturday */
    weekday: z.number().int().min(0).max(6),
    start: hm,
    end: hm,
  })
  .refine((w) => w.start < w.end, { message: "start must be before end", path: ["end"] });

export const availabilitySchema = z.array(availabilityWindowSchema).max(50);

export type AvailabilityWindow = z.infer<typeof availabilityWindowSchema>;

/** Monday-Friday, 09:00-17:00. Users can change this in their preferences. */
export const DEFAULT_AVAILABILITY: AvailabilityWindow[] = [1, 2, 3, 4, 5].map((weekday) => ({
  weekday,
  start: "09:00",
  end: "17:00",
}));
