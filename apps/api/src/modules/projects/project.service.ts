import { AppError } from "../../common/errors/app-error.js";
import { pageMeta } from "../../common/http/schemas.js";
import { lockUserMutation } from "../../common/utils/lock-user.js";
import { assertPlanCapacity } from "../billing/entitlements.js";
import { getWorkspaceAccess } from "../workspaces/workspace-access.js";
import { prisma, type Prisma } from "../../infrastructure/prisma.js";
import type { CreateProjectInput, ListProjectsQuery, UpdateProjectInput } from "./project.schema.js";
import { enqueueWorkspaceEvent } from "../workflows/workspace-events.js";

function assertCanWrite(role: "owner" | "admin" | "member" | "guest") {
  if (role === "guest") throw new AppError("Guests have read-only access to projects", 403, { code: "WORKSPACE_FORBIDDEN" });
}

function activityJson(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value ?? null)) as Prisma.InputJsonValue;
}

export async function createProject(userId: string, input: CreateProjectInput, requestedWorkspaceId?: string) {
  const workspace = await getWorkspaceAccess(userId, requestedWorkspaceId);
  assertCanWrite(workspace.role);
  const ownerId = input.ownerId ?? userId;
  const ownerMembership = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId: workspace.id, userId: ownerId } },
    select: { userId: true },
  });
  if (!ownerMembership) throw AppError.badRequest("ownerId must reference a member of the selected workspace");
  return prisma.$transaction(async (tx) => {
    await lockUserMutation(tx, workspace.ownerId);
    const activeCount = await tx.project.count({ where: { workspace: { ownerId: workspace.ownerId }, status: "active" } });
    await assertPlanCapacity(tx, workspace.ownerId, "activeProjects", activeCount);

    const project = await tx.project.create({
      data: {
        workspaceId: workspace.id,
        userId,
        ownerId,
        name: input.name,
        status: "active",
        priority: input.priority,
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.color !== undefined ? { color: input.color } : {}),
        ...(input.startAt !== undefined ? { startAt: input.startAt } : {}),
        ...(input.dueAt !== undefined ? { dueAt: input.dueAt } : {}),
        ...(input.position !== undefined ? { position: input.position } : {}),
      },
      include: { owner: { select: { id: true, name: true, email: true } }, _count: { select: { tasks: true } } },
    });
    await tx.workspaceActivity.create({
      data: {
        workspaceId: workspace.id,
        actorId: userId,
        action: "project.created",
        entityType: "project",
        entityId: project.id,
        metadata: activityJson({ name: project.name }),
      },
    });
    await enqueueWorkspaceEvent(tx, {
      workspaceId: workspace.id, actorId: userId, eventType: "project.created", entityType: "project", entityId: project.id,
      payload: { projectId: project.id, name: project.name, status: project.status, priority: project.priority, dueAt: project.dueAt?.toISOString() ?? null, source: "api", workflowDepth: 0 },
    });
    return project;
  });
}

export async function listProjects(userId: string, query: ListProjectsQuery, requestedWorkspaceId?: string) {
  const workspace = await getWorkspaceAccess(userId, requestedWorkspaceId);
  const where: Prisma.ProjectWhereInput = {
    workspaceId: workspace.id,
    ...(query.status ? { status: query.status } : {}),
    ...(query.priority ? { priority: query.priority } : {}),
    ...(query.q ? { name: { contains: query.q, mode: "insensitive" } } : {}),
  };

  const [items, total] = await prisma.$transaction([
    prisma.project.findMany({
      where,
      orderBy: [{ position: "asc" }, { updatedAt: "desc" }, { id: "asc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      include: { owner: { select: { id: true, name: true, email: true } }, _count: { select: { tasks: true } } },
    }),
    prisma.project.count({ where }),
  ]);
  return { items, meta: pageMeta(total, query) };
}

export async function getProject(userId: string, id: string, requestedWorkspaceId?: string) {
  const workspace = await getWorkspaceAccess(userId, requestedWorkspaceId);
  const project = await prisma.project.findFirst({
    where: { id, workspaceId: workspace.id },
    include: {
      owner: { select: { id: true, name: true, email: true } },
      _count: { select: { tasks: true } },
      tasks: {
        where: { parentTaskId: null },
        orderBy: [{ position: "asc" }, { createdAt: "asc" }],
        take: 100,
        select: { id: true, title: true, status: true, priority: true, dueAt: true, assigneeId: true, position: true, assignee: { select: { id: true, name: true } } },
      },
    },
  });
  if (!project) throw AppError.notFound("Project");
  return project;
}

export async function updateProject(userId: string, id: string, input: UpdateProjectInput, requestedWorkspaceId?: string) {
  const workspace = await getWorkspaceAccess(userId, requestedWorkspaceId);
  assertCanWrite(workspace.role);
  const existing = await prisma.project.findFirst({ where: { id, workspaceId: workspace.id } });
  if (!existing) throw AppError.notFound("Project");

  const data: Prisma.ProjectUpdateManyMutationInput = {};
  if (input.name !== undefined) data.name = input.name;
  if (input.description !== undefined) data.description = input.description;
  if (input.ownerId !== undefined) {
    if (input.ownerId !== null) {
      const member = await prisma.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId: workspace.id, userId: input.ownerId } }, select: { userId: true } });
      if (!member) throw AppError.badRequest("ownerId must reference a member of the selected workspace");
    }

  }
  if (input.status !== undefined) data.status = input.status;
  if (input.priority !== undefined) data.priority = input.priority;
  if (input.color !== undefined) data.color = input.color;
  if (input.startAt !== undefined) data.startAt = input.startAt;
  if (input.dueAt !== undefined) data.dueAt = input.dueAt;
  if (input.position !== undefined) data.position = input.position;

  return prisma.$transaction(async (tx) => {
    if (input.status === "active" && existing.status !== "active") {
      await lockUserMutation(tx, workspace.ownerId);
      const activeCount = await tx.project.count({ where: { workspace: { ownerId: workspace.ownerId }, status: "active" } });
      await assertPlanCapacity(tx, workspace.ownerId, "activeProjects", activeCount);
    }
    const changed = await tx.project.updateMany({ where: { id, workspaceId: workspace.id }, data });
    if (changed.count !== 1) throw AppError.notFound("Project");
    if (input.ownerId !== undefined) {
      await tx.project.update({
        where: { id },
        data: { owner: input.ownerId === null ? { disconnect: true } : { connect: { id: input.ownerId } } },
      });
    }
    const project = await tx.project.findFirstOrThrow({
      where: { id, workspaceId: workspace.id },
      include: { owner: { select: { id: true, name: true, email: true } }, _count: { select: { tasks: true } } },
    });
    await tx.workspaceActivity.create({
      data: {
        workspaceId: workspace.id,
        actorId: userId,
        action: "project.updated",
        entityType: "project",
        entityId: id,
        metadata: activityJson({ fields: Object.keys(input) }),
      },
    });
    await enqueueWorkspaceEvent(tx, {
      workspaceId: workspace.id, actorId: userId, eventType: "project.updated", entityType: "project", entityId: id,
      payload: { projectId: project.id, name: project.name, status: project.status, priority: project.priority, dueAt: project.dueAt?.toISOString() ?? null, source: "api", workflowDepth: 0 },
    });
    return project;
  });
}

/** Deleting a project keeps its tasks; the FK sets projectId to null. */
export async function deleteProject(userId: string, id: string, requestedWorkspaceId?: string) {
  const workspace = await getWorkspaceAccess(userId, requestedWorkspaceId);
  assertCanWrite(workspace.role);
  const deleted = await prisma.$transaction(async (tx) => {
    const result = await tx.project.deleteMany({ where: { id, workspaceId: workspace.id } });
    if (result.count !== 1) throw AppError.notFound("Project");
    await tx.workspaceActivity.create({
      data: { workspaceId: workspace.id, actorId: userId, action: "project.deleted", entityType: "project", entityId: id },
    });
    return result;
  });
  return deleted;
}
