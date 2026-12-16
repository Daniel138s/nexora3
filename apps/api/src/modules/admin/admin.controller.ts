import type { RequestHandler } from "express";
import { z } from "zod";
import { created, ok } from "../../common/http/response.js";
import { parse } from "../../common/http/parse.js";
import { requireUserId } from "../../common/http/auth-user.js";
import * as service from "./admin.service.js";
import {
  adminListQuerySchema,
  adminAuditQuerySchema,
  adminPaymentQuerySchema,
  createPlanSchema,
  grantSubscriptionSchema,
  updatePlanSchema,
  updateUserStatusSchema,
} from "./admin.schema.js";

const subscriptionQuerySchema = adminListQuerySchema.pick({ page: true, pageSize: true }).extend({
  status: z.enum(["active", "trialing", "past_due", "canceled", "expired"]).optional(),
});

export const overview: RequestHandler = async (_req, res) => ok(res, await service.getOverview());
export const auditLogs: RequestHandler = async (req, res) => ok(res, await service.listAuditLogs(parse(adminAuditQuerySchema, req.query)));
export const users: RequestHandler = async (req, res) => ok(res, await service.listUsers(parse(adminListQuerySchema, req.query)));
export const updateUserStatus: RequestHandler = async (req, res) => {
  const { userId } = parse(z.object({ userId: z.uuid() }), req.params);
  const input = parse(updateUserStatusSchema, req.body);
  ok(res, await service.updateUserStatus(requireUserId(req), userId, input.status));
};
export const plans: RequestHandler = async (_req, res) => ok(res, await service.listPlans());
export const createPlan: RequestHandler = async (req, res) => created(res, await service.createPlan(requireUserId(req), parse(createPlanSchema, req.body)));
export const updatePlan: RequestHandler = async (req, res) => {
  const { planId } = parse(z.object({ planId: z.uuid() }), req.params);
  ok(res, await service.updatePlan(requireUserId(req), planId, parse(updatePlanSchema, req.body)));
};
export const subscriptions: RequestHandler = async (req, res) => {
  const { status, ...pagination } = parse(subscriptionQuerySchema, req.query);
  ok(res, await service.listSubscriptions({ ...pagination, ...(status ? { status } : {}) }));
};
export const payments: RequestHandler = async (req, res) => ok(res, await service.listPayments(parse(adminPaymentQuerySchema, req.query)));
export const cancelSubscription: RequestHandler = async (req, res) => {
  const { subscriptionId } = parse(z.object({ subscriptionId: z.uuid() }), req.params);
  const input = parse(z.object({ reason: z.string().trim().min(3).max(500) }), req.body);
  ok(res, await service.cancelSubscription(requireUserId(req), subscriptionId, input.reason));
};
export const grantSubscription: RequestHandler = async (req, res) => created(res, await service.grantSubscription(requireUserId(req), parse(grantSubscriptionSchema, req.body)));
