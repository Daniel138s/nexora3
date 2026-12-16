import { Router } from "express";
import * as controller from "./assistant.controller.js";

const router = Router();
router.get("/today", controller.today);
router.get("/briefings", controller.listBriefings);
router.patch("/briefings/:id/read", controller.markRead);
export default router;
