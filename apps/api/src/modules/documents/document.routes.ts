import { Router } from "express";
import { resolveWorkspaceContext } from "../workspaces/workspace-context.js";
import * as controller from "./document.controller.js";

const router = Router();
router.use(resolveWorkspaceContext);
router.get("/", controller.list);
router.post("/", controller.create);
router.get("/:id", controller.get);
router.patch("/:id", controller.update);
router.get("/:id/revisions", controller.revisions);
export default router;
