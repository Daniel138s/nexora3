import { Router } from "express";
import { ok } from "../../common/http/response.js";
import { requireUserId } from "../../common/http/auth-user.js";
import { getDashboard } from "./dashboard.service.js";
import { resolveWorkspaceContext, requireWorkspace } from "../workspaces/workspace-context.js";

const router = Router();
router.use(resolveWorkspaceContext);

router.get("/", async (req, res) => {
  ok(res, await getDashboard(requireUserId(req), new Date(), requireWorkspace(req).id));
});

export default router;
