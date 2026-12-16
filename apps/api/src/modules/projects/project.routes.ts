import { Router } from "express";
import * as controller from "./project.controller.js";
import * as planningController from "./project-planning.controller.js";
import { resolveWorkspaceContext } from "../workspaces/workspace-context.js";

const router = Router();
router.use(resolveWorkspaceContext);

router.get("/", controller.list);
router.post("/", controller.create);
router.get("/:id/timeline", planningController.timeline);
router.get("/:id/milestones", planningController.milestones);
router.post("/:id/milestones", planningController.createMilestone);
router.patch("/:id/milestones/:milestoneId", planningController.updateMilestone);
router.delete("/:id/milestones/:milestoneId", planningController.deleteMilestone);
router.get("/:id", controller.get);
router.patch("/:id", controller.update);
router.delete("/:id", controller.remove);

export default router;
