import type { RequestHandler } from "express";
import { AppError } from "../../common/errors/app-error.js";
import { requireUserId } from "../../common/http/auth-user.js";
import { prisma } from "../../infrastructure/prisma.js";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Resolves the selected workspace from X-Workspace-Id; old clients fall back to the user's personal workspace. */
export const resolveWorkspaceContext: RequestHandler = async (req, _res, next) => {
  const userId = requireUserId(req);
  const requestedWorkspaceId = req.get("x-workspace-id")?.trim();

  if (requestedWorkspaceId && !UUID_PATTERN.test(requestedWorkspaceId)) {
    throw AppError.badRequest("X-Workspace-Id must be a valid UUID");
  }

  const membership = await prisma.workspaceMember.findFirst({
    where: requestedWorkspaceId
      ? { userId, workspaceId: requestedWorkspaceId }
      : { userId, workspace: { type: "personal", ownerId: userId } },
    select: {
      role: true,
      workspace: { select: { id: true, ownerId: true, type: true, name: true, timezone: true } },
    },
  });

  if (!membership) throw AppError.notFound("Workspace");
  req.workspace = {
    id: membership.workspace.id,
    ownerId: membership.workspace.ownerId,
    type: membership.workspace.type,
    role: membership.role,
    name: membership.workspace.name,
    timezone: membership.workspace.timezone,
  };
  next();
};

export function requireWorkspace(req: Express.Request) {
  if (!req.workspace) throw AppError.notFound("Workspace");
  return req.workspace;
}
