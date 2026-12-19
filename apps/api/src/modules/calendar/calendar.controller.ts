import type { RequestHandler } from "express";
import { AppError } from "../../common/errors/app-error.js";
import { created, noContent, ok } from "../../common/http/response.js";
import { parse } from "../../common/http/parse.js";
import { requireUserId } from "../../common/http/auth-user.js";
import { requireWorkspace } from "../workspaces/workspace-context.js";
import * as service from "./calendar.service.js";
import {
  calendarCallbackQuerySchema,
  calendarConnectionIdSchema,
  calendarEventIdSchema,
  calendarEventRangeSchema,
  calendarProviderSchema,
  createExternalCalendarEventSchema,
  updateExternalCalendarEventSchema,
} from "./calendar.schema.js";

export const googleWebhook: RequestHandler = async (req, res) => {
  const accepted = await service.receiveGoogleCalendarPush(req.headers);
  if (!accepted) {
    res.status(401).end();
    return;
  }
  res.status(204).end();
};

export const microsoftWebhook: RequestHandler = async (req, res) => {
  const validationToken = req.query.validationToken;
  if (typeof validationToken === "string") {
    if (!validationToken || validationToken.length > 4096) {
      res.status(400).end();
      return;
    }
    res.status(200).type("text/plain").send(validationToken);
    return;
  }
  const result = await service.receiveMicrosoftCalendarPush(req.body);
  if (result.notifications > 0 && result.accepted === 0) {
    res.status(401).end();
    return;
  }
  res.status(202).end();
};

export const startOAuth: RequestHandler = async (req, res) => {
  const provider = parse(calendarProviderSchema, req.params.provider);
  const workspace = requireWorkspace(req);
  if (workspace.role === "guest") throw new AppError("Guests cannot connect calendars in this workspace", 403, { code: "WORKSPACE_FORBIDDEN" });
  ok(res, await service.createCalendarAuthorizationUrl(requireUserId(req), workspace.id, provider));
};

/** Public OAuth redirect URI. The one-use state binds the callback to its initiating user/workspace. */
export const oauthCallback: RequestHandler = async (req, res) => {
  const provider = parse(calendarProviderSchema, req.params.provider);
  const parsedQuery = parse(calendarCallbackQuerySchema, req.query);
  const query = { ...(parsedQuery.state !== undefined ? { state: parsedQuery.state } : {}), ...(parsedQuery.code !== undefined ? { code: parsedQuery.code } : {}), ...(parsedQuery.error !== undefined ? { error: parsedQuery.error } : {}) };
  const destination = await service.completeCalendarOAuth(provider, query);
  res.redirect(302, destination);
};

export const listConnections: RequestHandler = async (req, res) => {
  ok(res, await service.listCalendarConnections(requireUserId(req), requireWorkspace(req).id));
};

export const sync: RequestHandler = async (req, res) => {
  const { connectionId } = parse(calendarConnectionIdSchema, req.params);
  ok(res, await service.syncCalendarConnection(requireUserId(req), requireWorkspace(req).id, connectionId));
};

export const listEvents: RequestHandler = async (req, res) => {
  const { connectionId } = parse(calendarConnectionIdSchema, req.params);
  const userId = requireUserId(req);
  const workspaceId = requireWorkspace(req).id;
  await service.assertCalendarConnectionAccess(userId, workspaceId, connectionId);
  const query = parse(calendarEventRangeSchema, req.query);
  const { items, meta } = await service.listExternalCalendarEvents(userId, workspaceId, connectionId, query);
  ok(res, items, meta);
};

export const createEvent: RequestHandler = async (req, res) => {
  const { connectionId } = parse(calendarConnectionIdSchema, req.params);
  const workspace = requireWorkspace(req);
  if (workspace.role === "guest") throw new AppError("Guests cannot create external calendar events", 403, { code: "WORKSPACE_FORBIDDEN" });
  created(res, await service.createExternalCalendarEvent(requireUserId(req), workspace.id, connectionId, parse(createExternalCalendarEventSchema, req.body)));
};

export const updateEvent: RequestHandler = async (req, res) => {
  const { connectionId, eventId } = parse(calendarEventIdSchema, req.params);
  const workspace = requireWorkspace(req);
  if (workspace.role === "guest") throw new AppError("Guests cannot update external calendar events", 403, { code: "WORKSPACE_FORBIDDEN" });
  ok(res, await service.updateExternalCalendarEvent(requireUserId(req), workspace.id, connectionId, eventId, parse(updateExternalCalendarEventSchema, req.body)));
};

export const deleteEvent: RequestHandler = async (req, res) => {
  const { connectionId, eventId } = parse(calendarEventIdSchema, req.params);
  const workspace = requireWorkspace(req);
  if (workspace.role === "guest") throw new AppError("Guests cannot delete external calendar events", 403, { code: "WORKSPACE_FORBIDDEN" });
  await service.deleteExternalCalendarEvent(requireUserId(req), workspace.id, connectionId, eventId);
  noContent(res);
};

export const disconnect: RequestHandler = async (req, res) => {
  const { connectionId } = parse(calendarConnectionIdSchema, req.params);
  ok(res, await service.disconnectCalendar(requireUserId(req), requireWorkspace(req).id, connectionId));
};
