import { logger } from "../../infrastructure/logger.js";
import { prisma } from "../../infrastructure/prisma.js";
import { lockUserMutation } from "../../common/utils/lock-user.js";
import { toLocalIsoDate } from "../../common/utils/time.js";
import { assertPlanCapacity } from "../billing/entitlements.js";
import { enqueueWorkspaceEvent } from "../workflows/workspace-events.js";
import { notifyTaskAssignee } from "../tasks/task-notifications.js";
import { nextTaskOccurrence } from "./task-recurrence.time.js";
import { enqueueScheduleTrigger } from "../schedule/schedule-trigger.service.js";

function dateOnly(value: Date) { return value.toISOString().slice(0, 10); }

export async function processDueTaskRecurrences(batchSize = 25, now = new Date()) {
  const due = await prisma.taskRecurrence.findMany({
    where: { isActive: true, nextRunAt: { lte: now }, OR: [{ retryAt: null }, { retryAt: { lte: now } }] },
    orderBy: [{ nextRunAt: "asc" }, { id: "asc" }],
    take: batchSize,
    select: { id: true, nextRunAt: true },
  });
  let generated = 0;
  for (const candidate of due) {
    const claimed = await prisma.taskRecurrence.updateMany({
      where: {
        id: candidate.id,
        isActive: true,
        nextRunAt: candidate.nextRunAt,
        AND: [{ OR: [{ retryAt: null }, { retryAt: { lte: now } }] }, { OR: [{ lockedAt: null }, { lockedAt: { lt: new Date(now.getTime() - 10 * 60 * 1000) } }] }],
      },
      data: { lockedAt: now },
    });
    if (claimed.count !== 1) continue;
    try {
      const didGenerate = await prisma.$transaction(async (tx) => {
        const recurrence = await tx.taskRecurrence.findUnique({
          where: { id: candidate.id },
          include: {
            workspace: { select: { id: true, ownerId: true, type: true, timezone: true } },
            templateTask: { select: {
              id: true, title: true, description: true, priority: true, estimatedMinutes: true,
              projectId: true, projectMilestoneId: true, assigneeId: true, position: true,
              energyRequirement: true, focusRequirement: true, splitAllowed: true,
            } },
          },
        });
        if (!recurrence || !recurrence.isActive) return false;
        const creatorMembership = await tx.workspaceMember.findUnique({
          where: { workspaceId_userId: { workspaceId: recurrence.workspaceId, userId: recurrence.createdById } },
          select: { role: true },
        });
        if (!creatorMembership || creatorMembership.role === "guest") {
          await tx.taskRecurrence.update({ where: { id: recurrence.id }, data: { isActive: false, lockedAt: null, lastError: "creator_no_longer_authorized" } });
          return false;
        }
        if (recurrence.maxOccurrences !== null && recurrence.generatedCount >= recurrence.maxOccurrences) {
          await tx.taskRecurrence.update({ where: { id: recurrence.id }, data: { isActive: false, lockedAt: null } });
          return false;
        }
        const scheduledFor = recurrence.nextRunAt;
        const scheduledLocalDate = toLocalIsoDate(scheduledFor, recurrence.timezone);
        if (recurrence.endDate && scheduledLocalDate > dateOnly(recurrence.endDate)) {
          await tx.taskRecurrence.update({ where: { id: recurrence.id }, data: { isActive: false, lockedAt: null } });
          return false;
        }
        await lockUserMutation(tx, recurrence.workspace.ownerId);
        const activeCount = await tx.task.count({ where: { workspace: { ownerId: recurrence.workspace.ownerId }, status: { in: ["todo", "in_progress"] } } });
        await assertPlanCapacity(tx, recurrence.workspace.ownerId, "activeTasks", activeCount);

        const template = recurrence.templateTask;
        const assigneeMembership = template.assigneeId ? await tx.workspaceMember.findUnique({
          where: { workspaceId_userId: { workspaceId: recurrence.workspaceId, userId: template.assigneeId } },
          select: { userId: true },
        }) : null;
        const task = await tx.task.create({
          data: {
            workspaceId: recurrence.workspaceId,
            userId: recurrence.createdById,
            title: template.title,
            description: template.description,
            status: "todo",
            priority: template.priority,
            startAt: null,
            dueAt: scheduledFor,
            estimatedMinutes: template.estimatedMinutes,
            projectId: template.projectId,
            projectMilestoneId: template.projectMilestoneId,
            assigneeId: assigneeMembership?.userId ?? null,
            position: template.position,
            energyRequirement: template.energyRequirement,
            focusRequirement: template.focusRequirement,
            splitAllowed: template.splitAllowed,
          },
        });
        await tx.taskRecurrenceOccurrence.create({ data: { recurrenceId: recurrence.id, taskId: task.id, scheduledFor } });
        const schedulingUserId = recurrence.workspace.type === "personal" ? recurrence.workspace.ownerId : task.assigneeId;
        if (schedulingUserId) {
          if (schedulingUserId !== recurrence.workspace.ownerId) await lockUserMutation(tx, schedulingUserId);
          await enqueueScheduleTrigger(tx, {
            userId: schedulingUserId,
            workspaceId: recurrence.workspaceId,
            type: "task_created",
            ...(task.dueAt ? { scopeEnd: task.dueAt } : {}),
            payload: { taskId: task.id, workspaceType: recurrence.workspace.type, source: "task_recurrence" },
          });
        }
        await notifyTaskAssignee(tx, { workspaceId: recurrence.workspaceId, actorId: recurrence.createdById, recipientId: task.assigneeId, taskId: task.id, taskTitle: task.title, projectId: task.projectId, type: "task_assigned" });
        await tx.workspaceActivity.create({
          data: { workspaceId: recurrence.workspaceId, actorId: recurrence.createdById, action: "task.recurrence_generated", entityType: "task", entityId: task.id, metadata: { recurrenceId: recurrence.id, templateTaskId: template.id } },
        });
        await enqueueWorkspaceEvent(tx, {
          workspaceId: recurrence.workspaceId,
          actorId: recurrence.createdById,
          eventType: "task.created",
          entityType: "task",
          entityId: task.id,
          payload: { taskId: task.id, title: task.title, status: task.status, priority: task.priority, assigneeId: task.assigneeId, projectId: task.projectId, dueAt: task.dueAt?.toISOString() ?? null, source: "recurrence", recurrenceId: recurrence.id, workflowDepth: 0 },
        });

        const rule = {
          frequency: recurrence.frequency,
          interval: recurrence.interval,
          weekdays: recurrence.weekdays,
          dayOfMonth: recurrence.dayOfMonth,
          startDate: dateOnly(recurrence.startDate),
          endDate: recurrence.endDate ? dateOnly(recurrence.endDate) : null,
        };
        const nextRunAt = nextTaskOccurrence(rule, recurrence.localTime, recurrence.timezone, new Date(scheduledFor.getTime() + 1000));
        const generatedCount = recurrence.generatedCount + 1;
        const reachedLimit = recurrence.maxOccurrences !== null && generatedCount >= recurrence.maxOccurrences;
        await tx.taskRecurrence.update({
          where: { id: recurrence.id },
          data: {
            generatedCount,
            ...(nextRunAt ? { nextRunAt } : {}),
            isActive: Boolean(nextRunAt) && !reachedLimit,
            lockedAt: null,
            retryAt: null,
            lastError: null,
          },
        });
        return true;
      });
      if (didGenerate) generated += 1;
    } catch (error) {
      logger.error({ err: error, recurrenceId: candidate.id }, "Recurring task generation failed");
      await prisma.taskRecurrence.updateMany({
        where: { id: candidate.id },
        data: { lockedAt: null, retryAt: new Date(now.getTime() + 15 * 60 * 1000), lastError: (error instanceof Error ? error.message : "recurrence_generation_failed").slice(0, 500) },
      }).catch(() => undefined);
    }
  }
  return { checked: due.length, generated };
}

export function startTaskRecurrenceWorker(pollMs = 60_000) {
  let stopped = false;
  let running = false;
  const tick = async () => {
    if (stopped || running) return;
    running = true;
    try {
      const result = await processDueTaskRecurrences();
      if (result.generated > 0) logger.info(result, "Recurring tasks generated");
    } catch (error) {
      logger.error({ err: error }, "Task recurrence worker tick failed");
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
