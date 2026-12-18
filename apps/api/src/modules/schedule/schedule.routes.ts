import { Router } from "express";
import * as controller from "./schedule.controller.js";
import * as behaviorEventController from "./behavior-event.controller.js";
import { resolveWorkspaceContext } from "../workspaces/workspace-context.js";

const router = Router();
router.use(resolveWorkspaceContext);

router.get("/adaptive-profile", controller.adaptiveProfile);
router.get("/behavior-profile", controller.behaviorProfile);
router.get("/predictive-profile", controller.predictiveProfile);
router.post("/behavior-events", behaviorEventController.record);
router.get("/calendar", controller.calendarFeed);
router.get("/blocks", controller.listBlocks);
router.post("/blocks", controller.createBlock);
router.get("/blocks/:id", controller.getBlock);
router.patch("/blocks/:id", controller.updateBlock);
router.delete("/blocks/:id", controller.removeBlock);

// Legacy workspace-scoped proposal routes retained for compatibility. The product UI uses
// /my-work/plans so personal and team tasks share one planning snapshot and commit path.
router.post("/propose", controller.propose);
router.post("/adaptive-propose", controller.adaptivePropose);
router.post("/adaptive/propose", controller.adaptivePropose);
router.post("/commit", controller.commit);
router.post("/adaptive-commit", controller.adaptiveCommit);
router.post("/sweep-missed", controller.sweep);
router.post("/changesets/:id/revert", controller.revertChangeSet);

export default router;
