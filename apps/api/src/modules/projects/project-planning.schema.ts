import { z } from "zod";
import { instantSchema } from "../../common/http/schemas.js";

export const projectMilestoneStatusSchema = z.enum(["pending", "in_progress", "done"]);

export const createProjectMilestoneSchema = z.object({
  name: z.string().trim().min(1).max(160),
  description: z.string().trim().max(5000).nullable().optional(),
  startAt: instantSchema.nullable().optional(),
  dueAt: instantSchema.nullable().optional(),
  status: projectMilestoneStatusSchema.default("pending"),
  position: z.number().int().min(0).max(1_000_000).default(0),
}).strict().refine((value) => !value.startAt || !value.dueAt || value.startAt <= value.dueAt, {
  message: "startAt must be before or equal to dueAt",
  path: ["dueAt"],
});

export const updateProjectMilestoneSchema = z.object({
  name: z.string().trim().min(1).max(160),
  description: z.string().trim().max(5000).nullable(),
  startAt: instantSchema.nullable(),
  dueAt: instantSchema.nullable(),
  status: projectMilestoneStatusSchema,
  position: z.number().int().min(0).max(1_000_000),
}).partial().strict().refine((value) => Object.keys(value).length > 0, { message: "At least one field is required" })
  .refine((value) => !value.startAt || !value.dueAt || value.startAt <= value.dueAt, {
    message: "startAt must be before or equal to dueAt",
    path: ["dueAt"],
  });

export const projectTimelineQuerySchema = z.object({
  from: instantSchema.optional(),
  to: instantSchema.optional(),
}).refine((value) => !value.from || !value.to || value.from < value.to, {
  message: "from must be earlier than to",
  path: ["to"],
});

export type CreateProjectMilestoneInput = z.infer<typeof createProjectMilestoneSchema>;
export type UpdateProjectMilestoneInput = z.infer<typeof updateProjectMilestoneSchema>;
