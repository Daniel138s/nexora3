import { Router } from "express";
import * as controller from "./focus.controller.js";
import { resolveWorkspaceContext } from "../workspaces/workspace-context.js";

const router = Router();
router.use(resolveWorkspaceContext);
router.get("/sessions", controller.list);
router.post("/sessions", controller.create);
router.patch("/sessions/:id", controller.update);
export default router;
