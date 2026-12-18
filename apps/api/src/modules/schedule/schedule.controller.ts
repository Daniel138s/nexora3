import type { RequestHandler } from "express";
import { created, noContent, ok } from "../../common/http/response.js";
import { parse } from "../../common/http/parse.js";
import { idParamSchema } from "../../common/http/schemas.js";
import { requireUserId } from "../../common/http/auth-user.js";
import { requireWorkspace } from "../workspaces/workspace-context.js";
import * as scheduleService from "./schedule.service.js";
import { undoScheduleChangeSet } from "./schedule-replan.service.js";
import {
  adaptiveCommitSchema,
  blockInputSchema,
  calendarFeedQuerySchema,
  commitBlocksSchema,
  listBlocksQuerySchema,
  proposeScheduleSchema,
  updateBlockSchema,
} from "./schedule.schema.js";

export const adaptiveProfile: RequestHandler = async (req, res) => ok(res, await scheduleService.readAdaptiveProfile(requireUserId(req), requireWorkspace(req).id));

export const behaviorProfile: RequestHandler = async (req, res) => ok(res, await scheduleService.readBehavioralLearningProfile(requireUserId(req), requireWorkspace(req).id));

export const predictiveProfile: RequestHandler = async (req, res) => ok(res, await scheduleService.readPredictiveIntelligence(requireUserId(req), requireWorkspace(req).id));

export const calendarFeed: RequestHandler = async (req, res) => {
  ok(res, await scheduleService.listCalendarFeed(requireUserId(req), requireWorkspace(req).id, parse(calendarFeedQuerySchema, req.query)));
};

export const listBlocks: RequestHandler = async (req, res) => {
  ok(res, await scheduleService.listBlocks(requireUserId(req), requireWorkspace(req).id, parse(listBlocksQuerySchema, req.query)));
};

export const propose: RequestHandler = async (req, res) => {
  ok(res, await scheduleService.proposeSchedule(requireUserId(req), parse(proposeScheduleSchema, req.body ?? {}), new Date(), requireWorkspace(req).id));
};

export const adaptivePropose: RequestHandler = async (req, res) => {
  ok(res, await scheduleService.proposeAdaptiveSchedule(requireUserId(req), parse(proposeScheduleSchema, req.body ?? {}), new Date(), requireWorkspace(req).id));
};

export const commit: RequestHandler = async (req, res) => {
  const { blocks } = parse(commitBlocksSchema, req.body);
  created(res, await scheduleService.createBlocks(requireUserId(req), blocks, { acceptedProposal: true }, requireWorkspace(req).id));
};

export const adaptiveCommit: RequestHandler = async (req, res) => {
  const { blocks, scenarioId } = parse(adaptiveCommitSchema, req.body);
  created(res, await scheduleService.createBlocks(requireUserId(req), blocks, { acceptedProposal: true, scenarioId }, requireWorkspace(req).id));
};

export const createBlock: RequestHandler = async (req, res) => {
  const [block] = await scheduleService.createBlocks(requireUserId(req), [parse(blockInputSchema, req.body)], {}, requireWorkspace(req).id);
  created(res, block);
};

export const getBlock: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  ok(res, await scheduleService.getBlock(requireUserId(req), id, requireWorkspace(req).id));
};

export const updateBlock: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  ok(res, await scheduleService.updateBlock(requireUserId(req), id, parse(updateBlockSchema, req.body), requireWorkspace(req).id));
};

export const removeBlock: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  await scheduleService.deleteBlock(requireUserId(req), id, requireWorkspace(req).id);
  noContent(res);
};

export const sweep: RequestHandler = async (req, res) => {
  ok(res, await scheduleService.sweepMissed(requireUserId(req), requireWorkspace(req).id));
};

export const revertChangeSet: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  ok(res, await undoScheduleChangeSet(requireUserId(req), id));
};
