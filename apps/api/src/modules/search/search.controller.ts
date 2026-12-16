import type { RequestHandler } from "express";
import { ok } from "../../common/http/response.js";
import { parse } from "../../common/http/parse.js";
import { requireUserId } from "../../common/http/auth-user.js";
import { requireWorkspace } from "../workspaces/workspace-context.js";
import { workspaceSearchQuerySchema } from "./search.schema.js";
import { searchWorkspace } from "./search.service.js";

export const search: RequestHandler = async (req, res) => {
  const query = parse(workspaceSearchQuerySchema, req.query);
  ok(res, await searchWorkspace(requireUserId(req), requireWorkspace(req).id, query));
};
