import type { RequestHandler } from "express";
import { created, noContent, ok } from "../../common/http/response.js";
import { parse } from "../../common/http/parse.js";
import { idParamSchema } from "../../common/http/schemas.js";
import { requireUserId } from "../../common/http/auth-user.js";
import { requireWorkspace } from "../workspaces/workspace-context.js";
import * as projectService from "./project.service.js";
import {
  createProjectSchema,
  listProjectsQuerySchema,
  updateProjectSchema,
} from "./project.schema.js";

export const list: RequestHandler = async (req, res) => {
  const { items, meta } = await projectService.listProjects(
    requireUserId(req),
    parse(listProjectsQuerySchema, req.query),
    requireWorkspace(req).id,
  );
  ok(res, items, meta);
};

export const create: RequestHandler = async (req, res) => {
  created(res, await projectService.createProject(requireUserId(req), parse(createProjectSchema, req.body), requireWorkspace(req).id));
};

export const get: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  ok(res, await projectService.getProject(requireUserId(req), id, requireWorkspace(req).id));
};

export const update: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  ok(res, await projectService.updateProject(requireUserId(req), id, parse(updateProjectSchema, req.body), requireWorkspace(req).id));
};

export const remove: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  await projectService.deleteProject(requireUserId(req), id, requireWorkspace(req).id);
  noContent(res);
};
