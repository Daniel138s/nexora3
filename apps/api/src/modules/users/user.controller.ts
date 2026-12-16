import type { RequestHandler } from "express";
import { ok } from "../../common/http/response.js";
import { parse } from "../../common/http/parse.js";
import { requireUserId } from "../../common/http/auth-user.js";
import * as userService from "./user.service.js";
import { updatePreferencesSchema, updateProfileSchema } from "./user.schema.js";

export const getMe: RequestHandler = async (req, res) => {
  ok(res, await userService.getUser(requireUserId(req)));
};

export const updateMe: RequestHandler = async (req, res) => {
  const input = parse(updateProfileSchema, req.body);
  ok(res, await userService.updateProfile(requireUserId(req), input));
};

export const getPreferences: RequestHandler = async (req, res) => {
  ok(res, await userService.getPreferences(requireUserId(req)));
};

export const updatePreferences: RequestHandler = async (req, res) => {
  const input = parse(updatePreferencesSchema, req.body);
  ok(res, await userService.updatePreferences(requireUserId(req), input));
};
