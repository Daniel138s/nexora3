import { z } from "zod";

export const workspaceNameSchema = z.string().trim().min(2).max(100);
export const workspaceIdSchema = z.object({ id: z.uuid() });
export const memberIdSchema = z.object({ id: z.uuid(), memberId: z.uuid() });

export const createWorkspaceSchema = z.object({
  name: workspaceNameSchema,
  timezone: z.string().trim().min(1).max(64).optional(),
});

export const updateWorkspaceSchema = z.object({
  name: workspaceNameSchema.optional(),
  timezone: z.string().trim().min(1).max(64).optional(),
}).strict().refine((value) => Object.keys(value).length > 0, { message: "At least one field is required" });

export const createInvitationSchema = z.object({
  email: z.email().transform((value) => value.trim().toLowerCase()),
  role: z.enum(["admin", "member", "guest"]).default("member"),
});

export const acceptInvitationSchema = z.object({ token: z.string().min(32).max(200) });

export const updateMemberRoleSchema = z.object({ role: z.enum(["admin", "member", "guest"]) });
export const transferOwnershipSchema = z.object({ newOwnerId: z.uuid() });
export const deleteWorkspaceSchema = z.object({ confirmName: workspaceNameSchema });

export const createLabelSchema = z.object({
  name: z.string().trim().min(1).max(48),
  color: z.enum(["slate", "red", "orange", "amber", "green", "teal", "blue", "indigo", "violet", "pink"]).default("slate"),
});

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export type CreateWorkspaceInput = z.infer<typeof createWorkspaceSchema>;
export type UpdateWorkspaceInput = z.infer<typeof updateWorkspaceSchema>;
export type CreateInvitationInput = z.infer<typeof createInvitationSchema>;
