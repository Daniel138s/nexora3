import { Router } from "express";
import { authenticate } from "../auth/authenticate.js";
import * as controller from "./billing.controller.js";
import { apiRateLimiter, apiWriteRateLimiter } from "../../common/middleware/rate-limit.js";

const router = Router();

// Pricing is intentionally public so the marketing site can render plans before sign-in.
router.get("/plans", controller.listPlans);
router.use(authenticate, apiRateLimiter, apiWriteRateLimiter);
router.get("/me", controller.getMe);
router.get("/payments", controller.listPayments);
router.post("/subscription/cancel", controller.cancel);
router.post("/subscription/reactivate", controller.reactivate);

export default router;
