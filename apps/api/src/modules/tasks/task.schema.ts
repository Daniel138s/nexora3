import { z } from "zod";
import {
  instantSchema,
  paginationQuerySchema,
  queryBoolean,
} from "../../common/http/schemas.js";

export const taskStatusSchema = z.enum(["todo", "in_progress", "done", "cancelled"]);
export const taskPrioritySchema = z.enum(["low", "medium", "high", "urgent"]);
export const taskDeadlineTypeSchema = z.enum(["hard", "soft"]);
export const taskDemandLevelSchema = z.enum(["low", "medium", "high"]);

const titleSchema = z
  .string()
  .trim()
  .min(1, "Task title is required")
  .max(120, "Task title cannot exceed 120 characters");

const descriptionSchema = z
  .string()
  .trim()
  .max(2000, "Description cannot exceed 2000 characters");

const estimatedMinutesSchema = z.number().int().min(1).max(1440);

export const createTaskSchema = z.object({
  title: titleSchema,
  description: descriptionSchema.optional(),
  status: taskStatusSchema.default("todo"),
  priority: taskPrioritySchema.default("medium"),
  startAt: instantSchema.optional(),
  dueAt: instantSchema.optional(),
  // Keep this aligned with the `Task.deadlineType` column default in schema.prisma:
  // a new task is a soft deadline unless the caller explicitly asks for a hard one
  // (legacy rows that already carry `dueAt` are backfilled to `hard`).
  deadlineType: taskDeadlineTypeSchema.default("soft"),
  estimatedMinutes: estimatedMinutesSchema.optional(),
  assigneeId: z.uuid().optional(),
  parentTaskId: z.uuid().optional(),
  position: z.number().int().min(0).max(1_000_000).optional(),
  labelIds: z.array(z.uuid()).max(30).default([]),
  energyRequirement: taskDemandLevelSchema.default("medium"),
  focusRequirement: taskDemandLevelSchema.default("medium"),
  splitAllowed: z.boolean().default(true),
  dependencyIds: z.array(z.uuid()).max(20).default([]).superRefine((ids, ctx) => { if (new Set(ids).size !== ids.length) ctx.addIssue({ code: "custom", message: "Dependencies must be unique" }); }),
  projectId: z.uuid().optional(),
  goalId: z.uuid().optional(),
  milestoneId: z.uuid().optional(),
  projectMilestoneId: z.uuid().optional(),
}).superRefine((value, ctx) => {
  if (value.startAt && value.dueAt && value.startAt.getTime() >= value.dueAt.getTime()) {
    ctx.addIssue({ code: "custom", path: ["dueAt"], message: "Task end time must be later than its start time" });
  }
});

export const updateTaskSchema = z
  .object({
    title: titleSchema,
    description: descriptionSchema.nullable(),
    status: taskStatusSchema,
    priority: taskPrioritySchema,
    startAt: instantSchema.nullable(),
    dueAt: instantSchema.nullable(),
    deadlineType: taskDeadlineTypeSchema,
    estimatedMinutes: estimatedMinutesSchema.nullable(),
    assigneeId: z.uuid().nullable(),
    parentTaskId: z.uuid().nullable(),
    position: z.number().int().min(0).max(1_000_000),
    labelIds: z.array(z.uuid()).max(30),
    energyRequirement: taskDemandLevelSchema,
    focusRequirement: taskDemandLevelSchema,
    splitAllowed: z.boolean(),
    dependencyIds: z.array(z.uuid()).max(20).superRefine((ids, ctx) => { if (new Set(ids).size !== ids.length) ctx.addIssue({ code: "custom", message: "Dependencies must be unique" }); }),
    projectId: z.uuid().nullable(),
    goalId: z.uuid().nullable(),
    milestoneId: z.uuid().nullable(),
    projectMilestoneId: z.uuid().nullable(),
    version: z.number().int().min(1).optional(),
  })
  .partial()
  .strict();

export const listTasksQuerySchema = paginationQuerySchema.extend({
  status: taskStatusSchema.optional(),
  priority: taskPrioritySchema.optional(),
  projectId: z.uuid().optional(),
  assigneeId: z.uuid().optional(),
  parentTaskId: z.union([z.uuid(), z.literal("root")]).optional(),
  goalId: z.uuid().optional(),
  milestoneId: z.uuid().optional(),
  dueBefore: instantSchema.optional(),
  dueAfter: instantSchema.optional(),
  overdue: queryBoolean.optional(),
  q: z.string().trim().min(1).max(100).optional(),
  sort: z.enum(["createdAt", "updatedAt", "dueAt", "priority"]).default("createdAt"),
  order: z.enum(["asc", "desc"]).default("desc"),
});

export type CreateTaskInput = z.infer<typeof createTaskSchema>;
export type UpdateTaskInput = z.infer<typeof updateTaskSchema>;
export type ListTasksQuery = z.infer<typeof listTasksQuerySchema>;

export const createTaskCommentSchema = z.object({
  body: z.string().trim().min(1).max(5000),
}).strict();

export const updateTaskCommentSchema = createTaskCommentSchema;
export const listTaskCommentsQuerySchema = paginationQuerySchema.extend({ pageSize: z.coerce.number().int().min(1).max(100).default(50) });
