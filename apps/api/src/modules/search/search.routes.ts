import { Router } from "express";
import { resolveWorkspaceContext } from "../workspaces/workspace-context.js";
import { search } from "./search.controller.js";

const router = Router();
router.use(resolveWorkspaceContext);
router.get("/", search);
export default router;
