import type { Request } from "express";
import { AppError } from "../errors/app-error.js";

/** Returns the authenticated user's id, or throws 401. */
export function requireUserId(req: Request): string {
  if (!req.user) {
    throw AppError.unauthorized();
  }
  return req.user.id;
}
