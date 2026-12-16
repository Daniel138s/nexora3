import type { RequestHandler } from "express";
import { ok } from "../../common/http/response.js";
import { parse } from "../../common/http/parse.js";
import { requireUserId } from "../../common/http/auth-user.js";
import * as service from "./billing.service.js";
import { cancelSubscriptionSchema, paymentListQuerySchema } from "./billing.schema.js";

export const listPlans: RequestHandler = async (_req, res) => ok(res, await service.listPublicPlans());
export const getMe: RequestHandler = async (req, res) => ok(res, await service.getBillingOverview(requireUserId(req)));
export const listPayments: RequestHandler = async (req, res) => ok(res, await service.listPayments(requireUserId(req), parse(paymentListQuerySchema, req.query)));
export const cancel: RequestHandler = async (req, res) => {
  const input = parse(cancelSubscriptionSchema, req.body ?? {});
  ok(res, await service.cancelAtPeriodEnd(requireUserId(req), input.reason));
};
export const reactivate: RequestHandler = async (req, res) => ok(res, await service.reactivateSubscription(requireUserId(req)));
