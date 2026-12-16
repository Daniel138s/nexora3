import { z } from "zod";

export const idParamSchema = z.object({ id: z.uuid() });

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export type Pagination = z.infer<typeof paginationQuerySchema>;

export function pageMeta(total: number, { page, pageSize }: Pagination) {
  return {
    page,
    pageSize,
    total,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  };
}

/** Calendar date in YYYY-MM-DD form, validated for real-world existence. */
export const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Expected YYYY-MM-DD")
  .refine((value) => {
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
  }, "Invalid calendar date");

/** Instant in time (ISO 8601 with offset), normalised to a Date. */
export const instantSchema = z.iso.datetime({ offset: true }).transform((v) => new Date(v));

/** Query-string booleans: "true" / "false". */
export const queryBoolean = z.enum(["true", "false"]).transform((v) => v === "true");
