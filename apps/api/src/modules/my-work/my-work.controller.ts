import type { RequestHandler } from "express";
import { created, ok } from "../../common/http/response.js";
import { parse } from "../../common/http/parse.js";
import { idParamSchema } from "../../common/http/schemas.js";
import { requireUserId } from "../../common/http/auth-user.js";
import { listMyWorkQuerySchema } from "./my-work.schema.js";
import { commitMyWorkScheduleSchema, myWorkNextActionsQuerySchema, proposeMyWorkRescheduleSchema, proposeMyWorkScheduleSchema } from "./scheduling.schema.js";
import * as myWorkService from "./my-work.service.js";
import * as schedulingService from "./scheduling.service.js";
import * as replanService from "../schedule/schedule-replan.service.js";

export const overview: RequestHandler = async (req, res) => {
  ok(res, await myWorkService.getMyWorkOverview(requireUserId(req)));
};

export const listItems: RequestHandler = async (req, res) => {
  const query = parse(listMyWorkQuerySchema, req.query);
  const result = await myWorkService.listMyWorkItems(requireUserId(req), query);
  ok(res, result.items, result.meta);
};

export const nextActions: RequestHandler = async (req, res) => {
  const query = parse(myWorkNextActionsQuerySchema, req.query);
  ok(res, await schedulingService.getMyWorkNextActions(requireUserId(req), query));
};

export const proposeSchedule: RequestHandler = async (req, res) => {
  const input = parse(proposeMyWorkScheduleSchema, req.body ?? {});
  ok(res, await schedulingService.proposeMyWorkSchedule(requireUserId(req), input));
};

export const proposeReschedule: RequestHandler = async (req, res) => {
  const input = parse(proposeMyWorkRescheduleSchema, req.body ?? {});
  ok(res, await schedulingService.proposeMyWorkReschedule(requireUserId(req), input));
};

export const getSchedulePlan: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  ok(res, await schedulingService.getMyWorkSchedulePlan(requireUserId(req), id));
};

export const commitSchedulePlan: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  const { scenarioId, blockIndexes } = parse(commitMyWorkScheduleSchema, req.body);
  created(res, await schedulingService.commitMyWorkSchedulePlan(requireUserId(req), id, scenarioId, blockIndexes));
};

export const rejectSchedulePlan: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  ok(res, await schedulingService.rejectMyWorkSchedulePlan(requireUserId(req), id));
};

export const requestScheduleReplan: RequestHandler = async (req, res) => {
  const result = await replanService.enqueueManualScheduleReplan(requireUserId(req));
  created(res, result);
};

export const listScheduleReplans: RequestHandler = async (req, res) => {
  ok(res, await replanService.listScheduleChangeSets(requireUserId(req)));
};

export const applyScheduleReplan: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  ok(res, await replanService.applyScheduleChangeSetProposal(requireUserId(req), id));
};

export const rejectScheduleReplan: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  ok(res, await replanService.rejectScheduleChangeSet(requireUserId(req), id));
};

export const undoScheduleReplan: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  ok(res, await replanService.undoScheduleChangeSet(requireUserId(req), id));
};

export const scheduleReplanMetrics: RequestHandler = async (req, res) => {
  ok(res, await replanService.getScheduleReplanMetrics(requireUserId(req)));
};
