import { randomBytes } from "node:crypto";
import { env } from "../../config/env.js";
import { AppError } from "../../common/errors/app-error.js";
import { recordAudit } from "../../common/utils/audit.js";
import { logger } from "../../infrastructure/logger.js";
import { prisma } from "../../infrastructure/prisma.js";
import { isTransactionalEmailConfigured } from "../../infrastructure/email.js";
import { encryptEmailActionToken } from "./email-outbox-crypto.js";
import { hashPassword } from "./password.js";
import { hashToken } from "./tokens.js";

const GENERIC_RESET_MESSAGE = "If an account matches this email, password reset instructions will be sent.";
const GENERIC_VERIFICATION_MESSAGE = "If the account is eligible, verification instructions will be sent.";

async function enqueueActionEmail(input: {
  userId: string;
  email: string;
  name: string | null;
  type: "verify_email" | "reset_password";
}): Promise<boolean> {
  if (!isTransactionalEmailConfigured()) return false;

  const rawToken = randomBytes(32).toString("base64url");
  const encryptedToken = encryptEmailActionToken(rawToken);
  const now = new Date();
  const ttlMinutes = input.type === "verify_email"
    ? env.EMAIL_VERIFICATION_TTL_MINUTES
    : env.PASSWORD_RESET_TTL_MINUTES;

  await prisma.$transaction(async (tx) => {
    const lockedUsers = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "User" WHERE "id" = ${input.userId}::uuid FOR UPDATE
    `;
    if (lockedUsers.length === 0) throw AppError.notFound("User");

    await tx.emailActionToken.updateMany({
      where: { userId: input.userId, type: input.type, consumedAt: null },
      data: { consumedAt: now },
    });
    await tx.emailOutbox.updateMany({
      where: { userId: input.userId, type: input.type, status: "pending" },
      data: { status: "cancelled", encryptedToken: null, lastError: "SUPERSEDED_BY_NEWER_ACTION" },
    });
    await tx.emailActionToken.create({
      data: {
        userId: input.userId,
        type: input.type,
        tokenHash: hashToken(rawToken),
        expiresAt: new Date(now.getTime() + ttlMinutes * 60_000),
      },
    });
    await tx.emailOutbox.create({
      data: {
        userId: input.userId,
        type: input.type,
        recipient: input.email,
        recipientName: input.name?.slice(0, 160) ?? null,
        encryptedToken,
      },
    });
  });

  await recordAudit({
    userId: input.userId,
    action: input.type === "verify_email" ? "auth.email_verification_queued" : "auth.password_reset_queued",
  });
  return true;
}

export async function sendRegistrationVerification(user: { id: string; email: string; name: string | null }): Promise<void> {
  try {
    await enqueueActionEmail({ userId: user.id, email: user.email, name: user.name, type: "verify_email" });
  } catch {
    await recordAudit({ userId: user.id, action: "auth.email_outbox_enqueue_failed", metadata: { kind: "verify_email" } });
  }
}

export async function resendEmailVerification(email: string): Promise<{ message: string }> {
  const user = await prisma.user.findUnique({
    where: { email },
    select: { id: true, email: true, name: true, emailVerifiedAt: true },
  });
  if (user && !user.emailVerifiedAt) {
    try {
      await enqueueActionEmail({ userId: user.id, email: user.email, name: user.name, type: "verify_email" });
    } catch (error) {
      logger.error({ userId: user.id, errorType: error instanceof Error ? error.name : typeof error }, "Failed to enqueue email verification resend");
    }
  }
  return { message: GENERIC_VERIFICATION_MESSAGE };
}

export async function verifyEmail(rawToken: string): Promise<void> {
  const now = new Date();
  const tokenHash = hashToken(rawToken);
  const token = await prisma.emailActionToken.findUnique({
    where: { tokenHash },
    select: { id: true, userId: true, type: true, expiresAt: true, consumedAt: true },
  });

  if (!token || token.type !== "verify_email" || token.consumedAt || token.expiresAt <= now) {
    throw AppError.badRequest("Verification link is invalid or has expired");
  }

  await prisma.$transaction(async (tx) => {
    const claimed = await tx.emailActionToken.updateMany({
      where: { id: token.id, type: "verify_email", consumedAt: null, expiresAt: { gt: now } },
      data: { consumedAt: now },
    });
    if (claimed.count !== 1) throw AppError.badRequest("Verification link is invalid or has expired");
    await tx.user.update({ where: { id: token.userId }, data: { emailVerifiedAt: now } });
  });

  await recordAudit({ userId: token.userId, action: "auth.email_verified" });
}

export async function requestPasswordReset(email: string): Promise<{ message: string }> {
  const user = await prisma.user.findUnique({
    where: { email },
    select: { id: true, email: true, name: true },
  });

  if (user) {
    try {
      await enqueueActionEmail({ userId: user.id, email: user.email, name: user.name, type: "reset_password" });
    } catch (error) {
      logger.error({ userId: user.id, errorType: error instanceof Error ? error.name : typeof error }, "Failed to enqueue password reset email");
    }
  }
  return { message: GENERIC_RESET_MESSAGE };
}

export async function resetPassword(rawToken: string, newPassword: string): Promise<void> {
  const now = new Date();
  const token = await prisma.emailActionToken.findUnique({
    where: { tokenHash: hashToken(rawToken) },
    select: { id: true, userId: true, type: true, expiresAt: true, consumedAt: true },
  });

  if (!token || token.type !== "reset_password" || token.consumedAt || token.expiresAt <= now) {
    throw AppError.badRequest("Password reset link is invalid or has expired");
  }

  const passwordHash = await hashPassword(newPassword);

  await prisma.$transaction(async (tx) => {
    const claimed = await tx.emailActionToken.updateMany({
      where: { id: token.id, type: "reset_password", consumedAt: null, expiresAt: { gt: now } },
      data: { consumedAt: now },
    });
    if (claimed.count !== 1) throw AppError.badRequest("Password reset link is invalid or has expired");

    await tx.user.update({ where: { id: token.userId }, data: { passwordHash, authVersion: { increment: 1 } } });
    await tx.refreshToken.updateMany({
      where: { userId: token.userId, revokedAt: null },
      data: { revokedAt: now },
    });
    await tx.emailActionToken.updateMany({
      where: { userId: token.userId, type: "reset_password", consumedAt: null },
      data: { consumedAt: now },
    });
  });

  await recordAudit({ userId: token.userId, action: "auth.password_reset_completed" });
}

export type DeviceSession = {
  id: string;
  userAgent: string | null;
  createdAt: Date;
  lastRefreshedAt: Date;
  expiresAt: Date;
  isCurrent: boolean;
};

export async function listDeviceSessions(userId: string, currentRefreshToken?: string): Promise<DeviceSession[]> {
  const now = new Date();
  const [active, firstSeen, current] = await Promise.all([
    prisma.refreshToken.findMany({
      where: { userId, revokedAt: null, expiresAt: { gt: now } },
      orderBy: { createdAt: "desc" },
      select: { familyId: true, userAgent: true, createdAt: true, expiresAt: true },
    }),
    prisma.refreshToken.groupBy({
      by: ["familyId"],
      where: { userId },
      _min: { createdAt: true },
    }),
    currentRefreshToken
      ? prisma.refreshToken.findUnique({
          where: { tokenHash: hashToken(currentRefreshToken) },
          select: { userId: true, familyId: true },
        })
      : Promise.resolve(null),
  ]);

  const createdByFamily = new Map<string, Date>(firstSeen.map((row): [string, Date] => [row.familyId, row._min.createdAt ?? now]));
  const seenFamilies = new Set<string>();
  return active.flatMap((session) => {
    if (seenFamilies.has(session.familyId)) return [];
    seenFamilies.add(session.familyId);
    return [{
      id: session.familyId,
      userAgent: session.userAgent,
      createdAt: createdByFamily.get(session.familyId) ?? session.createdAt,
      lastRefreshedAt: session.createdAt,
      expiresAt: session.expiresAt,
      isCurrent: current?.userId === userId && current.familyId === session.familyId,
    }];
  });
}

export async function revokeDeviceSession(userId: string, familyId: string, currentRefreshToken?: string): Promise<boolean> {
  const current = currentRefreshToken
    ? await prisma.refreshToken.findUnique({
        where: { tokenHash: hashToken(currentRefreshToken) },
        select: { userId: true, familyId: true },
      })
    : null;

  const result = await prisma.refreshToken.updateMany({
    where: { userId, familyId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  if (result.count === 0) throw AppError.notFound("Session");

  await recordAudit({ userId, action: "auth.session_revoked", entity: "RefreshToken", entityId: familyId });
  return current?.userId === userId && current.familyId === familyId;
}

export async function pruneExpiredAuthTokens(now = new Date()): Promise<number> {
  return prisma.emailActionToken.deleteMany({ where: { expiresAt: { lt: now } } }).then((result) => result.count);
}
