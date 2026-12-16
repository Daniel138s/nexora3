import { Router } from "express";
import { resolveWorkspaceContext } from "../workspaces/workspace-context.js";
import * as controller from "./analytics.controller.js";

const router = Router();
router.use(resolveWorkspaceContext);
router.get("/overview", controller.overview);
router.get("/capacity", controller.capacity);
router.get("/team-intelligence", controller.teamIntelligence);
export default router;
