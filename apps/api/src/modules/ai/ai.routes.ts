import { Router } from "express";
import type { RequestHandler } from "express";
import { aiRateLimiter as sharedAiRateLimiter } from "../../common/middleware/rate-limit.js";
import { env } from "../../config/env.js";
import * as controller from "./ai.controller.js";
import { resolveWorkspaceContext } from "../workspaces/workspace-context.js";

// The hourly AI cap is a commercial limit: only applied when ENFORCE_PLAN_LIMITS=true.
const aiRateLimiter: RequestHandler = (req, res, next) =>
  env.ENFORCE_PLAN_LIMITS ? sharedAiRateLimiter(req, res, next) : next();

const router = Router();
router.use(resolveWorkspaceContext);

// Endpoints that call the model are rate limited per user (cost control).
router.post("/goals/clarify", aiRateLimiter, controller.clarify);
router.post("/goals/plan", aiRateLimiter, controller.plan);
router.post("/goals/:id/replan", aiRateLimiter, controller.replan);
router.get("/usage", controller.usage);
router.get("/runtime", controller.runtime);
router.get("/conversations", controller.listConversations);
router.post("/conversations", controller.createConversation);
router.get("/conversations/:id/messages", controller.listConversationMessages);
router.patch("/conversations/:id", controller.renameConversation);
router.delete("/conversations/:id", controller.deleteConversation);
router.post("/chat", aiRateLimiter, controller.chat);
router.post("/chat/stream", aiRateLimiter, controller.chatStream);
router.get("/memories", controller.listMemories);
router.post("/memories", controller.createMemory);
router.patch("/memories/:id", controller.updateMemory);
router.delete("/memories/:id", controller.deleteMemory);

// Agent runs are persisted before the runner starts; writes still require approval.
router.post("/runs", aiRateLimiter, controller.createAgentRun);
router.get("/runs", controller.listAgentRuns);
router.get("/runs/:id", controller.getAgentRun);
router.post("/runs/:id/reply", controller.replyAgentRun);
router.post("/runs/:id/cancel", controller.cancelAgentRun);

router.get("/drafts", controller.listDrafts);
router.get("/drafts/:id", controller.getDraft);
router.patch("/drafts/:id", controller.updateDraft);
router.post("/drafts/:id/apply", controller.applyDraft);
router.post("/drafts/:id/reject", controller.rejectDraft);

router.get("/actions", controller.listActions);
router.post("/actions/:id/approve", controller.approveAction);
router.post("/actions/:id/reject", controller.rejectAction);

export default router;
