import { z } from "zod";
import { isoDateSchema, paginationQuerySchema } from "../../common/http/schemas.js";

// ---------- Plans produced by the model (validated before use) ----------

export const planTaskSchema = z.object({
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().max(1000).optional(),
  estimatedMinutes: z.number().int().min(5).max(600),
  priority: z.enum(["low", "medium", "high"]),
  dueDate: isoDateSchema.optional(),
});

export const planMilestoneSchema = z.object({
  title: z.string().trim().min(1).max(160),
  description: z.string().trim().max(1000).optional(),
  dueDate: isoDateSchema,
  tasks: z.array(planTaskSchema).min(1).max(15),
});

export const planKeyResultSchema = z.object({
  title: z.string().trim().min(1).max(160),
  description: z.string().trim().max(1000).optional(),
  unit: z.string().trim().min(1).max(32),
  direction: z.enum(["increase", "decrease", "maintain"]),
  startValue: z.number().finite(),
  currentValue: z.number().finite(),
  targetValue: z.number().finite(),
  weight: z.number().finite().positive().max(1000),
}).refine((value) => value.direction !== "increase" || value.targetValue > value.startValue, { path: ["targetValue"], message: "Increasing Key Results need a target above the baseline" })
  .refine((value) => value.direction !== "decrease" || value.targetValue < value.startValue, { path: ["targetValue"], message: "Decreasing Key Results need a target below the baseline" });

export const goalPlanSchema = z
  .object({
    title: z.string().trim().min(1).max(160),
    successCriteria: z.string().trim().min(1).max(1000),
    deadline: isoDateSchema,
    assumptions: z.array(z.string().trim().max(300)).max(10),
    uncertainties: z.array(z.string().trim().max(300)).max(10),
    keyResults: z.array(planKeyResultSchema).max(10).default([]),
    milestones: z.array(planMilestoneSchema).min(1).max(12),
  })
  .refine((plan) => plan.milestones.reduce((n, m) => n + m.tasks.length, 0) <= 100, {
    message: "A plan cannot contain more than 100 tasks",
    path: ["milestones"],
  });

export const replanSchema = z.object({
  summary: z.string().trim().min(1).max(1000),
  assumptions: z.array(z.string().trim().max(300)).max(10),
  adjustments: z
    .array(
      z.object({
        taskId: z.uuid(),
        newDueDate: isoDateSchema,
        reason: z.string().trim().max(300),
      }),
    )
    .max(100),
});

export const clarifySchema = z.object({
  questions: z
    .array(
      z.object({
        id: z.string().trim().min(1).max(20),
        question: z.string().trim().min(1).max(300),
        why: z.string().trim().max(300),
      }),
    )
    .min(1)
    .max(5),
});

export type GoalPlan = z.infer<typeof goalPlanSchema>;
export type Replan = z.infer<typeof replanSchema>;

// ---------- HTTP request schemas ----------

const answersSchema = z
  .array(z.object({ question: z.string().trim().max(300), answer: z.string().trim().max(1000) }))
  .max(10);

export const clarifyRequestSchema = z.object({
  goal: z.string().trim().min(5).max(2000),
  deadline: isoDateSchema.optional(),
});

export const planRequestSchema = z.object({
  goal: z.string().trim().min(5).max(2000),
  deadline: isoDateSchema,
  milestoneWeeks: z.number().int().min(1).max(12).optional(),
  goalContextId: z.uuid().optional(),
  currentLevel: z.string().trim().max(1000).optional(),
  constraints: z.string().trim().max(1000).optional(),
  weeklyHours: z.number().min(1).max(100).optional(),
  period: z.enum(["weekly", "monthly", "quarterly", "yearly", "custom"]).optional(),
  answers: answersSchema.optional(),
});

export const replanRequestSchema = z.object({
  reason: z.string().trim().max(1000).optional(),
});

export const listDraftsQuerySchema = paginationQuerySchema.extend({
  status: z.enum(["draft", "applied", "rejected"]).optional(),
});

export const updateDraftSchema = z.object({ plan: z.unknown() });

const chatMessagesSchema = z
  .array(
    z.object({
      role: z.enum(["user", "assistant"]),
      content: z.string().trim().min(1).max(8000),
    }),
  )
  .min(1)
  .max(20)
  .refine((messages) => messages[messages.length - 1]?.role === "user", {
    message: "The last message must come from the user",
  });

// New clients send only the latest message. The server loads the trusted,
// persisted history. The messages shape remains supported for older clients.
export const chatSchema = z.union([
  // Keep the explicit regenerate variant before the ordinary message variant:
  // Zod objects strip unknown keys by default, so the order is significant.
  z.object({ conversationId: z.uuid(), regenerate: z.literal(true), message: z.string().trim().min(1).max(8000).optional() }),
  z.object({ conversationId: z.uuid().optional(), message: z.string().trim().min(1).max(8000) }),
  z.object({ messages: chatMessagesSchema }),
]);

export const createConversationSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
});
export const updateConversationSchema = z.object({
  title: z.string().trim().min(1).max(120),
});
export const listConversationsQuerySchema = paginationQuerySchema;
export const listConversationMessagesQuerySchema = paginationQuerySchema.extend({ pageSize: z.coerce.number().int().min(1).max(100).default(50) });

export const listActionsQuerySchema = paginationQuerySchema.extend({
  status: z.enum(["pending", "executing", "executed", "rejected", "failed"]).optional(),
});

export const createAgentRunSchema = z.object({
  objective: z.string().trim().min(8, "Describe the mission in at least 8 characters").max(2000),
});

export const replyAgentRunSchema = z.object({
  message: z.string().trim().min(1, "A response is required").max(2000),
}).strict();

export const listAgentRunsQuerySchema = paginationQuerySchema.extend({
  status: z.enum(["queued", "running", "waiting_approval", "waiting_input", "completed", "failed", "cancelled"]).optional(),
});

export type PlanRequest = z.infer<typeof planRequestSchema>;
export type ClarifyRequest = z.infer<typeof clarifyRequestSchema>;


export const createMemorySchema = z.object({
  content: z.string().trim().min(3).max(500),
  category: z.enum(["general", "preference", "goal", "work", "study"]).optional(),
});
export const updateMemorySchema = z.object({
  content: z.string().trim().min(3).max(500).optional(),
  category: z.enum(["general", "preference", "goal", "work", "study"]).optional(),
}).refine((value) => value.content !== undefined || value.category !== undefined);
