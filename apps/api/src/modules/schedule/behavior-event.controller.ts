import type { RequestHandler } from "express";
import { created } from "../../common/http/response.js";
import { parse } from "../../common/http/parse.js";
import { requireUserId } from "../../common/http/auth-user.js";
import { requireWorkspace } from "../workspaces/workspace-context.js";
import { behaviorEventSchema } from "./behavior-event.schema.js";
import * as behaviorEventService from "./behavior-event.service.js";

export const record: RequestHandler = async (req, res) => {
  created(res, await behaviorEventService.recordBehaviorEvent(requireUserId(req), requireWorkspace(req).id, parse(behaviorEventSchema, req.body)));
};
