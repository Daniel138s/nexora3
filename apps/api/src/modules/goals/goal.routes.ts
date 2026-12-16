import { Router } from "express";
import * as controller from "./goal.controller.js";
import { resolveWorkspaceContext } from "../workspaces/workspace-context.js";

const router = Router();
router.use(resolveWorkspaceContext);

router.get("/", controller.list);
router.post("/", controller.create);
router.get("/:id", controller.get);
router.patch("/:id", controller.update);
router.delete("/:id", controller.remove);

router.get("/:id/milestones", controller.listMilestones);
router.post("/:id/milestones", controller.createMilestone);
router.patch("/:id/milestones/:milestoneId", controller.updateMilestone);
router.delete("/:id/milestones/:milestoneId", controller.removeMilestone);

router.post("/:id/key-results", controller.createKeyResult);
router.patch("/:id/key-results/:keyResultId", controller.updateKeyResult);
router.patch("/:id/key-results/:keyResultId/progress", controller.updateKeyResultValue);
router.delete("/:id/key-results/:keyResultId", controller.removeKeyResult);

export default router;
