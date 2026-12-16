import { z } from "zod";
import { instantSchema, paginationQuerySchema, queryBoolean } from "../../common/http/schemas.js";

export const myWorkSourceSchema = z.enum(["personal", "team"]);
export const myWorkStatusSchema = z.enum(["open", "all", "todo", "in_progress", "done", "cancelled"]);

export const listMyWorkQuerySchema = paginationQuerySchema.extend({
  source: myWorkSourceSchema.optional(),
  workspaceId: z.uuid().optional(),
  projectId: z.uuid().optional(),
  status: myWorkStatusSchema.default("open"),
  priority: z.enum(["low", "medium", "high", "urgent"]).optional(),
  dueAfter: instantSchema.optional(),
  dueBefore: instantSchema.optional(),
  overdue: queryBoolean.optional(),
  q: z.string().trim().min(1).max(100).optional(),
  sort: z.enum(["dueAt", "priority", "createdAt", "updatedAt"]).default("dueAt"),
  order: z.enum(["asc", "desc"]).default("asc"),
}).superRefine((query, ctx) => {
  if (query.dueAfter && query.dueBefore && query.dueAfter > query.dueBefore) {
    ctx.addIssue({
      code: "custom",
      path: ["dueBefore"],
      message: "dueBefore must be after or equal to dueAfter",
    });
  }
  if (query.overdue && query.status !== "open") {
    ctx.addIssue({
      code: "custom",
      path: ["overdue"],
      message: "overdue can only be combined with the open status filter",
    });
  }
});

export type ListMyWorkQuery = z.infer<typeof listMyWorkQuerySchema>;
