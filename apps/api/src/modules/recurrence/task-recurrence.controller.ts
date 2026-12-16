import type { RequestHandler } from "express";
import { created, noContent, ok } from "../../common/http/response.js";
import { parse } from "../../common/http/parse.js";
import { idParamSchema } from "../../common/http/schemas.js";
import { requireUserId } from "../../common/http/auth-user.js";
import { requireWorkspace } from "../workspaces/workspace-context.js";
import * as service from "./task-recurrence.service.js";
import { createTaskRecurrenceSchema, updateTaskRecurrenceSchema } from "./task-recurrence.schema.js";

export const get: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  ok(res, await service.getTaskRecurrence(requireUserId(req), requireWorkspace(req).id, id));
};

export const create: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  created(res, await service.createTaskRecurrence(requireUserId(req), requireWorkspace(req).id, id, parse(createTaskRecurrenceSchema, req.body)));
};

export const update: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  ok(res, await service.updateTaskRecurrence(requireUserId(req), requireWorkspace(req).id, id, parse(updateTaskRecurrenceSchema, req.body)));
};

export const remove: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  await service.deleteTaskRecurrence(requireUserId(req), requireWorkspace(req).id, id);
  noContent(res);
};
