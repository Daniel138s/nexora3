import type { RequestHandler } from "express";
import { ok } from "../../common/http/response.js";
import { parse } from "../../common/http/parse.js";
import { requireUserId } from "../../common/http/auth-user.js";
import * as service from "./push.service.js";
import { subscribeSchema, unsubscribeSchema } from "./push.schema.js";

export const config: RequestHandler = async (req, res) => ok(res, await service.getPushConfig(requireUserId(req)));
export const subscribe: RequestHandler = async (req, res) => ok(res, await service.saveSubscription(requireUserId(req), parse(subscribeSchema, req.body), req.get("user-agent") ?? undefined));
export const unsubscribe: RequestHandler = async (req, res) => ok(res, await service.removeSubscription(requireUserId(req), parse(unsubscribeSchema, req.body).endpoint));

export const test: RequestHandler = async (req, res) => ok(res, await service.sendTestNotification(requireUserId(req)));
