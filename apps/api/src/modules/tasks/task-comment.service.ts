import { AppError } from "../../common/errors/app-error.js";
import { pageMeta } from "../../common/http/schemas.js";
import { prisma } from "../../infrastructure/prisma.js";
import { getWorkspaceAccess } from "../workspaces/workspace-access.js";

async function assertTaskInWorkspace(workspaceId: string, taskId: string) {
  const task = await prisma.task.findFirst({ where: { id: taskId, workspaceId }, select: { id: true } });
  if (!task) throw AppError.notFound("Task");
}

function assertCanComment(role: string) {
  if (role === "guest") throw new AppError("Guests have read-only access and cannot manage task comments", 403, { code: "WORKSPACE_FORBIDDEN" });
}

export async function listTaskComments(userId: string, workspaceId: string, taskId: string, query: { page: number; pageSize: number }) {
  await getWorkspaceAccess(userId, workspaceId);
  await assertTaskInWorkspace(workspaceId, taskId);
  const where = { workspaceId, taskId };
  const [items, total] = await prisma.$transaction([
    prisma.taskComment.findMany({
      where,
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      include: { author: { select: { id: true, name: true, email: true } } },
    }),
    prisma.taskComment.count({ where }),
  ]);
  return { items, meta: pageMeta(total, query) };
}

export async function createTaskComment(userId: string, workspaceId: string, taskId: string, body: string) {
  const access = await getWorkspaceAccess(userId, workspaceId);
  assertCanComment(access.role);
  await assertTaskInWorkspace(workspaceId, taskId);
  const comment = await prisma.taskComment.create({
    data: { workspaceId, taskId, authorId: userId, body },
    include: { author: { select: { id: true, name: true, email: true } } },
  });
  await prisma.workspaceActivity.create({
    data: { workspaceId, actorId: userId, action: "task.comment_created", entityType: "task", entityId: taskId },
  });
  return comment;
}

export async function updateTaskComment(userId: string, workspaceId: string, taskId: string, commentId: string, body: string) {
  const access = await getWorkspaceAccess(userId, workspaceId);
  assertCanComment(access.role);
  const existing = await prisma.taskComment.findFirst({
    where: { id: commentId, taskId, workspaceId },
    select: { id: true, authorId: true },
  });
  if (!existing) throw AppError.notFound("Comment");
  if (existing.authorId !== userId && access.role !== "owner" && access.role !== "admin") {
    throw new AppError("You can only edit your own comments", 403, { code: "WORKSPACE_FORBIDDEN" });
  }
  return prisma.taskComment.update({
    where: { id: commentId },
    data: { body, editedAt: new Date() },
    include: { author: { select: { id: true, name: true, email: true } } },
  });
}

export async function deleteTaskComment(userId: string, workspaceId: string, taskId: string, commentId: string) {
  const access = await getWorkspaceAccess(userId, workspaceId);
  assertCanComment(access.role);
  const existing = await prisma.taskComment.findFirst({
    where: { id: commentId, taskId, workspaceId },
    select: { id: true, authorId: true },
  });
  if (!existing) throw AppError.notFound("Comment");
  if (existing.authorId !== userId && access.role !== "owner" && access.role !== "admin") {
    throw new AppError("You can only delete your own comments", 403, { code: "WORKSPACE_FORBIDDEN" });
  }
  await prisma.taskComment.delete({ where: { id: commentId } });
  return { id: commentId, deleted: true };
}
