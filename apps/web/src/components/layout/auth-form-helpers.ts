import { ApiError } from "@/lib/api/client";

export type FormError = { message: string; fields: Record<string, string> };

/** Turns an API error into a form-level message plus per-field messages. */
export function readFormError(error: unknown): FormError {
  if (!(error instanceof ApiError)) {
    return { message: "Could not reach the server. Check your connection and try again.", fields: {} };
  }
  const fields: Record<string, string> = {};
  for (const detail of error.details ?? []) fields[detail.field] ??= detail.message;
  const hasFields = Object.keys(fields).length > 0;
  return { message: hasFields ? "Please check the highlighted fields." : error.message, fields };
}
