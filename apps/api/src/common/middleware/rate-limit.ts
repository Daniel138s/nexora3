import { createHmac } from "node:crypto";
import type { Request, RequestHandler } from "express";
import { env } from "../../config/env.js";
import { prisma } from "../../infrastructure/prisma.js";

type SharedLimitOptions = {
  scope: string;
  windowMs: number;
  limit: number;
  message: string;
  identity?: (req: Request) => string;
  skip?: (req: Request) => boolean;
};

const isTest = env.NODE_ENV === "test";

function clientIdentity(req: Request): string {
  return req.ip || req.socket.remoteAddress || "unknown";
}


function accountIdentity(req: Request): string {
  const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
  return email || clientIdentity(req);
}

/**
 * PostgreSQL-backed limiter shared by every API replica. The UPSERT is atomic,
 * so concurrent requests cannot race the counter. Only a keyed HMAC digest is stored;
 * raw IP addresses and email addresses are never written to the limiter table.
 */
export function createSharedRateLimiter(options: SharedLimitOptions): RequestHandler {
  return (req, res, next) => {
    if (options.skip?.(req)) {
      next();
      return;
    }
    if (isTest) {
      next();
      return;
    }

    const identity = options.identity?.(req) ?? clientIdentity(req);
    const key = createHmac("sha256", env.JWT_ACCESS_SECRET).update(`${options.scope}:${identity}`).digest("hex");

    void prisma.$queryRaw<Array<{ hits: number; expiresAt: Date }>>`
      INSERT INTO "RateLimitBucket" ("key", "hits", "windowStartedAt", "expiresAt", "updatedAt")
      VALUES (
        ${key},
        1,
        CURRENT_TIMESTAMP,
        CURRENT_TIMESTAMP + (${options.windowMs} * INTERVAL '1 millisecond'),
        CURRENT_TIMESTAMP
      )
      ON CONFLICT ("key") DO UPDATE SET
        "hits" = CASE
          WHEN "RateLimitBucket"."expiresAt" <= CURRENT_TIMESTAMP THEN 1
          ELSE "RateLimitBucket"."hits" + 1
        END,
        "windowStartedAt" = CASE
          WHEN "RateLimitBucket"."expiresAt" <= CURRENT_TIMESTAMP THEN CURRENT_TIMESTAMP
          ELSE "RateLimitBucket"."windowStartedAt"
        END,
        "expiresAt" = CASE
          WHEN "RateLimitBucket"."expiresAt" <= CURRENT_TIMESTAMP
            THEN CURRENT_TIMESTAMP + (${options.windowMs} * INTERVAL '1 millisecond')
          ELSE "RateLimitBucket"."expiresAt"
        END,
        "updatedAt" = CURRENT_TIMESTAMP
      RETURNING "hits", "expiresAt"
    `.then((rows) => {
      const bucket = rows[0];
      if (!bucket) {
        next(new Error("Rate limit store returned no bucket"));
        return;
      }

      const remaining = Math.max(0, options.limit - bucket.hits);
      const resetSeconds = Math.max(0, Math.ceil((bucket.expiresAt.getTime() - Date.now()) / 1000));
      res.setHeader("RateLimit-Limit", String(options.limit));
      res.setHeader("RateLimit-Remaining", String(remaining));
      res.setHeader("RateLimit-Reset", String(resetSeconds));

      if (bucket.hits > options.limit) {
        res.setHeader("Retry-After", String(resetSeconds));
        res.status(429).json({
          success: false,
          error: { code: "RATE_LIMITED", message: options.message },
        });
        return;
      }

      next();
    }).catch(next);
  };
}

/** Brute-force protection shared across all API instances. */
export const authRateLimiter = createSharedRateLimiter({
  scope: "auth",
  windowMs: 15 * 60 * 1000,
  limit: env.AUTH_RATE_LIMIT_MAX,
  message: "Too many authentication attempts. Please try again later.",
  identity: clientIdentity,
});

/** Additional per-account guard prevents password spraying across IPs. */
export const authAccountRateLimiter = createSharedRateLimiter({
  scope: "auth-account",
  windowMs: 15 * 60 * 1000,
  limit: 10,
  message: "Too many attempts for this account. Please try again later.",
  identity: accountIdentity,
});

export const passwordResetRateLimiter = createSharedRateLimiter({
  scope: "password-reset",
  windowMs: 60 * 60 * 1000,
  limit: 4,
  message: "Too many password reset requests. Please try again later.",
  identity: accountIdentity,
});

export const emailActionRateLimiter = createSharedRateLimiter({
  scope: "email-action",
  windowMs: 60 * 60 * 1000,
  limit: 5,
  message: "Too many email action requests. Please try again later.",
  identity: (req) => req.user?.id ?? accountIdentity(req),
});

/** Cost control keyed per authenticated user, shared by every API replica. */
export const aiRateLimiter = createSharedRateLimiter({
  scope: "ai",
  windowMs: 60 * 60 * 1000,
  limit: env.AI_RATE_LIMIT_PER_HOUR,
  message: "AI usage limit reached. Try again later.",
  identity: (req) => req.user?.id ?? clientIdentity(req),
});


/** Broad authenticated API guard shared by all API replicas. */
export const apiRateLimiter = createSharedRateLimiter({
  scope: "api-user",
  windowMs: 15 * 60 * 1000,
  limit: env.API_RATE_LIMIT_PER_15_MIN,
  message: "Too many requests. Please slow down and try again shortly.",
  identity: (req) => req.user?.id ?? clientIdentity(req),
});

/** More restrictive shared guard for state-changing requests. */
export const apiWriteRateLimiter = createSharedRateLimiter({
  scope: "api-write-user",
  windowMs: 15 * 60 * 1000,
  limit: env.API_WRITE_RATE_LIMIT_PER_15_MIN,
  message: "Too many changes in a short period. Please try again shortly.",
  identity: (req) => req.user?.id ?? clientIdentity(req),
  skip: (req) => ["GET", "HEAD", "OPTIONS"].includes(req.method.toUpperCase()),
});

/** Extra protection for high-impact administrator operations and exports. */
export const adminRateLimiter = createSharedRateLimiter({
  scope: "admin-api",
  windowMs: 15 * 60 * 1000,
  limit: env.ADMIN_RATE_LIMIT_PER_15_MIN,
  message: "Administrator request limit reached. Please try again shortly.",
  identity: (req) => req.user?.id ?? clientIdentity(req),
});
