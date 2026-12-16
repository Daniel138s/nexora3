import type { RequestHandler } from "express";
import { created, noContent, ok } from "../../common/http/response.js";
import { parse } from "../../common/http/parse.js";
import { idParamSchema } from "../../common/http/schemas.js";
import { requireUserId } from "../../common/http/auth-user.js";
import { requireWorkspace } from "../workspaces/workspace-context.js";
import * as goalService from "./goal.service.js";
import {
  createGoalSchema, createKeyResultSchema, createMilestoneSchema,
  goalKeyResultParamsSchema, goalMilestoneParamsSchema,
  listGoalsQuerySchema, updateGoalSchema, updateKeyResultSchema,
  updateKeyResultValueSchema, updateMilestoneSchema,
} from "./goal.schema.js";

export const list: RequestHandler = async (req, res) => {
  const { items, meta } = await goalService.listGoals(requireUserId(req), parse(listGoalsQuerySchema, req.query), requireWorkspace(req));
  ok(res, items, meta);
};

export const create: RequestHandler = async (req, res) => {
  created(res, await goalService.createGoal(requireUserId(req), parse(createGoalSchema, req.body), requireWorkspace(req)));
};

export const get: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  ok(res, await goalService.getGoal(requireUserId(req), id, requireWorkspace(req).id));
};

export const update: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  ok(res, await goalService.updateGoal(requireUserId(req), id, parse(updateGoalSchema, req.body), requireWorkspace(req)));
};

export const remove: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  await goalService.deleteGoal(requireUserId(req), id, requireWorkspace(req));
  noContent(res);
};

export const listMilestones: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  ok(res, await goalService.listMilestones(requireUserId(req), id, requireWorkspace(req)));
};

export const createMilestone: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  created(res, await goalService.createMilestone(requireUserId(req), id, parse(createMilestoneSchema, req.body), requireWorkspace(req)));
};

export const updateMilestone: RequestHandler = async (req, res) => {
  const { id, milestoneId } = parse(goalMilestoneParamsSchema, req.params);
  ok(res, await goalService.updateMilestone(requireUserId(req), id, milestoneId, parse(updateMilestoneSchema, req.body), requireWorkspace(req)));
};

export const removeMilestone: RequestHandler = async (req, res) => {
  const { id, milestoneId } = parse(goalMilestoneParamsSchema, req.params);
  await goalService.deleteMilestone(requireUserId(req), id, milestoneId, requireWorkspace(req));
  noContent(res);
};

export const createKeyResult: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  created(res, await goalService.createKeyResult(requireUserId(req), id, parse(createKeyResultSchema, req.body), requireWorkspace(req)));
};

export const updateKeyResult: RequestHandler = async (req, res) => {
  const { id, keyResultId } = parse(goalKeyResultParamsSchema, req.params);
  ok(res, await goalService.updateKeyResult(requireUserId(req), id, keyResultId, parse(updateKeyResultSchema, req.body), requireWorkspace(req)));
};

export const updateKeyResultValue: RequestHandler = async (req, res) => {
  const { id, keyResultId } = parse(goalKeyResultParamsSchema, req.params);
  ok(res, await goalService.updateKeyResultValue(requireUserId(req), id, keyResultId, parse(updateKeyResultValueSchema, req.body), requireWorkspace(req)));
};

export const removeKeyResult: RequestHandler = async (req, res) => {
  const { id, keyResultId } = parse(goalKeyResultParamsSchema, req.params);
  await goalService.deleteKeyResult(requireUserId(req), id, keyResultId, requireWorkspace(req));
  noContent(res);
};
