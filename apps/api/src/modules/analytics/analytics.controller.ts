import type { RequestHandler } from "express";
import { ok } from "../../common/http/response.js";
import { requireUserId } from "../../common/http/auth-user.js";
import { requireWorkspace } from "../workspaces/workspace-context.js";
import * as service from "./analytics.service.js";

export const overview: RequestHandler = async (req, res) => {
  ok(res, await service.getWorkspaceOverview(requireUserId(req), requireWorkspace(req).id));
};

export const capacity: RequestHandler = async (req, res) => {
  ok(res, await service.getTeamCapacity(requireUserId(req), requireWorkspace(req).id));
};


export const teamIntelligence: RequestHandler = async (req, res) => {
  ok(res, await service.getTeamIntelligence(requireUserId(req), requireWorkspace(req).id));
};
