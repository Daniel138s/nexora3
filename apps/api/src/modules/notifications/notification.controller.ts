import type { RequestHandler } from "express";
import { noContent, ok } from "../../common/http/response.js";
import { parse } from "../../common/http/parse.js";
import { requireUserId } from "../../common/http/auth-user.js";
import { requireWorkspace } from "../workspaces/workspace-context.js";
import * as service from "./notification.service.js";
import { notificationIdSchema, notificationListQuerySchema } from "./notification.schema.js";

export const list: RequestHandler = async (req, res) => {
  const query = parse(notificationListQuerySchema, req.query);
  const { items, meta } = await service.listNotifications(requireUserId(req), requireWorkspace(req).id, query);
  ok(res, items, meta);
};

export const unreadCount: RequestHandler = async (req, res) => {
  ok(res, { count: await service.getUnreadNotificationCount(requireUserId(req), requireWorkspace(req).id) });
};

export const markRead: RequestHandler = async (req, res) => {
  const { id } = parse(notificationIdSchema, req.params);
  ok(res, await service.markNotificationRead(requireUserId(req), requireWorkspace(req).id, id));
};

export const markAllRead: RequestHandler = async (req, res) => {
  ok(res, await service.markAllNotificationsRead(requireUserId(req), requireWorkspace(req).id));
};

export const remove: RequestHandler = async (req, res) => {
  const { id } = parse(notificationIdSchema, req.params);
  await service.deleteNotification(requireUserId(req), requireWorkspace(req).id, id);
  noContent(res);
};
