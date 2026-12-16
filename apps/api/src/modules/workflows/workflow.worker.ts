import { logger } from "../../infrastructure/logger.js";
import { prisma, type Prisma } from "../../infrastructure/prisma.js";
import { canTransition } from "../tasks/task-status.js";
import { enqueueWorkspaceEvent } from "./workspace-events.js";
import { notifyTaskAssignee } from "../tasks/task-notifications.js";
import { workflowActionsSchema, workflowConditionsSchema, type WorkflowAction, type WorkflowCondition } from "./workflow.schema.js";
import { autoScheduleNewTaskFromEvent } from "../my-work/scheduling.service.js";

type JsonRecord = Record<string, unknown>;

function record(value: unknown): JsonRecord {
  return value && typeof value === "object" && !Array.isArray(value) ? value as JsonRecord : {};
}

function matchesConditions(conditions: WorkflowCondition[], payload: JsonRecord): boolean {
  return conditions.every((condition) => {
    const actual = payload[condition.field];
    const expected = condition.value;
    if (condition.operator === "equals") return String(actual ?? "") === expected;
    if (condition.operator === "not_equals") return String(actual ?? "") !== expected;
    if (condition.operator === "contains") return typeof actual === "string" && actual.toLowerCase().includes(expected.toLowerCase());
    return false;
  });
}

function jsonValue(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value ?? null)) as Prisma.InputJsonValue;
}

async function executeAction(
  tx: Prisma.TransactionClient,
  workflow: { id: string; workspaceId: string },
  event: { id: string; actorId: string | null; entityId: string; entityType: string; payload: unknown },
  action: WorkflowAction,
  actionIndex: number,
) {
  const payload = record(event.payload);
  const depth = typeof payload.workflowDepth === "number" ? payload.workflowDepth : 0;
  const nextDepth = depth + 1;
  const actorId = event.actorId;

  if (action.type === "task.set_status" || action.type === "task.assign") {
    if (event.entityType !== "task") throw new Error("Task action received a non-task event");
    const task = await tx.task.findFirst({ where: { id: event.entityId, workspaceId: workflow.workspaceId } });
    if (!task) return { skipped: "task_missing" };
    const data: Prisma.TaskUncheckedUpdateInput = {};
    if (action.type === "task.set_status") {
      if (task.status !== action.status && !canTransition(task.status, action.status)) return { skipped: "invalid_status_transition" };
      data.status = action.status;
      if (action.status !== task.status) data.completedAt = action.status === "done" ? new Date() : null;
    } else {
      if (action.assigneeId) {
        const member = await tx.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId: workflow.workspaceId, userId: action.assigneeId } }, select: { userId: true } });
        if (!member) throw new Error("Workflow assignee is not a workspace member");
      }
      data.assigneeId = action.assigneeId;
    }
    if (Object.keys(data).length > 0) {
      await tx.task.update({ where: { id: task.id }, data: { ...data, version: { increment: 1 } } });
    }
    if (action.type === "task.assign" && action.assigneeId && action.assigneeId !== task.assigneeId) {
      await notifyTaskAssignee(tx, { workspaceId: workflow.workspaceId, actorId, recipientId: action.assigneeId, taskId: task.id, taskTitle: task.title, projectId: task.projectId, type: "task_reassigned" });
    }
    await tx.workspaceActivity.create({
      data: { workspaceId: workflow.workspaceId, actorId, action: `workflow.${action.type}`, entityType: "task", entityId: task.id, metadata: jsonValue({ workflowId: workflow.id }) },
    });
    const updated = await tx.task.findUniqueOrThrow({ where: { id: task.id }, select: { id: true, title: true, status: true, priority: true, assigneeId: true, projectId: true, dueAt: true } });
    await enqueueWorkspaceEvent(tx, {
      workspaceId: workflow.workspaceId,
      actorId,
      eventType: "task.updated",
      entityType: "task",
      entityId: task.id,
      payload: { ...updated, dueAt: updated.dueAt?.toISOString() ?? null, source: "workflow", originWorkflowId: workflow.id, workflowDepth: nextDepth },
    });
    return { taskId: task.id, action: action.type };
  }

  if (action.type === "project.set_status") {
    if (event.entityType !== "project") throw new Error("Project action received a non-project event");
    const project = await tx.project.findFirst({ where: { id: event.entityId, workspaceId: workflow.workspaceId }, select: { id: true, name: true, status: true, priority: true, dueAt: true } });
    if (!project) return { skipped: "project_missing" };
    await tx.project.update({ where: { id: project.id }, data: { status: action.status } });
    await tx.workspaceActivity.create({ data: { workspaceId: workflow.workspaceId, actorId, action: "workflow.project.set_status", entityType: "project", entityId: project.id, metadata: { workflowId: workflow.id, status: action.status } } });
    await enqueueWorkspaceEvent(tx, {
      workspaceId: workflow.workspaceId,
      actorId,
      eventType: "project.updated",
      entityType: "project",
      entityId: project.id,
      payload: { ...project, status: action.status, dueAt: project.dueAt?.toISOString() ?? null, source: "workflow", originWorkflowId: workflow.id, workflowDepth: nextDepth },
    });
    return { projectId: project.id, action: action.type };
  }

  const candidates = action.audience === "all_members"
    ? await tx.workspaceMember.findMany({ where: { workspaceId: workflow.workspaceId }, select: { userId: true } })
    : action.audience === "actor"
      ? actorId ? [{ userId: actorId }] : []
      : typeof payload.assigneeId === "string" ? [{ userId: payload.assigneeId }] : [];
  const memberIds = candidates.length === 0 ? [] : (await tx.workspaceMember.findMany({
    where: { workspaceId: workflow.workspaceId, userId: { in: candidates.map((item) => item.userId) } },
    select: { userId: true },
  })).map((member) => member.userId);
  const actorMembership = actorId ? await tx.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId: workflow.workspaceId, userId: actorId } },
    select: { userId: true },
  }) : null;
  if (memberIds.length > 0) {
    await tx.workspaceNotification.createMany({
      data: memberIds.map((recipientId) => ({
        workspaceId: workflow.workspaceId,
        recipientId,
        actorId: actorMembership?.userId ?? null,
        type: "workflow",
        title: action.title,
        ...(action.body ? { body: action.body } : {}),
        data: jsonValue({ workflowId: workflow.id, eventId: event.id, entityType: event.entityType, entityId: event.entityId }),
        dedupeKey: `${workflow.id}:${event.id}:${actionIndex}:${recipientId}`,
      })),
      skipDuplicates: true,
    });
  }
  return { notificationsCreated: memberIds.length };
}

async function runWorkflow(workflow: { id: string; workspaceId: string; conditions: unknown; actions: unknown }, event: { id: string; actorId: string | null; entityType: string; entityId: string; payload: unknown }) {
  const payload = record(event.payload);
  if (payload.originWorkflowId === workflow.id) return;
  if (typeof payload.workflowDepth === "number" && payload.workflowDepth >= 3) return;
  const conditions = workflowConditionsSchema.safeParse(workflow.conditions);
  const parsedActions = workflowActionsSchema.safeParse(workflow.actions);
  if (!conditions.success || !parsedActions.success) throw new Error("Workflow configuration failed runtime validation");
  if (!matchesConditions(conditions.data, payload)) return;
  const actions = parsedActions.data;

  const run = await prisma.workflowRun.upsert({
    where: { workflowId_eventId: { workflowId: workflow.id, eventId: event.id } },
    create: { workspaceId: workflow.workspaceId, workflowId: workflow.id, eventId: event.id, status: "queued", input: jsonValue(payload) },
    update: {},
  });
  if (run.status === "completed" || run.status === "cancelled") return;
  if (run.attempts >= 3) {
    await prisma.workflowRun.update({ where: { id: run.id }, data: { status: "failed", error: "workflow_retry_limit_exceeded", finishedAt: new Date() } });
    return;
  }
  await prisma.workflowRun.update({ where: { id: run.id }, data: { status: "processing", attempts: { increment: 1 }, startedAt: new Date(), error: null } });

  try {
    await prisma.$transaction(async (tx) => {
      const output: unknown[] = [];
      for (const [index, action] of actions.entries()) {
        output.push(await executeAction(tx, workflow, event, action, index));
      }
      // Commit the run status in the same transaction as its actions. A worker crash
      // cannot leave committed side effects paired with a still-processing run.
      await tx.workflowRun.update({ where: { id: run.id }, data: { status: "completed", result: jsonValue(output), finishedAt: new Date(), error: null } });
    });
  } catch (error) {
    await prisma.workflowRun.update({ where: { id: run.id }, data: { status: "failed", error: (error instanceof Error ? error.message : "workflow_failed").slice(0, 1000), finishedAt: new Date() } });
    throw error;
  }
}

async function processEvent(eventId: string) {
  const event = await prisma.workspaceEvent.findUnique({ where: { id: eventId } });
  if (!event) return;
  try {
    const workflows = await prisma.workflow.findMany({ where: { workspaceId: event.workspaceId, triggerEvent: event.eventType, isEnabled: true } });
    let workflowFailure: unknown;
    for (const workflow of workflows) {
      try {
        await runWorkflow(workflow, event);
      } catch (error) {
        workflowFailure = workflowFailure ?? error;
        logger.error({ err: error, workflowId: workflow.id, eventId }, "Workflow execution failed");
      }
    }
    if (workflowFailure) throw workflowFailure;

    // Automatic scheduling is a built-in, user-opt-in reaction to new tasks.
    // It runs after workspace workflows and shares the same durable event retry
    // boundary; the scheduler itself remains deterministic and provider-free.
    if (event.eventType === "task.created" && event.entityType === "task") {
      const scheduling = await autoScheduleNewTaskFromEvent({
        taskId: event.entityId,
        workspaceId: event.workspaceId,
        eventId: event.id,
      });
      if (scheduling.status === "scheduled") {
        logger.info({ eventId, taskId: event.entityId, blockId: scheduling.blockId }, "New task automatically scheduled");
      } else if (scheduling.status === "unscheduled") {
        logger.info({ eventId, taskId: event.entityId, reason: scheduling.reason }, "New task could not be automatically scheduled");
      }
    }

    await prisma.workspaceEvent.update({ where: { id: eventId }, data: { status: "processed", processedAt: new Date(), lockedAt: null, lastError: null } });
  } catch (error) {
    const attempts = event.attempts;
    await prisma.workspaceEvent.update({
      where: { id: eventId },
      data: {
        status: attempts >= 5 ? "failed" : "pending",
        availableAt: new Date(Date.now() + Math.min(60, 2 ** attempts) * 1000),
        lockedAt: null,
        lastError: (error instanceof Error ? error.message : "event_processing_failed").slice(0, 500),
      },
    });
    throw error;
  }
}

export async function processWorkspaceEventBatch(batchSize = 20) {
  const staleBefore = new Date(Date.now() - 5 * 60 * 1000);
  await prisma.workspaceEvent.updateMany({
    where: { status: "processing", attempts: { gte: 5 }, lockedAt: { lt: staleBefore } },
    data: { status: "failed", lockedAt: null, lastError: "max_attempts_exceeded" },
  });
  const claimed = await prisma.$queryRaw<Array<{ id: string }>>`
    WITH candidates AS (
      SELECT "id" FROM "WorkspaceEvent"
      WHERE (
        ("status" = 'pending'::"WorkspaceEventStatus" AND "availableAt" <= CURRENT_TIMESTAMP)
        OR ("status" = 'processing'::"WorkspaceEventStatus" AND "lockedAt" < CURRENT_TIMESTAMP - INTERVAL '5 minutes')
      )
      AND "attempts" < 5
      AND ("lockedAt" IS NULL OR "lockedAt" < CURRENT_TIMESTAMP - INTERVAL '5 minutes')
      ORDER BY "availableAt" ASC, "createdAt" ASC
      FOR UPDATE SKIP LOCKED
      LIMIT ${batchSize}
    )
    UPDATE "WorkspaceEvent" AS e
    SET "status" = 'processing'::"WorkspaceEventStatus",
        "lockedAt" = CURRENT_TIMESTAMP,
        "attempts" = e."attempts" + 1
    FROM candidates
    WHERE e."id" = candidates."id"
    RETURNING e."id"
  `;
  for (const item of claimed) {
    try {
      await processEvent(item.id);
    } catch (error) {
      logger.warn({ err: error, eventId: item.id }, "Workspace event will be retried or marked failed");
    }
  }
  return claimed.length;
}

export function startWorkflowWorker(pollMs = 1000) {
  let stopped = false;
  let running = false;
  const tick = async () => {
    if (stopped || running) return;
    running = true;
    try {
      await processWorkspaceEventBatch();
    } catch (error) {
      logger.error({ err: error }, "Workflow worker tick failed");
    } finally {
      running = false;
    }
  };
  void tick();
  const timer = setInterval(() => void tick(), pollMs);
  timer.unref();
  return async () => {
    stopped = true;
    clearInterval(timer);
    while (running) await new Promise((resolve) => setTimeout(resolve, 25));
  };
}

export async function pruneWorkflowHistory(now = new Date()) {
  const cutoff = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);
  const result = await prisma.workspaceEvent.deleteMany({
    where: { status: { in: ["processed", "failed"] }, createdAt: { lt: cutoff } },
  });
  return result.count;
}
