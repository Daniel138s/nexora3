import type { RequestHandler } from "express";
import { created, noContent, ok } from "../../common/http/response.js";
import { parse } from "../../common/http/parse.js";
import { idParamSchema } from "../../common/http/schemas.js";
import { requireUserId } from "../../common/http/auth-user.js";
import { requireWorkspace } from "../workspaces/workspace-context.js";
import * as service from "./workflow.service.js";
import { createWorkflowSchema, updateWorkflowSchema, workflowListQuerySchema, workflowRunListQuerySchema } from "./workflow.schema.js";

export const list: RequestHandler = async (req, res) => {
  const parsed = parse(workflowListQuerySchema, req.query);
  const query = { page: parsed.page, pageSize: parsed.pageSize, ...(parsed.enabled !== undefined ? { enabled: parsed.enabled } : {}) };
  const { items, meta } = await service.listWorkflows(requireUserId(req), requireWorkspace(req).id, query);
  ok(res, items, meta);
};

export const create: RequestHandler = async (req, res) => {
  created(res, await service.createWorkflow(requireUserId(req), requireWorkspace(req).id, parse(createWorkflowSchema, req.body)));
};

export const update: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  ok(res, await service.updateWorkflow(requireUserId(req), requireWorkspace(req).id, id, parse(updateWorkflowSchema, req.body)));
};

export const remove: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  await service.deleteWorkflow(requireUserId(req), requireWorkspace(req).id, id);
  noContent(res);
};

export const runs: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  const query = parse(workflowRunListQuerySchema, req.query);
  const { items, meta } = await service.listWorkflowRuns(requireUserId(req), requireWorkspace(req).id, id, query);
  ok(res, items, meta);
};
