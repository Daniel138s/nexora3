import type { RequestHandler } from "express";
import { AppError } from "../errors/app-error.js";

/**
 * CSRF defence for cookie-authenticated endpoints (refresh / logout).
 * A custom header cannot be sent cross-site without a CORS preflight,
 * which our strict origin allow-list rejects.
 */
export const requireClientHeader: RequestHandler = (req, _res, next) => {
  if (req.get("x-nexora-client") !== "web") {
    next(new AppError("Missing client header", 403, { code: "CSRF_REJECTED" }));
    return;
  }
  next();
};
