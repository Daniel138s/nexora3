import { Router } from "express";
import * as controller from "./user.controller.js";

const router = Router();

router.get("/me", controller.getMe);
router.patch("/me", controller.updateMe);
router.get("/me/preferences", controller.getPreferences);
router.patch("/me/preferences", controller.updatePreferences);

export default router;
