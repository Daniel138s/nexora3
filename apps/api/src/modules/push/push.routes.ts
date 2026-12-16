import { Router } from "express";
import * as controller from "./push.controller.js";

const router = Router();
router.get("/config", controller.config);
router.post("/subscriptions", controller.subscribe);
router.post("/unsubscribe", controller.unsubscribe);
router.post("/test", controller.test);
export default router;
