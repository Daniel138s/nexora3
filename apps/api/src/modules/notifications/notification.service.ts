import { AppError } from "../../common/errors/app-error.js";
import { pageMeta } from "../../common/http/schemas.js";
import { prisma } from "../../infrastructure/prisma.js";
import { getWorkspaceAccess } from "../workspaces/workspace-access.js";
import type { NotificationListQuery } from "./notification.schema.js";

export async function listNotifications(userId: string, workspaceId: string, query: NotificationListQuery) {
  await getWorkspaceAccess(userId, workspaceId);
  const where = { workspaceId, recipientId: userId, ...(query.unreadOnly ? { readAt: null } : {}) };
  const [items, total, unreadCount] = await prisma.$transaction([
    prisma.workspaceNotification.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      select: {
        id: true, type: true, title: true, body: true, data: true, readAt: true, createdAt: true,
        actor: { select: { id: true, name: true, email: true } },
      },
    }),
    prisma.workspaceNotification.count({ where }),
    prisma.workspaceNotification.count({ where: { workspaceId, recipientId: userId, readAt: null } }),
  ]);
  return { items, meta: { ...pageMeta(total, query), unreadCount } };
}

export async function getUnreadNotificationCount(userId: string, workspaceId: string) {
  await getWorkspaceAccess(userId, workspaceId);
  return prisma.workspaceNotification.count({ where: { workspaceId, recipientId: userId, readAt: null } });
}

export async function markNotificationRead(userId: string, workspaceId: string, notificationId: string) {
  await getWorkspaceAccess(userId, workspaceId);
  const changed = await prisma.workspaceNotification.updateMany({
    where: { id: notificationId, workspaceId, recipientId: userId, readAt: null },
    data: { readAt: new Date() },
  });
  if (changed.count === 0) {
    const existing = await prisma.workspaceNotification.findFirst({ where: { id: notificationId, workspaceId, recipientId: userId }, select: { id: true } });
    if (!existing) throw AppError.notFound("Notification");
  }
  return prisma.workspaceNotification.findFirstOrThrow({
    where: { id: notificationId, workspaceId, recipientId: userId },
    select: { id: true, readAt: true },
  });
}

export async function markAllNotificationsRead(userId: string, workspaceId: string) {
  await getWorkspaceAccess(userId, workspaceId);
  const result = await prisma.workspaceNotification.updateMany({
    where: { workspaceId, recipientId: userId, readAt: null },
    data: { readAt: new Date() },
  });
  return { updated: result.count };
}

export async function deleteNotification(userId: string, workspaceId: string, notificationId: string) {
  await getWorkspaceAccess(userId, workspaceId);
  const result = await prisma.workspaceNotification.deleteMany({ where: { id: notificationId, workspaceId, recipientId: userId } });
  if (result.count !== 1) throw AppError.notFound("Notification");
}

export async function pruneOldReadNotifications(now = new Date()) {
  const cutoff = new Date(now.getTime() - 180 * 24 * 60 * 60 * 1000);
  const result = await prisma.workspaceNotification.deleteMany({ where: { readAt: { lt: cutoff } } });
  return result.count;
}
