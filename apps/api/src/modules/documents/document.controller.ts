import type { RequestHandler } from "express";
import { created, ok } from "../../common/http/response.js";
import { parse } from "../../common/http/parse.js";
import { idParamSchema, paginationQuerySchema } from "../../common/http/schemas.js";
import { requireUserId } from "../../common/http/auth-user.js";
import { requireWorkspace } from "../workspaces/workspace-context.js";
import * as service from "./document.service.js";
import { createDocumentSchema, listDocumentsQuerySchema, updateDocumentSchema } from "./document.schema.js";

export const list: RequestHandler = async (req, res) => {
  const query = parse(listDocumentsQuerySchema, req.query);
  const { items, meta } = await service.listDocuments(requireUserId(req), requireWorkspace(req).id, query);
  ok(res, items, meta);
};

export const create: RequestHandler = async (req, res) => {
  created(res, await service.createDocument(requireUserId(req), requireWorkspace(req).id, parse(createDocumentSchema, req.body)));
};

export const get: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  ok(res, await service.getDocument(requireUserId(req), requireWorkspace(req).id, id));
};

export const update: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  ok(res, await service.updateDocument(requireUserId(req), requireWorkspace(req).id, id, parse(updateDocumentSchema, req.body)));
};

export const revisions: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  const query = parse(paginationQuerySchema, req.query);
  const { items, meta } = await service.listDocumentRevisions(requireUserId(req), requireWorkspace(req).id, id, query);
  ok(res, items, meta);
};
