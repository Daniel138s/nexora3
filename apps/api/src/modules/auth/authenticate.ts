import type { RequestHandler } from "express";
import { AppError } from "../../common/errors/app-error.js";
import { verifyAccessToken } from "./tokens.js";
import { prisma } from "../../infrastructure/prisma.js";

/** Protects a route with an active, non-revoked device session. */
export const authenticate: RequestHandler = async (req, _res, next) => {
  const header = req.get("authorization");
  const token = header?.startsWith("Bearer ") ? header.slice(7).trim() : null;

  if (!token) {
    next(AppError.unauthorized());
    return;
  }

  const claims = await verifyAccessToken(token);
  if (!claims) {
    next(AppError.unauthorized("Invalid or expired token"));
    return;
  }

  const now = new Date();
  // The EXISTS relation is indexed by userId/familyId/revokedAt/expiresAt.
  // It invalidates access tokens immediately when their device session is revoked.
  const user = await prisma.user.findFirst({
    where: {
      id: claims.userId,
      status: "active",
      authVersion: claims.authVersion,
      refreshTokens: {
        some: {
          familyId: claims.sessionFamilyId,
          revokedAt: null,
          expiresAt: { gt: now },
        },
      },
    },
    select: { id: true },
  });

  if (!user) {
    next(AppError.unauthorized("Session is no longer active"));
    return;
  }

  req.user = { id: user.id };
  next();
};
