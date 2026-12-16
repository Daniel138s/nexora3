import { z } from "zod";
import { instantSchema, paginationQuerySchema } from "../../common/http/schemas.js";

export const projectStatusSchema = z.enum(["active", "archived"]);
export const projectPrioritySchema = z.enum(["low", "medium", "high", "urgent"]);
const colorSchema = z.string().trim().regex(/^#[0-9a-fA-F]{6}$|^(slate|red|orange|amber|green|teal|blue|indigo|violet|pink)$/).optional();

export const createProjectSchema = z.object({
  name: z.string().trim().min(1).max(160),
  description: z.string().trim().max(5000).optional(),
  priority: projectPrioritySchema.default("medium"),
  ownerId: z.uuid().optional(),
  color: colorSchema,
  startAt: instantSchema.optional(),
  dueAt: instantSchema.optional(),
  position: z.number().int().min(0).max(1_000_000).optional(),
}).strict();

export const updateProjectSchema = z.object({
  name: z.string().trim().min(1).max(160),
  description: z.string().trim().max(5000).nullable(),
  status: projectStatusSchema,
  priority: projectPrioritySchema,
  ownerId: z.uuid().nullable(),
  color: z.string().trim().regex(/^#[0-9a-fA-F]{6}$|^(slate|red|orange|amber|green|teal|blue|indigo|violet|pink)$/).nullable(),
  startAt: instantSchema.nullable(),
  dueAt: instantSchema.nullable(),
  position: z.number().int().min(0).max(1_000_000),
}).partial().strict().refine((value) => Object.keys(value).length > 0, { message: "At least one field is required" });

export const listProjectsQuerySchema = paginationQuerySchema.extend({
  status: projectStatusSchema.optional(),
  priority: projectPrioritySchema.optional(),
  q: z.string().trim().min(1).max(100).optional(),
});

export type CreateProjectInput = z.infer<typeof createProjectSchema>;
export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;
export type ListProjectsQuery = z.infer<typeof listProjectsQuerySchema>;
