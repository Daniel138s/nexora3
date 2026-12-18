import { createHash, randomBytes } from "node:crypto";
import { AppError } from "../../common/errors/app-error.js";
import { env } from "../../config/env.js";
import { pageMeta } from "../../common/http/schemas.js";
import { prisma, type Prisma } from "../../infrastructure/prisma.js";
import { isTransactionalEmailConfigured } from "../../infrastructure/email.js";
import { encryptEmailActionToken } from "../auth/email-outbox-crypto.js";
import { canManageMembers, canManageWorkspace, getWorkspaceAccess } from "./workspace-access.js";
import type { CreateInvitationInput, CreateWorkspaceInput, UpdateWorkspaceInput } from "./workspace.schema.js";

const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function slugBase(value: string) {
  return value
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48) || "workspace";
}

function workspaceSlug(name: string) {
  return `${slugBase(name)}-${randomBytes(4).toString("hex")}`;
}

function hashInvitationToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function toJson(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value ?? null)) as Prisma.InputJsonValue;
}

/** Called in the same transaction as account registration. */
export async function createPersonalWorkspaceInTransaction(
  tx: Prisma.TransactionClient,
  user: { id: string; name: string | null; timezone: string },
) {
  const name = user.name?.trim() ? `${user.name.trim()}'s Workspace` : "Personal Workspace";
  return tx.workspace.create({
    data: {
      name,
      slug: `personal-${user.id.replaceAll("-", "")}`,
      type: "personal",
      ownerId: user.id,
      timezone: user.timezone,
      members: { create: { userId: user.id, role: "owner" } },
    },
    select: { id: true, name: true, slug: true, type: true, timezone: true },
  });
}

export async function listWorkspaces(userId: string) {
  const rows = await prisma.workspaceMember.findMany({
    where: { userId },
    orderBy: [{ workspace: { type: "asc" } }, { joinedAt: "asc" }],
    select: {
      role: true,
      joinedAt: true,
      workspace: {
        select: {
          id: true,
          name: true,
          slug: true,
          type: true,
          timezone: true,
          ownerId: true,
          updatedAt: true,
          _count: { select: { members: true, projects: true, tasks: true } },
        },
      },
    },
  });
  return rows.map(({ role, joinedAt, workspace }) => ({ ...workspace, role, joinedAt }));
}

export async function createWorkspace(userId: string, input: CreateWorkspaceInput) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { timezone: true } });
  if (!user) throw AppError.notFound("User");

  return prisma.$transaction(async (tx) => {
    const workspace = await tx.workspace.create({
      data: {
        name: input.name,
        slug: workspaceSlug(input.name),
        type: "team",
        ownerId: userId,
        timezone: input.timezone ?? user.timezone,
        members: { create: { userId, role: "owner" } },
      },
      select: {
        id: true,
        name: true,
        slug: true,
        type: true,
        timezone: true,
        ownerId: true,
        createdAt: true,
      },
    });

    await tx.workspaceActivity.create({
      data: {
        workspaceId: workspace.id,
        actorId: userId,
        action: "workspace.created",
        entityType: "workspace",
        entityId: workspace.id,
      },
    });
    return { ...workspace, role: "owner" as const, memberCount: 1 };
  });
}

export async function getWorkspace(userId: string, workspaceId: string) {
  const access = await getWorkspaceAccess(userId, workspaceId);
  const workspace = await prisma.workspace.findUnique({
    where: { id: access.id },
    select: {
      id: true,
      name: true,
      slug: true,
      type: true,
      timezone: true,
      ownerId: true,
      createdAt: true,
      updatedAt: true,
      _count: { select: { members: true, projects: true, tasks: true, documents: true } },
    },
  });
  if (!workspace) throw AppError.notFound("Workspace");
  return { ...workspace, role: access.role };
}

export async function updateWorkspace(userId: string, workspaceId: string, input: UpdateWorkspaceInput) {
  const access = await getWorkspaceAccess(userId, workspaceId);
  if (!canManageWorkspace(access.role)) throw new AppError("You do not have permission to manage this workspace", 403, { code: "WORKSPACE_FORBIDDEN" });

  return prisma.$transaction(async (tx) => {
    const updated = await tx.workspace.update({
      where: { id: workspaceId },
      data: { ...(input.name !== undefined ? { name: input.name } : {}), ...(input.timezone !== undefined ? { timezone: input.timezone } : {}) },
      select: { id: true, name: true, slug: true, type: true, timezone: true, ownerId: true, updatedAt: true },
    });
    await tx.workspaceActivity.create({
      data: {
        workspaceId,
        actorId: userId,
        action: "workspace.updated",
        entityType: "workspace",
        entityId: workspaceId,
        metadata: toJson({ fields: Object.keys(input) }),
      },
    });
    return { ...updated, role: access.role };
  });
}

export async function listMembers(userId: string, workspaceId: string) {
  await getWorkspaceAccess(userId, workspaceId);
  const rows = await prisma.workspaceMember.findMany({
    where: { workspaceId },
    orderBy: [{ role: "asc" }, { joinedAt: "asc" }],
    select: {
      role: true,
      joinedAt: true,
      user: { select: { id: true, name: true, email: true } },
    },
  });
  return rows.map(({ user, role, joinedAt }) => ({ ...user, role, joinedAt }));
}

export async function listInvitations(userId: string, workspaceId: string) {
  const access = await getWorkspaceAccess(userId, workspaceId);
  if (!canManageMembers(access.role)) throw new AppError("You cannot view workspace invitations", 403, { code: "WORKSPACE_FORBIDDEN" });
  return prisma.workspaceInvitation.findMany({
    where: { workspaceId, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: "desc" },
    select: { id: true, email: true, role: true, expiresAt: true, createdAt: true },
  });
}

export async function createInvitation(userId: string, workspaceId: string, input: CreateInvitationInput) {
  const access = await getWorkspaceAccess(userId, workspaceId);
  if (!canManageMembers(access.role)) throw new AppError("You cannot invite members to this workspace", 403, { code: "WORKSPACE_FORBIDDEN" });
  if (input.role === "admin" && access.role !== "owner") {
    throw new AppError("Only the workspace owner can invite an administrator", 403, { code: "WORKSPACE_FORBIDDEN" });
  }

  const normalizedEmail = input.email.trim().toLowerCase();
  const existingUser = await prisma.user.findUnique({ where: { email: normalizedEmail }, select: { id: true } });
  if (existingUser) {
    const existingMembership = await prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId: existingUser.id } },
      select: { userId: true },
    });
    if (existingMembership) throw AppError.conflict("This user is already a workspace member", "ALREADY_WORKSPACE_MEMBER");
  }

  const token = randomBytes(32).toString("base64url");
  const tokenHash = hashInvitationToken(token);
  const expiresAt = new Date(Date.now() + INVITATION_TTL_MS);
  const encryptedToken = isTransactionalEmailConfigured() ? encryptEmailActionToken(token) : null;

  const invitation = await prisma.$transaction(async (tx) => {
    await tx.workspaceInvitation.updateMany({
      where: { workspaceId, email: normalizedEmail, acceptedAt: null, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    const createdInvitation = await tx.workspaceInvitation.create({
      data: {
        workspaceId,
        invitedById: userId,
        email: normalizedEmail,
        role: input.role,
        tokenHash,
        expiresAt,
      },
      select: { id: true, email: true, role: true, expiresAt: true, createdAt: true },
    });
    if (encryptedToken) {
      await tx.emailOutbox.create({
        data: {
          userId,
          type: "workspace_invitation",
          recipient: normalizedEmail,
          recipientName: null,
          encryptedToken,
        },
      });
    }
    return createdInvitation;
  });

  await prisma.workspaceActivity.create({
    data: {
      workspaceId,
      actorId: userId,
      action: "workspace.invitation_created",
      entityType: "invitation",
      entityId: invitation.id,
      metadata: toJson({ email: normalizedEmail, role: input.role }),
    },
  });

  // The raw token is returned once for the UI's copy-invite-link flow. Only its
  // SHA-256 hash is stored; when transactional email is configured, an encrypted
  // token is queued in the durable outbox in the same transaction.
  return { ...invitation, token };
}

export async function acceptInvitation(userId: string, token: string) {
  const tokenHash = hashInvitationToken(token);
  const [user, invitation] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { id: true, email: true, emailVerifiedAt: true } }),
    prisma.workspaceInvitation.findUnique({
      where: { tokenHash },
      include: { workspace: { select: { id: true, name: true, slug: true, type: true, timezone: true, ownerId: true } } },
    }),
  ]);
  if (!user) throw AppError.notFound("User");
  if (!invitation || invitation.acceptedAt || invitation.revokedAt || invitation.expiresAt <= new Date()) {
    throw new AppError("This invitation is invalid or has expired", 410, { code: "INVITATION_EXPIRED" });
  }
  if (env.AUTH_REQUIRE_VERIFIED_EMAIL && !user.emailVerifiedAt) {
    throw new AppError("Verify your email address before accepting a workspace invitation", 403, { code: "EMAIL_VERIFICATION_REQUIRED" });
  }
  if (user.email.toLowerCase() !== invitation.email.toLowerCase()) {
    throw new AppError("Sign in with the email address that received this invitation", 403, { code: "INVITATION_EMAIL_MISMATCH" });
  }

  await prisma.$transaction(async (tx) => {
    const claimed = await tx.workspaceInvitation.updateMany({
      where: { id: invitation.id, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
      data: { acceptedAt: new Date() },
    });
    if (claimed.count !== 1) throw AppError.conflict("This invitation has already been used", "INVITATION_ALREADY_USED");
    await tx.workspaceMember.create({
      data: { workspaceId: invitation.workspaceId, userId, role: invitation.role },
    });
    await tx.workspaceActivity.create({
      data: {
        workspaceId: invitation.workspaceId,
        actorId: userId,
        action: "workspace.member_joined",
        entityType: "member",
        entityId: userId,
      },
    });
  });

  return { workspace: invitation.workspace, role: invitation.role };
}

export async function revokeInvitation(userId: string, workspaceId: string, invitationId: string) {
  const access = await getWorkspaceAccess(userId, workspaceId);
  if (!canManageMembers(access.role)) throw new AppError("You cannot manage invitations", 403, { code: "WORKSPACE_FORBIDDEN" });
  const result = await prisma.workspaceInvitation.updateMany({
    where: { id: invitationId, workspaceId, acceptedAt: null, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  if (result.count !== 1) throw AppError.notFound("Invitation");
  return { id: invitationId, revoked: true };
}

export async function updateMemberRole(userId: string, workspaceId: string, memberId: string, role: "admin" | "member" | "guest") {
  const access = await getWorkspaceAccess(userId, workspaceId);
  if (access.role !== "owner" && !(access.role === "admin" && role !== "admin")) {
    throw new AppError("You do not have permission to change this member's role", 403, { code: "WORKSPACE_FORBIDDEN" });
  }
  const target = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId, userId: memberId } },
    select: { role: true },
  });
  if (!target || target.role === "owner") throw AppError.notFound("Workspace member");
  if (access.role === "admin" && target.role === "admin") {
    throw new AppError("Administrators cannot change another administrator", 403, { code: "WORKSPACE_FORBIDDEN" });
  }
  const updated = await prisma.workspaceMember.update({
    where: { workspaceId_userId: { workspaceId, userId: memberId } },
    data: { role },
    select: { workspaceId: true, userId: true, role: true, joinedAt: true },
  });
  await prisma.workspaceActivity.create({
    data: { workspaceId, actorId: userId, action: "workspace.member_role_changed", entityType: "member", entityId: memberId, metadata: toJson({ from: target.role, to: role }) },
  });
  return updated;
}

export async function removeMember(userId: string, workspaceId: string, memberId: string) {
  const access = await getWorkspaceAccess(userId, workspaceId);
  const target = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId, userId: memberId } },
    select: { role: true },
  });
  if (!target) throw AppError.notFound("Workspace member");
  if (target.role === "owner") throw AppError.conflict("Transfer workspace ownership before removing the owner", "OWNER_CANNOT_LEAVE");
  if (access.role !== "owner" && memberId !== userId) {
    if (access.role !== "admin" || target.role === "admin") {
      throw new AppError("You do not have permission to remove this member", 403, { code: "WORKSPACE_FORBIDDEN" });
    }
  }
  if (access.role === "guest" || access.role === "member") {
    if (memberId !== userId) throw new AppError("You can only leave the workspace yourself", 403, { code: "WORKSPACE_FORBIDDEN" });
  }

  await prisma.$transaction(async (tx) => {
    const assignedTasks = await tx.task.findMany({ where: { workspaceId, assigneeId: memberId }, select: { id: true } });
    const assignedTaskIds = assignedTasks.map((task) => task.id);
    if (assignedTaskIds.length) {
      await tx.scheduleBlock.updateMany({ where: { workspaceId, userId: memberId, taskId: { in: assignedTaskIds }, status: "planned" }, data: { status: "cancelled", version: { increment: 1 } } });
      await tx.reminder.updateMany({ where: { userId: memberId, workspaceId, taskId: { in: assignedTaskIds }, status: "scheduled" }, data: { status: "cancelled" } });
    }
    await tx.task.updateMany({ where: { workspaceId, assigneeId: memberId }, data: { assigneeId: null, version: { increment: 1 } } });
    await tx.project.updateMany({ where: { workspaceId, ownerId: memberId }, data: { ownerId: null } });
    await tx.workspaceMember.delete({ where: { workspaceId_userId: { workspaceId, userId: memberId } } });
    await tx.workspaceActivity.create({
      data: { workspaceId, actorId: userId, action: "workspace.member_removed", entityType: "member", entityId: memberId },
    });
  });
  return { userId: memberId, removed: true };
}

export async function transferOwnership(userId: string, workspaceId: string, newOwnerId: string) {
  const access = await getWorkspaceAccess(userId, workspaceId);
  if (access.role !== "owner") throw new AppError("Only the current owner can transfer ownership", 403, { code: "WORKSPACE_FORBIDDEN" });
  if (newOwnerId === userId) throw AppError.badRequest("The selected user is already the owner");
  const target = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId, userId: newOwnerId } },
    select: { userId: true, role: true },
  });
  if (!target) throw AppError.badRequest("The new owner must already be a workspace member");

  await prisma.$transaction(async (tx) => {
    await tx.workspace.update({ where: { id: workspaceId }, data: { ownerId: newOwnerId } });
    await tx.workspaceMember.update({ where: { workspaceId_userId: { workspaceId, userId } }, data: { role: "admin" } });
    await tx.workspaceMember.update({ where: { workspaceId_userId: { workspaceId, userId: newOwnerId } }, data: { role: "owner" } });
    await tx.workspaceActivity.create({
      data: { workspaceId, actorId: userId, action: "workspace.ownership_transferred", entityType: "workspace", entityId: workspaceId, metadata: toJson({ previousOwnerId: userId, newOwnerId }) },
    });
  });
  return getWorkspace(newOwnerId, workspaceId);
}

export async function deleteWorkspace(userId: string, workspaceId: string, confirmName: string) {
  const access = await getWorkspaceAccess(userId, workspaceId);
  if (access.role !== "owner") throw new AppError("Only the workspace owner can delete a workspace", 403, { code: "WORKSPACE_FORBIDDEN" });
  if (access.type !== "team") throw AppError.conflict("Personal workspaces cannot be deleted", "PERSONAL_WORKSPACE_REQUIRED");
  if (confirmName !== access.name) throw AppError.badRequest("Workspace name confirmation does not match");
  await prisma.$transaction(async (tx) => {
    const tasks = await tx.task.findMany({ where: { workspaceId }, select: { id: true } });
    const taskIds = tasks.map((task) => task.id);
    if (taskIds.length) {
      await tx.scheduleBlock.updateMany({ where: { workspaceId, taskId: { in: taskIds }, status: "planned" }, data: { status: "cancelled", version: { increment: 1 } } });
    }
    await tx.workspace.delete({ where: { id: workspaceId } });
  });
  return { id: workspaceId, deleted: true };
}

export async function listActivity(userId: string, workspaceId: string, query: { page: number; pageSize: number }) {
  await getWorkspaceAccess(userId, workspaceId);
  const where = { workspaceId };
  const [items, total] = await prisma.$transaction([
    prisma.workspaceActivity.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      include: { actor: { select: { id: true, name: true, email: true } } },
    }),
    prisma.workspaceActivity.count({ where }),
  ]);
  return { items, meta: pageMeta(total, query) };
}

export async function listLabels(userId: string, workspaceId: string) {
  await getWorkspaceAccess(userId, workspaceId);
  return prisma.workspaceLabel.findMany({ where: { workspaceId }, orderBy: [{ name: "asc" }, { id: "asc" }] });
}

export async function createLabel(userId: string, workspaceId: string, input: { name: string; color: string }) {
  const access = await getWorkspaceAccess(userId, workspaceId);
  if (!canManageWorkspace(access.role)) throw new AppError("You cannot manage workspace labels", 403, { code: "WORKSPACE_FORBIDDEN" });
  const label = await prisma.workspaceLabel.create({ data: { workspaceId, createdById: userId, name: input.name, color: input.color } });
  await prisma.workspaceActivity.create({ data: { workspaceId, actorId: userId, action: "workspace.label_created", entityType: "label", entityId: label.id } });
  return label;
}

export async function deleteLabel(userId: string, workspaceId: string, labelId: string) {
  const access = await getWorkspaceAccess(userId, workspaceId);
  if (!canManageWorkspace(access.role)) throw new AppError("You cannot manage workspace labels", 403, { code: "WORKSPACE_FORBIDDEN" });
  const deleted = await prisma.workspaceLabel.deleteMany({ where: { id: labelId, workspaceId } });
  if (deleted.count !== 1) throw AppError.notFound("Label");
  await prisma.workspaceActivity.create({ data: { workspaceId, actorId: userId, action: "workspace.label_deleted", entityType: "label", entityId: labelId } });
  return { id: labelId, deleted: true };
}
