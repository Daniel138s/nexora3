import type { RequestHandler } from "express";
import { created, ok } from "../../common/http/response.js";
import { parse } from "../../common/http/parse.js";
import { idParamSchema } from "../../common/http/schemas.js";
import { requireUserId } from "../../common/http/auth-user.js";
import { requireWorkspace } from "../workspaces/workspace-context.js";
import * as service from "./focus.service.js";
import { createFocusSessionSchema, listFocusSessionsQuerySchema, updateFocusSessionSchema } from "./focus.schema.js";

export const list: RequestHandler = async (req, res) => ok(res, await service.listFocusSessions(requireUserId(req), parse(listFocusSessionsQuerySchema, req.query), requireWorkspace(req).id));
export const create: RequestHandler = async (req, res) => created(res, await service.createFocusSession(requireUserId(req), parse(createFocusSessionSchema, req.body), requireWorkspace(req).id));
export const update: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  ok(res, await service.updateFocusSession(requireUserId(req), id, parse(updateFocusSessionSchema, req.body), requireWorkspace(req).id));
};
