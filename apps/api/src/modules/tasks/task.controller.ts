import { z } from "zod";
import type { Request, RequestHandler } from "express";
import { created, noContent, ok } from "../../common/http/response.js";
import { parse } from "../../common/http/parse.js";
import { idParamSchema } from "../../common/http/schemas.js";
import { requireUserId } from "../../common/http/auth-user.js";
import { requireWorkspace } from "../workspaces/workspace-context.js";
import * as commentService from "./task-comment.service.js";
import * as taskService from "./task.service.js";
import { createTaskCommentSchema, createTaskSchema, listTaskCommentsQuerySchema, listTasksQuerySchema, updateTaskCommentSchema, updateTaskSchema } from "./task.schema.js";

function commandOptions(req: Request) {
  const key = req.get("Idempotency-Key");
  return key === undefined ? {} : { idempotencyKey: parse(z.string().trim().min(1).max(200), key) };
}

export const list: RequestHandler = async (req, res) => {
  const query = parse(listTasksQuerySchema, req.query);
  const { items, meta } = await taskService.listTasks(requireUserId(req), query, requireWorkspace(req).id);
  ok(res, items, meta);
};

export const create: RequestHandler = async (req, res) => {
  created(res, await taskService.createTask(requireUserId(req), parse(createTaskSchema, req.body), requireWorkspace(req).id, commandOptions(req)));
};

export const get: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  ok(res, await taskService.getTask(requireUserId(req), id, requireWorkspace(req).id));
};

export const update: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  ok(res, await taskService.updateTask(requireUserId(req), id, parse(updateTaskSchema, req.body), requireWorkspace(req).id, commandOptions(req)));
};

export const remove: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  const version = req.query.version;
  await taskService.deleteTask(requireUserId(req), id, requireWorkspace(req).id, {
    ...commandOptions(req),
    ...(version === undefined ? {} : { expectedVersion: parse(z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(z.number().int()), version) }),
  });
  noContent(res);
};


export const listComments: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  const query = parse(listTaskCommentsQuerySchema, req.query);
  const { items, meta } = await commentService.listTaskComments(requireUserId(req), requireWorkspace(req).id, id, query);
  ok(res, items, meta);
};

export const createComment: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  created(res, await commentService.createTaskComment(requireUserId(req), requireWorkspace(req).id, id, parse(createTaskCommentSchema, req.body).body));
};

export const updateComment: RequestHandler = async (req, res) => {
  const { id, commentId } = parse(idParamSchema.extend({ commentId: idParamSchema.shape.id }), req.params);
  ok(res, await commentService.updateTaskComment(requireUserId(req), requireWorkspace(req).id, id, commentId, parse(updateTaskCommentSchema, req.body).body));
};

export const deleteComment: RequestHandler = async (req, res) => {
  const { id, commentId } = parse(idParamSchema.extend({ commentId: idParamSchema.shape.id }), req.params);
  await commentService.deleteTaskComment(requireUserId(req), requireWorkspace(req).id, id, commentId);
  noContent(res);
};
