import { Router } from "express";
import { resolveWorkspaceContext } from "../workspaces/workspace-context.js";
import * as controller from "./notification.controller.js";

const router = Router();
router.use(resolveWorkspaceContext);
router.get("/", controller.list);
router.get("/unread-count", controller.unreadCount);
router.post("/read-all", controller.markAllRead);
router.patch("/:id/read", controller.markRead);
router.delete("/:id", controller.remove);
export default router;
