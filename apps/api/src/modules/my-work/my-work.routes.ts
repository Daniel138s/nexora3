import { Router } from "express";
import * as controller from "./my-work.controller.js";

const router = Router();

// Deliberately does not use resolveWorkspaceContext: My Work is user-scoped
// and aggregates every Workspace the authenticated user can access.
router.get("/overview", controller.overview);
router.get("/items", controller.listItems);
router.get("/next-actions", controller.nextActions);
router.post("/plans/propose", controller.proposeSchedule);
router.post("/reschedule/propose", controller.proposeReschedule);
router.get("/plans/:id", controller.getSchedulePlan);
router.post("/plans/:id/commit", controller.commitSchedulePlan);
router.post("/plans/:id/reject", controller.rejectSchedulePlan);

export default router;
