import type { RequestHandler } from "express";
import { ok } from "../../common/http/response.js";
import { parse } from "../../common/http/parse.js";
import { requireUserId } from "../../common/http/auth-user.js";
import { idParamSchema } from "../../common/http/schemas.js";
import * as service from "./assistant.service.js";
import { listBriefingsSchema } from "./assistant.schema.js";

export const today: RequestHandler = async (req, res) => ok(res, await service.getAssistantOverview(requireUserId(req)));
export const listBriefings: RequestHandler = async (req, res) => ok(res, await service.getBriefings(requireUserId(req), parse(listBriefingsSchema, req.query).limit));
export const markRead: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  ok(res, await service.markBriefingRead(requireUserId(req), id));
};
