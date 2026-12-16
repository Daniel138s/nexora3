import type { ZodType, z } from "zod";
import { AppError } from "../errors/app-error.js";

/**
 * Validates untrusted input (body, query, params) against a Zod schema.
 * Throws a 400 AppError with per-field details when invalid.
 */
export function parse<S extends ZodType>(schema: S, data: unknown): z.output<S> {
  const result = schema.safeParse(data);

  if (!result.success) {
    throw AppError.badRequest(
      "Request validation failed",
      result.error.issues.map((issue) => ({
        field: issue.path.map(String).join(".") || "body",
        message: issue.message,
      })),
    );
  }

  return result.data;
}
