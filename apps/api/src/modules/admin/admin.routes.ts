import { Router } from "express";
import * as controller from "./admin.controller.js";

const router = Router();
router.get("/overview", controller.overview);
router.get("/audit-logs", controller.auditLogs);
router.get("/users", controller.users);
router.patch("/users/:userId/status", controller.updateUserStatus);
router.get("/plans", controller.plans);
router.post("/plans", controller.createPlan);
router.patch("/plans/:planId", controller.updatePlan);
router.get("/subscriptions", controller.subscriptions);
router.get("/payments", controller.payments);
router.post("/subscriptions/:subscriptionId/cancel", controller.cancelSubscription);
router.post("/subscriptions/grant", controller.grantSubscription);

export default router;
