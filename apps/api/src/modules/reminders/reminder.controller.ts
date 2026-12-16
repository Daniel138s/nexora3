import type { RequestHandler } from "express";
import { created, noContent, ok } from "../../common/http/response.js";
import { parse } from "../../common/http/parse.js";
import { idParamSchema } from "../../common/http/schemas.js";
import { requireUserId } from "../../common/http/auth-user.js";
import { requireWorkspace } from "../workspaces/workspace-context.js";
import * as service from "./reminder.service.js";
import { createReminderSchema, listRemindersQuerySchema, updateReminderSchema } from "./reminder.schema.js";

export const list: RequestHandler = async (req, res) => ok(res, await service.listReminders(requireUserId(req), parse(listRemindersQuerySchema, req.query), requireWorkspace(req).id));
export const due: RequestHandler = async (req, res) => ok(res, await service.listDueReminders(requireUserId(req), requireWorkspace(req).id));
export const create: RequestHandler = async (req, res) => created(res, await service.createReminder(requireUserId(req), parse(createReminderSchema, req.body), requireWorkspace(req).id));
export const update: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  ok(res, await service.updateReminder(requireUserId(req), id, parse(updateReminderSchema, req.body), requireWorkspace(req).id));
};
export const cancel: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  await service.cancelReminder(requireUserId(req), id, requireWorkspace(req).id);
  noContent(res);
};
