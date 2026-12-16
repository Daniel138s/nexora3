import { AppError } from "../../common/errors/app-error.js";
import { prisma, type Prisma } from "../../infrastructure/prisma.js";
import { getWorkspaceAccess } from "../workspaces/workspace-access.js";
import type { CreateProjectMilestoneInput, UpdateProjectMilestoneInput } from "./project-planning.schema.js";

function assertCanWrite(role: "owner" | "admin" | "member" | "guest") {
  if (role === "guest") throw new AppError("Guests have read-only access to project planning", 403, { code: "WORKSPACE_FORBIDDEN" });
}

function jsonValue(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value ?? null)) as Prisma.InputJsonValue;
}

async function requireProject(workspaceId: string, projectId: string) {
  const project = await prisma.project.findFirst({
    where: { id: projectId, workspaceId },
    select: { id: true, workspaceId: true, name: true, startAt: true, dueAt: true, status: true, priority: true },
  });
  if (!project) throw AppError.notFound("Project");
  return project;
}

export async function listProjectMilestones(userId: string, workspaceId: string, projectId: string) {
  await getWorkspaceAccess(userId, workspaceId);
  await requireProject(workspaceId, projectId);
  return prisma.projectMilestone.findMany({
    where: { workspaceId, projectId },
    orderBy: [{ position: "asc" }, { dueAt: "asc" }, { createdAt: "asc" }],
    include: { _count: { select: { tasks: true } } },
  });
}

export async function createProjectMilestone(
  userId: string,
  workspaceId: string,
  projectId: string,
  input: CreateProjectMilestoneInput,
) {
  const access = await getWorkspaceAccess(userId, workspaceId);
  assertCanWrite(access.role);
  await requireProject(workspaceId, projectId);
  return prisma.$transaction(async (tx) => {
    const milestone = await tx.projectMilestone.create({
      data: {
        workspaceId,
        projectId,
        createdById: userId,
        name: input.name,
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.startAt !== undefined ? { startAt: input.startAt } : {}),
        ...(input.dueAt !== undefined ? { dueAt: input.dueAt } : {}),
        status: input.status,
        position: input.position,
      },
      include: { _count: { select: { tasks: true } } },
    });
    await tx.workspaceActivity.create({
      data: {
        workspaceId,
        actorId: userId,
        action: "project.milestone_created",
        entityType: "project_milestone",
        entityId: milestone.id,
        metadata: jsonValue({ projectId, name: milestone.name }),
      },
    });
    return milestone;
  });
}

export async function updateProjectMilestone(
  userId: string,
  workspaceId: string,
  projectId: string,
  milestoneId: string,
  input: UpdateProjectMilestoneInput,
) {
  const access = await getWorkspaceAccess(userId, workspaceId);
  assertCanWrite(access.role);
  await requireProject(workspaceId, projectId);
  const existing = await prisma.projectMilestone.findFirst({ where: { id: milestoneId, workspaceId, projectId }, select: { id: true, startAt: true, dueAt: true } });
  if (!existing) throw AppError.notFound("Project milestone");
  const startAt = input.startAt !== undefined ? input.startAt : existing.startAt;
  const dueAt = input.dueAt !== undefined ? input.dueAt : existing.dueAt;
  if (startAt && dueAt && startAt > dueAt) throw AppError.badRequest("startAt must be before or equal to dueAt");

  return prisma.$transaction(async (tx) => {
    const data: Prisma.ProjectMilestoneUpdateManyMutationInput = {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.startAt !== undefined ? { startAt: input.startAt } : {}),
      ...(input.dueAt !== undefined ? { dueAt: input.dueAt } : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
      ...(input.position !== undefined ? { position: input.position } : {}),
    };
    const changed = await tx.projectMilestone.updateMany({ where: { id: milestoneId, workspaceId, projectId }, data });
    if (changed.count !== 1) throw AppError.notFound("Project milestone");
    const milestone = await tx.projectMilestone.findFirstOrThrow({
      where: { id: milestoneId, workspaceId, projectId },
      include: { _count: { select: { tasks: true } } },
    });
    await tx.workspaceActivity.create({
      data: {
        workspaceId,
        actorId: userId,
        action: "project.milestone_updated",
        entityType: "project_milestone",
        entityId: milestoneId,
        metadata: jsonValue({ fields: Object.keys(input) }),
      },
    });
    return milestone;
  });
}

export async function deleteProjectMilestone(userId: string, workspaceId: string, projectId: string, milestoneId: string) {
  const access = await getWorkspaceAccess(userId, workspaceId);
  assertCanWrite(access.role);
  await requireProject(workspaceId, projectId);
  await prisma.$transaction(async (tx) => {
    const milestone = await tx.projectMilestone.findFirst({ where: { id: milestoneId, workspaceId, projectId }, select: { id: true } });
    if (!milestone) throw AppError.notFound("Project milestone");
    // Tasks are retained; their optional project milestone link is cleared by the FK.
    await tx.projectMilestone.delete({ where: { id: milestoneId } });
    await tx.workspaceActivity.create({
      data: { workspaceId, actorId: userId, action: "project.milestone_deleted", entityType: "project_milestone", entityId: milestoneId },
    });
  });
}

export async function getProjectTimeline(
  userId: string,
  workspaceId: string,
  projectId: string,
  range: { from?: Date; to?: Date },
) {
  await getWorkspaceAccess(userId, workspaceId);
  const project = await requireProject(workspaceId, projectId);
  const [milestones, tasks, counts] = await prisma.$transaction([
    prisma.projectMilestone.findMany({
      where: {
        workspaceId,
        projectId,
        ...(range.from || range.to ? {
          AND: [
            ...(range.to ? [{ OR: [{ startAt: null }, { startAt: { lte: range.to } }] }] : []),
            ...(range.from ? [{ OR: [{ dueAt: null }, { dueAt: { gte: range.from } }] }] : []),
          ],
        } : {}),
      },
      orderBy: [{ position: "asc" }, { dueAt: "asc" }],
      include: { _count: { select: { tasks: true } } },
    }),
    prisma.task.findMany({
      where: {
        workspaceId,
        projectId,
        ...(range.from || range.to ? {
          AND: [
            ...(range.to ? [{ OR: [{ startAt: null }, { startAt: { lte: range.to } }] }] : []),
            ...(range.from ? [{ OR: [{ dueAt: null }, { dueAt: { gte: range.from } }] }] : []),
          ],
        } : {}),
      },
      orderBy: [{ position: "asc" }, { dueAt: "asc" }, { createdAt: "asc" }],
      take: 1000,
      select: {
        id: true, title: true, status: true, priority: true, startAt: true, dueAt: true,
        estimatedMinutes: true, position: true, parentTaskId: true, projectMilestoneId: true,
        assignee: { select: { id: true, name: true, email: true } },
        projectMilestone: { select: { id: true, name: true, status: true } },
        dependencies: { select: { dependsOnId: true } },
      },
    }),
    prisma.task.groupBy({ by: ["status"], where: { workspaceId, projectId }, orderBy: { status: "asc" }, _count: { _all: true } }),
  ]);
  const statusCounts = { todo: 0, in_progress: 0, done: 0, cancelled: 0 };
  for (const row of counts) {
    const status = row.status as keyof typeof statusCounts;
    statusCounts[status] = typeof row._count === "object" && row._count !== null ? row._count._all ?? 0 : 0;
  }
  const total = Object.values(statusCounts).reduce((sum, value) => sum + value, 0);
  const completed = statusCounts.done;
  return {
    project,
    range: { from: range.from?.toISOString() ?? null, to: range.to?.toISOString() ?? null },
    milestones,
    tasks,
    dependencies: tasks.flatMap((task) => task.dependencies.map((dependency) => ({ taskId: task.id, dependsOnId: dependency.dependsOnId }))),
    summary: { totalTasks: total, completedTasks: completed, progressPercent: total ? Math.round((completed / total) * 100) : 0, tasksByStatus: statusCounts },
    truncated: tasks.length === 1000,
  };
}
