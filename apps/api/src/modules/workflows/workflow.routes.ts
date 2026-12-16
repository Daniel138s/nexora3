import { Router } from "express";
import { resolveWorkspaceContext } from "../workspaces/workspace-context.js";
import * as controller from "./workflow.controller.js";

const router = Router();
router.use(resolveWorkspaceContext);
router.get("/", controller.list);
router.post("/", controller.create);
router.get("/:id/runs", controller.runs);
router.patch("/:id", controller.update);
router.delete("/:id", controller.remove);
export default router;
