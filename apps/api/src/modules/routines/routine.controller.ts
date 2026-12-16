import type { RequestHandler } from "express";
import { created, noContent, ok } from "../../common/http/response.js";
import { parse } from "../../common/http/parse.js";
import { idParamSchema } from "../../common/http/schemas.js";
import { requireUserId } from "../../common/http/auth-user.js";
import * as routineService from "./routine.service.js";
import {
  createRoutineSchema,
  listRoutineOccurrencesSchema,
  occurrenceStatusSchema,
  updateRoutineSchema,
} from "./routine.schema.js";

export const list: RequestHandler = async (req, res) => {
  ok(res, await routineService.listRoutines(requireUserId(req)));
};

export const listOccurrences: RequestHandler = async (req, res) => {
  ok(res, await routineService.listRoutineOccurrences(requireUserId(req), parse(listRoutineOccurrencesSchema, req.query)));
};

export const create: RequestHandler = async (req, res) => {
  created(res, await routineService.createRoutine(requireUserId(req), parse(createRoutineSchema, req.body)));
};

export const update: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  ok(res, await routineService.updateRoutine(requireUserId(req), id, parse(updateRoutineSchema, req.body)));
};

export const archive: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  await routineService.archiveRoutine(requireUserId(req), id);
  noContent(res);
};

export const updateOccurrence: RequestHandler = async (req, res) => {
  const params = req.params as { id: string; occurrenceId: string };
  const { id } = parse(idParamSchema, { id: params.id });
  const { id: occurrenceId } = parse(idParamSchema, { id: params.occurrenceId });
  ok(res, await routineService.setRoutineOccurrenceStatus(
    requireUserId(req),
    id,
    occurrenceId,
    parse(occurrenceStatusSchema, req.body),
  ));
};
