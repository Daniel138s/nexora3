import type { RequestHandler } from "express";
import { created, noContent, ok } from "../../common/http/response.js";
import { parse } from "../../common/http/parse.js";
import { idParamSchema } from "../../common/http/schemas.js";
import { requireUserId } from "../../common/http/auth-user.js";
import { requireWorkspace } from "../workspaces/workspace-context.js";
import * as service from "./project-planning.service.js";
import { createProjectMilestoneSchema, projectTimelineQuerySchema, updateProjectMilestoneSchema } from "./project-planning.schema.js";

export const timeline: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  const parsedRange = parse(projectTimelineQuerySchema, req.query);
  const range = { ...(parsedRange.from !== undefined ? { from: parsedRange.from } : {}), ...(parsedRange.to !== undefined ? { to: parsedRange.to } : {}) };
  ok(res, await service.getProjectTimeline(requireUserId(req), requireWorkspace(req).id, id, range));
};

export const milestones: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  ok(res, await service.listProjectMilestones(requireUserId(req), requireWorkspace(req).id, id));
};

export const createMilestone: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  created(res, await service.createProjectMilestone(requireUserId(req), requireWorkspace(req).id, id, parse(createProjectMilestoneSchema, req.body)));
};

export const updateMilestone: RequestHandler = async (req, res) => {
  const { id, milestoneId } = parse(idParamSchema.extend({ milestoneId: idParamSchema.shape.id }), req.params);
  ok(res, await service.updateProjectMilestone(requireUserId(req), requireWorkspace(req).id, id, milestoneId, parse(updateProjectMilestoneSchema, req.body)));
};

export const deleteMilestone: RequestHandler = async (req, res) => {
  const { id, milestoneId } = parse(idParamSchema.extend({ milestoneId: idParamSchema.shape.id }), req.params);
  await service.deleteProjectMilestone(requireUserId(req), requireWorkspace(req).id, id, milestoneId);
  noContent(res);
};
