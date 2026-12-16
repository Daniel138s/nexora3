import { Router } from "express";
import * as controller from "./task.controller.js";
import * as recurrenceController from "../recurrence/task-recurrence.controller.js";
import { resolveWorkspaceContext } from "../workspaces/workspace-context.js";

const router = Router();
router.use(resolveWorkspaceContext);

router.get("/", controller.list);
router.post("/", controller.create);
router.get("/:id/recurrence", recurrenceController.get);
router.post("/:id/recurrence", recurrenceController.create);
router.patch("/:id/recurrence", recurrenceController.update);
router.delete("/:id/recurrence", recurrenceController.remove);
router.get("/:id", controller.get);
router.patch("/:id", controller.update);
router.delete("/:id", controller.remove);
router.get("/:id/comments", controller.listComments);
router.post("/:id/comments", controller.createComment);
router.patch("/:id/comments/:commentId", controller.updateComment);
router.delete("/:id/comments/:commentId", controller.deleteComment);

export default router;
