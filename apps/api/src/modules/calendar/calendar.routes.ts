import { Router } from "express";
import { authenticate } from "../auth/authenticate.js";
import { apiRateLimiter, apiWriteRateLimiter } from "../../common/middleware/rate-limit.js";
import { resolveWorkspaceContext } from "../workspaces/workspace-context.js";
import * as controller from "./calendar.controller.js";

const router = Router();

// Provider callbacks are public and independently authenticated with short-lived,
// persisted channel secrets; they only enqueue a coalesced dirty job.
router.get("/oauth/:provider/callback", apiRateLimiter, controller.oauthCallback);
router.post("/webhooks/google", apiRateLimiter, controller.googleWebhook);
router.get("/webhooks/microsoft", apiRateLimiter, controller.microsoftWebhook);
router.post("/webhooks/microsoft", apiRateLimiter, controller.microsoftWebhook);

router.use(authenticate, apiRateLimiter, apiWriteRateLimiter, resolveWorkspaceContext);
router.get("/", controller.listConnections);
router.post("/oauth/:provider/start", controller.startOAuth);
router.post("/:connectionId/sync", controller.sync);
router.get("/:connectionId/events", controller.listEvents);
router.post("/:connectionId/events", controller.createEvent);
router.patch("/:connectionId/events/:eventId", controller.updateEvent);
router.delete("/:connectionId/events/:eventId", controller.deleteEvent);
router.delete("/:connectionId", controller.disconnect);

export default router;
