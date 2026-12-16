import { Router } from "express";
import * as controller from "./reminder.controller.js";
import { resolveWorkspaceContext } from "../workspaces/workspace-context.js";

const router = Router();
router.use(resolveWorkspaceContext);
router.get("/due", controller.due);
router.get("/", controller.list);
router.post("/", controller.create);
router.patch("/:id", controller.update);
router.delete("/:id", controller.cancel);
export default router;
