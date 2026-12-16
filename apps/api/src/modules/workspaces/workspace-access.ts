import { AppError } from "../../common/errors/app-error.js";
import { prisma } from "../../infrastructure/prisma.js";

export type WorkspaceAccess = {
  id: string;
  ownerId: string;
  type: "personal" | "team";
  role: "owner" | "admin" | "member" | "guest";
  name: string;
  timezone: string;
};

/** Resolve a workspace only through an active membership. Never trust a client-supplied workspace ID alone. */
export async function getWorkspaceAccess(userId: string, workspaceId?: string): Promise<WorkspaceAccess> {
  const membership = await prisma.workspaceMember.findFirst({
    where: workspaceId
      ? { userId, workspaceId }
      : { userId, workspace: { type: "personal", ownerId: userId } },
    select: {
      role: true,
      workspace: { select: { id: true, ownerId: true, type: true, name: true, timezone: true } },
    },
  });

  if (!membership) throw AppError.notFound("Workspace");
  return {
    id: membership.workspace.id,
    ownerId: membership.workspace.ownerId,
    type: membership.workspace.type,
    role: membership.role,
    name: membership.workspace.name,
    timezone: membership.workspace.timezone,
  };
}

export async function getPersonalWorkspaceId(userId: string): Promise<string> {
  const access = await getWorkspaceAccess(userId);
  return access.id;
}

export function canManageWorkspace(role: WorkspaceAccess["role"]): boolean {
  return role === "owner" || role === "admin";
}

export function canManageMembers(role: WorkspaceAccess["role"]): boolean {
  return role === "owner" || role === "admin";
}
