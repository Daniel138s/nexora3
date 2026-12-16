import type { RequestHandler } from "express";
import { created, noContent, ok } from "../../common/http/response.js";
import { parse } from "../../common/http/parse.js";
import { requireUserId } from "../../common/http/auth-user.js";
import * as service from "./workspace.service.js";
import {
  acceptInvitationSchema,
  createInvitationSchema,
  createLabelSchema,
  deleteWorkspaceSchema,
  createWorkspaceSchema,
  memberIdSchema,
  paginationSchema,
  updateMemberRoleSchema,
  updateWorkspaceSchema,
  transferOwnershipSchema,
  workspaceIdSchema,
} from "./workspace.schema.js";

export const list: RequestHandler = async (req, res) => {
  ok(res, await service.listWorkspaces(requireUserId(req)));
};

export const create: RequestHandler = async (req, res) => {
  created(res, await service.createWorkspace(requireUserId(req), parse(createWorkspaceSchema, req.body)));
};

export const get: RequestHandler = async (req, res) => {
  const { id } = parse(workspaceIdSchema, req.params);
  ok(res, await service.getWorkspace(requireUserId(req), id));
};

export const update: RequestHandler = async (req, res) => {
  const { id } = parse(workspaceIdSchema, req.params);
  ok(res, await service.updateWorkspace(requireUserId(req), id, parse(updateWorkspaceSchema, req.body)));
};

export const members: RequestHandler = async (req, res) => {
  const { id } = parse(workspaceIdSchema, req.params);
  ok(res, await service.listMembers(requireUserId(req), id));
};

export const invitations: RequestHandler = async (req, res) => {
  const { id } = parse(workspaceIdSchema, req.params);
  ok(res, await service.listInvitations(requireUserId(req), id));
};

export const invite: RequestHandler = async (req, res) => {
  const { id } = parse(workspaceIdSchema, req.params);
  created(res, await service.createInvitation(requireUserId(req), id, parse(createInvitationSchema, req.body)));
};

export const acceptInvitation: RequestHandler = async (req, res) => {
  const { token } = parse(acceptInvitationSchema, req.body);
  ok(res, await service.acceptInvitation(requireUserId(req), token));
};

export const revokeInvitation: RequestHandler = async (req, res) => {
  const { id, invitationId } = parse(workspaceIdSchema.extend({ invitationId: workspaceIdSchema.shape.id }), req.params);
  ok(res, await service.revokeInvitation(requireUserId(req), id, invitationId));
};

export const updateMember: RequestHandler = async (req, res) => {
  const { id, memberId } = parse(memberIdSchema, req.params);
  ok(res, await service.updateMemberRole(requireUserId(req), id, memberId, parse(updateMemberRoleSchema, req.body).role));
};

export const removeMember: RequestHandler = async (req, res) => {
  const { id, memberId } = parse(memberIdSchema, req.params);
  await service.removeMember(requireUserId(req), id, memberId);
  noContent(res);
};

export const transferOwnership: RequestHandler = async (req, res) => {
  const { id } = parse(workspaceIdSchema, req.params);
  const body = parse(transferOwnershipSchema, req.body);
  ok(res, await service.transferOwnership(requireUserId(req), id, body.newOwnerId));
};

export const activity: RequestHandler = async (req, res) => {
  const { id } = parse(workspaceIdSchema, req.params);
  const query = parse(paginationSchema, req.query);
  const { items, meta } = await service.listActivity(requireUserId(req), id, query);
  ok(res, items, meta);
};

export const labels: RequestHandler = async (req, res) => {
  const { id } = parse(workspaceIdSchema, req.params);
  ok(res, await service.listLabels(requireUserId(req), id));
};

export const createLabel: RequestHandler = async (req, res) => {
  const { id } = parse(workspaceIdSchema, req.params);
  created(res, await service.createLabel(requireUserId(req), id, parse(createLabelSchema, req.body)));
};

export const deleteLabel: RequestHandler = async (req, res) => {
  const { id, labelId } = parse(workspaceIdSchema.extend({ labelId: workspaceIdSchema.shape.id }), req.params);
  await service.deleteLabel(requireUserId(req), id, labelId);
  noContent(res);
};

export const deleteWorkspace: RequestHandler = async (req, res) => {
  const { id } = parse(workspaceIdSchema, req.params);
  const body = parse(deleteWorkspaceSchema, req.body);
  await service.deleteWorkspace(requireUserId(req), id, body.confirmName);
  noContent(res);
};
