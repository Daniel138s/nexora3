import { createHash, randomBytes } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import { env } from "../../config/env.js";

const ISSUER = "nexora";
const AUDIENCE = "nexora-api";
const secret = new TextEncoder().encode(env.JWT_ACCESS_SECRET);
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type AccessTokenClaims = {
  userId: string;
  sessionFamilyId: string;
  authVersion: number;
};

/**
 * Access tokens are bound to one refresh-token family and the account authVersion.
 * This enables immediate server-side invalidation after logout, device revocation,
 * password changes/resets, and account-wide session revocation.
 */
export async function signAccessToken(
  userId: string,
  sessionFamilyId: string,
  authVersion: number,
): Promise<string> {
  return new SignJWT({ sid: sessionFamilyId, ver: authVersion })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${env.ACCESS_TOKEN_TTL_MINUTES}m`)
    .sign(secret);
}

/** Returns validated identity/session claims, or null for any invalid token. */
export async function verifyAccessToken(token: string): Promise<AccessTokenClaims | null> {
  try {
    const { payload } = await jwtVerify(token, secret, {
      algorithms: ["HS256"],
      issuer: ISSUER,
      audience: AUDIENCE,
    });
    if (
      typeof payload.sub !== "string" ||
      typeof payload.sid !== "string" ||
      !UUID_PATTERN.test(payload.sid) ||
      typeof payload.ver !== "number" ||
      !Number.isSafeInteger(payload.ver) ||
      payload.ver < 0
    ) return null;

    return { userId: payload.sub, sessionFamilyId: payload.sid, authVersion: payload.ver };
  } catch {
    return null;
  }
}

/** Opaque, high-entropy refresh token. Only its hash is stored in the DB. */
export function generateRefreshToken(): string {
  return randomBytes(48).toString("base64url");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
