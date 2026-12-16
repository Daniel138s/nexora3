import { randomUUID } from "node:crypto";
import { env } from "../../config/env.js";
import { AppError } from "../../common/errors/app-error.js";
import { recordAudit } from "../../common/utils/audit.js";
import { prisma, Prisma } from "../../infrastructure/prisma.js";
import { toPublicUser } from "../users/user.service.js";
import { DEFAULT_AVAILABILITY } from "../users/availability.js";
import { DUMMY_HASH_PROMISE, hashPassword, verifyPassword } from "./password.js";
import { generateRefreshToken, hashToken, signAccessToken } from "./tokens.js";
import { sendRegistrationVerification } from "./auth-security.service.js";
import type { LoginInput, RegisterInput } from "./auth.schema.js";
import { createPersonalWorkspaceInTransaction } from "../workspaces/workspace.service.js";

export type Session = {
  user: ReturnType<typeof toPublicUser>;
  accessToken: string;
  refreshToken: string;
  refreshExpiresAt: Date;
};

const INVALID_CREDENTIALS = "Invalid email or password";

async function createSession(
  user: Parameters<typeof toPublicUser>[0] & { authVersion: number },
  options: { familyId?: string; userAgent?: string | undefined } = {},
): Promise<Session> {
  const refreshToken = generateRefreshToken();
  const refreshExpiresAt = new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 86_400_000);
  const familyId = options.familyId ?? randomUUID();

  await prisma.refreshToken.create({
    data: {
      userId: user.id,
      familyId,
      tokenHash: hashToken(refreshToken),
      expiresAt: refreshExpiresAt,
      ...(options.userAgent ? { userAgent: options.userAgent.slice(0, 255) } : {}),
    },
  });

  return {
    user: toPublicUser(user),
    accessToken: await signAccessToken(user.id, familyId, user.authVersion),
    refreshToken,
    refreshExpiresAt,
  };
}

export type RegistrationResult = {
  user: ReturnType<typeof toPublicUser>;
  session: Session | null;
  verificationRequired: boolean;
};

export async function register(input: RegisterInput, userAgent?: string): Promise<RegistrationResult> {
  const passwordHash = await hashPassword(input.password);

  try {
    const user = await prisma.$transaction(async (tx) => {
      const createdUser = await tx.user.create({
        data: {
          email: input.email,
          passwordHash,
          ...(input.name ? { name: input.name } : {}),
          ...(input.timezone ? { timezone: input.timezone } : {}),
          preferences: { create: { availability: DEFAULT_AVAILABILITY } },
        },
      });
      const freePlan = await tx.plan.findUnique({ where: { code: "free" }, select: { id: true } });
      if (!freePlan) throw new AppError("Default free plan is not configured", 503, { code: "BILLING_NOT_CONFIGURED" });
      await tx.subscription.create({ data: { userId: createdUser.id, planId: freePlan.id, status: "active", provider: "system" } });
      await createPersonalWorkspaceInTransaction(tx, {
        id: createdUser.id,
        name: createdUser.name,
        timezone: createdUser.timezone,
      });
      return createdUser;
    });
    await recordAudit({ userId: user.id, action: "auth.register", entity: "User", entityId: user.id });
    await sendRegistrationVerification({ id: user.id, email: user.email, name: user.name });

    if (env.AUTH_REQUIRE_VERIFIED_EMAIL) {
      return { user: toPublicUser(user), session: null, verificationRequired: true };
    }

    const session = await createSession(user, { userAgent });
    return { user: session.user, session, verificationRequired: false };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw AppError.conflict("An account with this email already exists", "EMAIL_TAKEN");
    }
    throw error;
  }
}

export async function login(input: LoginInput, userAgent?: string): Promise<Session> {
  const user = await prisma.user.findUnique({ where: { email: input.email } });

  // Always run a hash comparison, even for unknown emails (timing safety).
  const hash = user?.passwordHash ?? (await DUMMY_HASH_PROMISE);
  const valid = await verifyPassword(input.password, hash);

  if (!user || !valid) {
    await recordAudit({ userId: user?.id ?? null, action: "auth.login_failed" });
    throw AppError.unauthorized(INVALID_CREDENTIALS);
  }

  if (user.status !== "active") {
    throw new AppError("This account is suspended", 403, { code: "ACCOUNT_SUSPENDED" });
  }

  if (env.AUTH_REQUIRE_VERIFIED_EMAIL && !user.emailVerifiedAt) {
    await recordAudit({ userId: user.id, action: "auth.login_unverified_email" });
    throw new AppError("Verify your email address before signing in", 403, { code: "EMAIL_NOT_VERIFIED" });
  }

  await recordAudit({ userId: user.id, action: "auth.login" });
  return createSession(user, { userAgent });
}

/**
 * Rotates a refresh token. Each token is single-use: presenting an already
 * rotated token means it was stolen or replayed, so the whole token family
 * (every session descended from that login) is revoked.
 */
export async function refresh(rawToken: string | undefined, userAgent?: string): Promise<Session> {
  if (!rawToken) throw AppError.unauthorized("Missing refresh token");

  const record = await prisma.refreshToken.findUnique({
    where: { tokenHash: hashToken(rawToken) },
    include: { user: true },
  });

  if (!record) throw AppError.unauthorized("Invalid refresh token");

  if (record.user.status !== "active") {
    await revokeFamily(record.familyId);
    throw new AppError("This account is suspended", 403, { code: "ACCOUNT_SUSPENDED" });
  }

  if (record.revokedAt) {
    if (record.replacedById) {
      await revokeFamily(record.familyId);
      await recordAudit({
        userId: record.userId,
        action: "auth.refresh_reuse_detected",
        entity: "RefreshToken",
        entityId: record.id,
      });
    }
    throw AppError.unauthorized("Refresh token is no longer valid");
  }

  if (record.expiresAt <= new Date()) {
    throw AppError.unauthorized("Refresh token expired");
  }

  if (env.AUTH_REQUIRE_VERIFIED_EMAIL && !record.user.emailVerifiedAt) {
    await revokeFamily(record.familyId);
    await recordAudit({ userId: record.userId, action: "auth.refresh_blocked_unverified_email" });
    throw new AppError("Verify your email address before continuing", 403, { code: "EMAIL_NOT_VERIFIED" });
  }

  // Prepare secrets before entering the transaction. The database rotation itself
  // is atomic: either the old token is revoked AND its replacement is linked, or
  // neither change is committed. This closes the crash window between those writes.
  const nextRawToken = generateRefreshToken();
  const nextExpiresAt = new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 86_400_000);
  const nextAccessToken = await signAccessToken(record.userId, record.familyId, record.user.authVersion);
  const now = new Date();

  const rotation = await prisma.$transaction(async (tx) => {
    // PostgreSQL serializes competing updates to this row. The predicate is
    // re-evaluated after a concurrent transaction commits, so only one caller wins.
    const claimed = await tx.refreshToken.updateMany({
      where: { id: record.id, revokedAt: null, expiresAt: { gt: now } },
      data: { revokedAt: now },
    });

    if (claimed.count !== 1) return null;

    const next = await tx.refreshToken.create({
      data: {
        userId: record.userId,
        familyId: record.familyId,
        tokenHash: hashToken(nextRawToken),
        expiresAt: nextExpiresAt,
        ...(userAgent ? { userAgent: userAgent.slice(0, 255) } : {}),
      },
      select: { id: true },
    });

    await tx.refreshToken.update({
      where: { id: record.id },
      data: { replacedById: next.id },
    });

    return next;
  });

  if (!rotation) {
    // Distinguish a true replay from a token revoked by logout/password change.
    // A replacement link is written in the same transaction as revocation, so it
    // is a reliable replay indicator rather than a transient intermediate state.
    const current = await prisma.refreshToken.findUnique({
      where: { id: record.id },
      select: { revokedAt: true, replacedById: true, expiresAt: true },
    });

    if (current?.replacedById) {
      await revokeFamily(record.familyId);
      await recordAudit({
        userId: record.userId,
        action: "auth.refresh_reuse_detected",
        entity: "RefreshToken",
        entityId: record.id,
      });
    }

    throw AppError.unauthorized("Refresh token is no longer valid");
  }

  return {
    user: toPublicUser(record.user),
    accessToken: nextAccessToken,
    refreshToken: nextRawToken,
    refreshExpiresAt: nextExpiresAt,
  };
}

async function revokeFamily(familyId: string) {
  await prisma.refreshToken.updateMany({
    where: { familyId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export async function logout(rawToken: string | undefined): Promise<void> {
  if (!rawToken) return;
  const record = await prisma.refreshToken.findUnique({ where: { tokenHash: hashToken(rawToken) } });
  if (record) {
    await revokeFamily(record.familyId);
    await recordAudit({ userId: record.userId, action: "auth.logout" });
  }
}

export async function logoutAll(userId: string): Promise<void> {
  const now = new Date();
  await prisma.$transaction([
    prisma.user.update({ where: { id: userId }, data: { authVersion: { increment: 1 } } }),
    prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: now },
    }),
  ]);
  await recordAudit({ userId, action: "auth.logout_all" });
}

async function requireCorrectPassword(userId: string, password: string) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw AppError.notFound("User");

  if (!(await verifyPassword(password, user.passwordHash))) {
    throw new AppError("Current password is incorrect", 403, { code: "WRONG_PASSWORD" });
  }
  return user;
}

export async function changePassword(
  userId: string,
  currentPassword: string,
  newPassword: string,
  userAgent?: string,
): Promise<Session> {
  await requireCorrectPassword(userId, currentPassword);
  const passwordHash = await hashPassword(newPassword);

  const updatedUser = await prisma.$transaction(async (tx) => {
    const updated = await tx.user.update({
      where: { id: userId },
      data: { passwordHash, authVersion: { increment: 1 } },
    });
    await tx.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return updated;
  });
  await recordAudit({ userId, action: "auth.password_changed" });

  // Sign the current device back in using the incremented account authVersion.
  return createSession(updatedUser, { userAgent });
}

export async function deleteAccount(userId: string, password: string): Promise<void> {
  await requireCorrectPassword(userId, password);
  const ownedTeamWorkspaces = await prisma.workspace.findMany({
    where: { ownerId: userId, type: "team" },
    select: { id: true, name: true },
    take: 5,
  });
  if (ownedTeamWorkspaces.length > 0) {
    throw AppError.conflict(
      "Transfer ownership of your team workspaces before deleting your account.",
      "WORKSPACE_OWNERSHIP_REQUIRED",
    );
  }
  await recordAudit({ userId, action: "user.deleted", entity: "User", entityId: userId });
  await prisma.user.delete({ where: { id: userId } });
}
