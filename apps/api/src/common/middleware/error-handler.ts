import type { ErrorRequestHandler } from "express";
import { AppError } from "../errors/app-error.js";
import { logger } from "../../infrastructure/logger.js";
import { Prisma } from "../../generated/prisma/client.js";

type NormalizedError = {
  status: number;
  code: string;
  message: string;
  details?: AppError["details"];
};

function normalize(error: unknown): NormalizedError {
  if (error instanceof AppError) {
    return {
      status: error.statusCode,
      code: error.code,
      message: error.message,
      ...(error.details ? { details: error.details } : {}),
    };
  }

  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2025") {
      return { status: 404, code: "NOT_FOUND", message: "Resource not found" };
    }
    if (error.code === "P2002") {
      return { status: 409, code: "CONFLICT", message: "Resource already exists" };
    }
  }

  // body-parser and similar libraries attach `status` / `type`.
  if (typeof error === "object" && error !== null && "type" in error) {
    const type = String((error as { type: unknown }).type);
    if (type === "entity.parse.failed") {
      return { status: 400, code: "INVALID_JSON", message: "Malformed JSON body" };
    }
    if (type === "entity.too.large") {
      return { status: 413, code: "PAYLOAD_TOO_LARGE", message: "Request body is too large" };
    }
  }

  return { status: 500, code: "INTERNAL_ERROR", message: "Internal server error" };
}

const errorHandler: ErrorRequestHandler = (error, req, res, _next) => {
  const normalized = normalize(error);

  if (normalized.status >= 500) {
    // Full error (with stack) goes to logs only, never to the client.
    logger.error({ err: error, requestId: req.id }, "Unhandled error");
  }

  res.status(normalized.status).json({
    success: false,
    error: {
      code: normalized.code,
      message: normalized.message,
      ...(normalized.details ? { details: normalized.details } : {}),
      requestId: req.id,
    },
  });
};

export default errorHandler;
