import { z } from "zod";
import { paginationQuerySchema } from "../../common/http/schemas.js";
import { taskStatusSchema } from "../tasks/task.schema.js";

export const workflowTriggerSchema = z.enum(["task.created", "task.updated", "project.created", "project.updated"]);
const conditionSchema = z.object({
  field: z.enum(["title", "status", "priority", "assigneeId", "projectId"]),
  operator: z.enum(["equals", "not_equals", "contains"]),
  value: z.string().max(500),
}).strict();
export const workflowConditionsSchema = z.array(conditionSchema).max(10);

export const workflowActionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("task.set_status"), status: taskStatusSchema }).strict(),
  z.object({ type: z.literal("task.assign"), assigneeId: z.uuid().nullable() }).strict(),
  z.object({ type: z.literal("project.set_status"), status: z.enum(["active", "archived"]) }).strict(),
  z.object({
    type: z.literal("notification.create"),
    audience: z.enum(["actor", "assignee", "all_members"]),
    title: z.string().trim().min(1).max(180),
    body: z.string().trim().max(1000).optional(),
  }).strict(),
]);
export const workflowActionsSchema = z.array(workflowActionSchema).min(1).max(10);

export const workflowConfigurationSchema = z.object({
  triggerEvent: workflowTriggerSchema,
  actions: workflowActionsSchema,
}).superRefine((value, ctx) => {
  const isTaskTrigger = value.triggerEvent.startsWith("task.");
  const isProjectTrigger = value.triggerEvent.startsWith("project.");
  value.actions.forEach((action, index) => {
    if (isTaskTrigger && action.type === "project.set_status") {
      ctx.addIssue({ code: "custom", path: ["actions", index], message: "Project actions require a project trigger" });
    }
    if (isProjectTrigger && (action.type === "task.set_status" || action.type === "task.assign")) {
      ctx.addIssue({ code: "custom", path: ["actions", index], message: "Task actions require a task trigger" });
    }
  });
});

const workflowBaseSchema = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(1000).optional(),
  triggerEvent: workflowTriggerSchema,
  conditions: workflowConditionsSchema.default([]),
  actions: workflowActionsSchema,
  isEnabled: z.boolean().default(true),
}).strict();

function validateWorkflowActions(value: { triggerEvent?: z.infer<typeof workflowTriggerSchema> | undefined; actions?: z.infer<typeof workflowActionSchema>[] | undefined }, ctx: z.RefinementCtx) {
  if (!value.triggerEvent || !value.actions) return;
  const result = workflowConfigurationSchema.safeParse({ triggerEvent: value.triggerEvent, actions: value.actions });
  if (!result.success) {
    for (const issue of result.error.issues) ctx.addIssue({ ...issue, path: issue.path });
  }
}

export const createWorkflowSchema = workflowBaseSchema.superRefine(validateWorkflowActions);
export const updateWorkflowSchema = workflowBaseSchema.partial().strict().superRefine(validateWorkflowActions).refine((value) => Object.keys(value).length > 0, {
  message: "At least one field is required",
});

export const workflowListQuerySchema = paginationQuerySchema.extend({
  enabled: z.enum(["true", "false"]).transform((value) => value === "true").optional(),
});

export const workflowRunListQuerySchema = paginationQuerySchema;

export type CreateWorkflowInput = z.infer<typeof createWorkflowSchema>;
export type UpdateWorkflowInput = z.infer<typeof updateWorkflowSchema>;
export type WorkflowAction = z.infer<typeof workflowActionSchema>;
export type WorkflowCondition = z.infer<typeof conditionSchema>;
