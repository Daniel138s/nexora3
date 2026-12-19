import { AppError } from "../../common/errors/app-error.js";
import { env } from "../../config/env.js";
import { lockUserMutation } from "../../common/utils/lock-user.js";
import { localDate } from "../../common/utils/time.js";
import { logger } from "../../infrastructure/logger.js";
import { prisma, type Prisma } from "../../infrastructure/prisma.js";
import type { ScheduleBlockStatus } from "../../generated/prisma/client.js";
import { availabilitySchema, DEFAULT_AVAILABILITY } from "../users/availability.js";
import { assertScheduleBlocksWithinPolicy, assertTaskDependenciesScheduledBefore, assertUserCalendarConnectionsFresh } from "./schedule-policy.js";
import { planSchedule, type PlannerChangeSet, type PlannerExistingBlock, type PlannerResult } from "./planner.js";
import { enqueueScheduleTrigger, type ScheduleTriggerType } from "./schedule-trigger.service.js";
import { evaluateAutomaticReplanPolicy } from "./schedule-replan.policy.js";

type Tx = Prisma.TransactionClient;
type BlockSnapshot = {
  id: string;
  workspaceId: string;
  userId: string;
  taskId: string | null;
  title: string;
  startsAt: string;
  endsAt: string;
  status: ScheduleBlockStatus;
  lockedByUser: boolean;
  createdByAI: boolean;
  version: number;
};

function toJson(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value ?? null)) as Prisma.InputJsonValue;
}

function snapshotBlock(block: {
  id: string;
  workspaceId: string;
  userId: string;
  taskId: string | null;
  title: string;
  startsAt: Date;
  endsAt: Date;
  status: ScheduleBlockStatus;
  lockedByUser: boolean;
  createdByAI: boolean;
  version: number;
}): BlockSnapshot {
  return {
    id: block.id,
    workspaceId: block.workspaceId,
    userId: block.userId,
    taskId: block.taskId,
    title: block.title,
    startsAt: block.startsAt.toISOString(),
    endsAt: block.endsAt.toISOString(),
    status: block.status,
    lockedByUser: block.lockedByUser,
    createdByAI: block.createdByAI,
    version: block.version,
  };
}

function reasonForTriggers(triggers: Array<{ type: ScheduleTriggerType }>) {
  const types = [...new Set(triggers.map((trigger) => trigger.type))].sort();
  const fa = types.map((type) => ({
    task_created: "وظیفه‌ای اضافه شد",
    task_updated: "اطلاعات زمان‌بندی وظیفه تغییر کرد",
    task_overrun: "زمان بلوک تمام شد و وظیفه باز مانده است",
    block_missed: "یک بلوک برنامه از دست رفت",
    external_calendar_changed: "رویداد تقویم خارجی تغییر کرد",
    availability_changed: "ساعات دسترسی یا ظرفیت تغییر کرد",
    focus_session_completed: "جلسهٔ تمرکز پایان یافت",
    manual_replan: "بازچینی دستی درخواست شد",
  })[type]);
  const en = types.map((type) => ({
    task_created: "A task was added",
    task_updated: "Task scheduling details changed",
    task_overrun: "A block ended while its task remained open",
    block_missed: "A schedule block was missed",
    external_calendar_changed: "An external calendar event changed",
    availability_changed: "Availability or daily capacity changed",
    focus_session_completed: "A focus session completed",
    manual_replan: "A manual replan was requested",
  })[type]);
  return { fa: fa.join("؛ "), en: en.join("; ") };
}

function serializeChangeSet(
  changeSet: PlannerChangeSet,
  result: PlannerResult,
  directApplyBlockedReason?: string,
) {
  return JSON.parse(JSON.stringify({
    ...changeSet,
    overflow: result.overflow,
    unscheduled: result.unscheduled,
    warnings: result.warnings,
    ...(directApplyBlockedReason ? { directApplyBlockedReason } : {}),
  })) as Prisma.InputJsonValue;
}

function localDayNumber(date: Date, timezone: string): number {
  const local = localDate(date, timezone);
  return Math.floor(Date.UTC(local.year, local.month - 1, local.day) / 86_400_000);
}

function countChanges(changeSet: PlannerChangeSet): number {
  return changeSet.added.length + changeSet.moved.length + changeSet.removed.length;
}

async function buildReplan(tx: Tx, userId: string, triggers: Array<{
  id: string;
  workspaceId: string;
  type: ScheduleTriggerType;
  scopeStart: Date | null;
  scopeEnd: Date | null;
  payload: Prisma.JsonValue;
}>, now: Date) {
  let calendarFresh = true;
  try {
    await assertUserCalendarConnectionsFresh(tx, userId, now);
  } catch (error) {
    if (!(error instanceof AppError) || error.code !== "CALENDAR_SYNC_REQUIRED") throw error;
    calendarFresh = false;
  }
  const [user, preference, memberships] = await Promise.all([
    tx.user.findUniqueOrThrow({ where: { id: userId }, select: { timezone: true } }),
    tx.userPreference.findUnique({ where: { userId }, select: { automationLevel: true, availability: true, maxDailyWorkMinutes: true, bufferMinutes: true, locale: true } }),
    tx.workspaceMember.findMany({
      where: { userId, role: { not: "guest" } },
      select: { workspaceId: true, role: true, workspace: { select: { id: true, type: true, ownerId: true } } },
      orderBy: [{ joinedAt: "asc" }, { workspaceId: "asc" }],
    }),
  ]);
  const personalIds = memberships.filter((item) => item.workspace.type === "personal" && item.workspace.ownerId === userId).map((item) => item.workspaceId);
  const teamIds = memberships.filter((item) => item.workspace.type === "team").map((item) => item.workspaceId);
  const clauses: Prisma.TaskWhereInput[] = [];
  if (personalIds.length > 0) clauses.push({ workspaceId: { in: personalIds }, userId });
  if (teamIds.length > 0) clauses.push({ workspaceId: { in: teamIds }, assigneeId: userId });

  const requestedEnd = triggers.reduce((latest, trigger) => Math.max(latest, trigger.scopeEnd?.getTime() ?? 0), 0);
  const horizonDays = requestedEnd > now.getTime()
    ? Math.max(1, Math.min(30, Math.ceil((requestedEnd - now.getTime()) / 86_400_000)))
    : 14;
  const horizonEnd = new Date(now.getTime() + (horizonDays + 1) * 86_400_000);
  const parsedAvailability = availabilitySchema.safeParse(preference?.availability);
  const availabilityValid = parsedAvailability.success;
  const availability = parsedAvailability.success ? parsedAvailability.data : DEFAULT_AVAILABILITY;
  const [taskRows, blockRows, externalEvents] = await Promise.all([
    clauses.length > 0
      ? tx.task.findMany({
          where: { status: { in: ["todo", "in_progress"] }, OR: clauses },
          orderBy: [{ dueAt: { sort: "asc", nulls: "last" } }, { priority: "desc" }, { id: "asc" }],
          take: 501,
          select: {
            id: true, userId: true, workspaceId: true, title: true, status: true, version: true, priority: true, startAt: true, dueAt: true,
            deadlineType: true, estimatedMinutes: true, energyRequirement: true, focusRequirement: true, splitAllowed: true,
            assigneeId: true, workspace: { select: { type: true, ownerId: true } },
            dependencies: { select: { dependsOn: { select: { id: true, title: true, status: true } } } },
          },
        })
      : Promise.resolve([]),
    tx.scheduleBlock.findMany({
      where: { userId, status: { in: ["planned", "completed"] }, startsAt: { lt: horizonEnd }, endsAt: { gt: now } },
      orderBy: [{ startsAt: "asc" }, { id: "asc" }],
      select: {
        id: true, workspaceId: true, userId: true, taskId: true, title: true, startsAt: true, endsAt: true,
        status: true, lockedByUser: true, createdByAI: true, version: true,
        task: { select: { status: true } },
      },
    }),
    tx.calendarExternalEvent.findMany({
      where: { connection: { userId, status: "active" }, status: { not: "cancelled" }, startAt: { lt: horizonEnd }, endAt: { gt: now } },
      select: { startAt: true, endAt: true },
      orderBy: [{ startAt: "asc" }, { id: "asc" }],
    }),
  ]);
  if (taskRows.length > 500) throw AppError.unprocessable("Automatic replanning is limited to 500 open tasks; narrow the task scope before retrying.");

  const taskIds = new Set(taskRows.map((task) => task.id));
  const plannerBlocks: PlannerExistingBlock[] = blockRows
    .filter((block) => block.status === "planned" && block.taskId && taskIds.has(block.taskId) && block.task?.status !== "done" && block.task?.status !== "cancelled")
    .map((block) => ({
      id: block.id, taskId: block.taskId, title: block.title, startsAt: block.startsAt, endsAt: block.endsAt,
      lockedByUser: block.lockedByUser, createdByAI: block.createdByAI,
    }));
  const consideredBlockIds = new Set(plannerBlocks.map((block) => block.id));
  const otherBusy = blockRows.filter((block) => !consideredBlockIds.has(block.id)).map((block) => ({ start: block.startsAt, end: block.endsAt }));
  const frozenCutoff = now.getTime() + env.SCHEDULE_FROZEN_WINDOW_MINUTES * 60_000;
  const fixedMinutesByTask = new Map<string, number>();
  for (const block of plannerBlocks) {
    if (block.lockedByUser || !block.createdByAI || block.startsAt.getTime() <= frozenCutoff) {
      const minutes = Math.ceil((block.endsAt.getTime() - block.startsAt.getTime()) / 60_000);
      fixedMinutesByTask.set(block.taskId!, (fixedMinutesByTask.get(block.taskId!) ?? 0) + minutes);
    }
  }
  const movableMinutesByTask = new Map<string, number>();
  for (const block of plannerBlocks) {
    if (!block.lockedByUser && block.createdByAI && block.startsAt.getTime() > frozenCutoff) {
      const minutes = Math.ceil((block.endsAt.getTime() - block.startsAt.getTime()) / 60_000);
      movableMinutesByTask.set(block.taskId!, (movableMinutesByTask.get(block.taskId!) ?? 0) + minutes);
    }
  }
  const tasks = taskRows.map((task) => {
    const fixedMinutes = fixedMinutesByTask.get(task.id) ?? 0;
    const movableMinutes = movableMinutesByTask.get(task.id) ?? 0;
    const estimate = task.estimatedMinutes === null
      ? fixedMinutes > 0 ? 0 : movableMinutes > 0 ? movableMinutes : null
      : Math.max(0, task.estimatedMinutes - fixedMinutes);
    return {
      id: task.id,
      title: task.title,
      priority: task.priority,
      startAt: task.startAt,
      dueAt: task.dueAt,
      deadlineType: task.deadlineType,
      estimatedMinutes: estimate,
      energyRequirement: task.energyRequirement,
      focusRequirement: task.focusRequirement,
      splitAllowed: task.splitAllowed,
      dependencies: task.dependencies.map((item) => item.dependsOn),
    };
  });

  const result = planSchedule({
    now,
    timezone: user.timezone,
    availability,
    tasks,
    busy: [...otherBusy, ...externalEvents.map((event) => ({ start: event.startAt, end: event.endAt }))],
    horizonDays,
    maxDailyMinutes: preference?.maxDailyWorkMinutes ?? 360,
    bufferMinutes: preference?.bufferMinutes ?? 10,
    replanning: {
      existingBlocks: plannerBlocks,
      frozenWindowMinutes: env.SCHEDULE_FROZEN_WINDOW_MINUTES,
      useSlack: true,
      reason: reasonForTriggers(triggers),
    },
  });
  if (!calendarFresh) result.warnings.push("A connected calendar is stale or needs reconnection; this schedule must be reviewed and cannot be applied automatically.");
  if (!availabilityValid) result.warnings.push("Availability settings could not be validated; the default availability was used for this proposal.");

  return {
    result,
    userId,
    calendarFresh,
    availabilityValid,
    tasks: taskRows,
    blocks: blockRows,
    externalEvents,
    memberships,
    timezone: user.timezone,
    availability,
    maxDailyWorkMinutes: preference?.maxDailyWorkMinutes ?? 360,
    automationLevel: preference?.automationLevel ?? "suggest",
    locale: preference?.locale ?? "fa",
    horizonEnd,
    triggerIds: triggers.map((trigger) => trigger.id),
    newTaskIds: [...new Set(triggers.filter((trigger) => trigger.type === "task_created").flatMap((trigger) => {
      const payload = trigger.payload && typeof trigger.payload === "object" && !Array.isArray(trigger.payload)
        ? trigger.payload as Prisma.JsonObject
        : {};
      const eventIds = Array.isArray(payload.events)
        ? payload.events.flatMap((event) => {
            if (!event || typeof event !== "object" || Array.isArray(event)) return [];
            const taskId = (event as Prisma.JsonObject).taskId;
            return typeof taskId === "string" ? [taskId] : [];
          })
        : [];
      return [...(typeof payload.taskId === "string" ? [payload.taskId] : []), ...eventIds];
    }))],
    triggerWorkspaceId: triggers[0]?.workspaceId,
  };
}

function evaluateDirectApply(input: Awaited<ReturnType<typeof buildReplan>>, now: Date, automaticAppliesThisHour: number) {
  const changeSet = input.result.changeSet;
  if (!changeSet) return { allowed: false, reason: "The planner did not produce a change set." };
  const taskById = new Map(input.tasks.map((task) => [task.id, task] as const));
  const originalById = new Map(input.blocks.map((block) => [block.id, block] as const));
  const frozenCutoff = now.getTime() + env.SCHEDULE_FROZEN_WINDOW_MINUTES * 60_000;
  let onlyOwnAiBlocksChanged = true;
  let noOtherAssigneeAffected = true;
  let allChangesWithinOneDay = true;
  let allBlocksMeetDeadlines = true;

  for (const change of [...changeSet.moved, ...changeSet.removed]) {
    const original = originalById.get(change.blockId);
    const task = taskById.get(change.taskId);
    if (!original || !task || !original.createdByAI || original.lockedByUser || original.startsAt.getTime() <= frozenCutoff) {
      onlyOwnAiBlocksChanged = false;
    }
    if (task && (task.workspace.type !== "personal" || task.workspace.ownerId !== input.userId || task.userId !== input.userId)) {
      noOtherAssigneeAffected = false;
    }
    if (!task) noOtherAssigneeAffected = false;
  }
  for (const change of changeSet.added) {
    const task = taskById.get(change.taskId);
    if (!task || task.workspace.type !== "personal" || task.workspace.ownerId !== input.userId || task.userId !== input.userId) {
      noOtherAssigneeAffected = false;
    }
  }
  for (const change of changeSet.moved) {
    const dayShift = localDayNumber(change.toStart, input.timezone) - localDayNumber(change.fromStart, input.timezone);
    if (dayShift < 0 || dayShift > 1) allChangesWithinOneDay = false;
  }
  for (const block of input.result.blocks) {
    const task = taskById.get(block.taskId);
    if (task?.dueAt && block.endsAt.getTime() > task.dueAt.getTime()) allBlocksMeetDeadlines = false;
  }

  const onlyNewTaskPlacements = changeSet.added.length > 0
    && changeSet.moved.length === 0
    && changeSet.removed.length === 0
    && changeSet.added.every((change) => input.newTaskIds.includes(change.taskId));
  const onlyAiBlockMoves = changeSet.moved.length > 0
    && changeSet.added.length === 0
    && changeSet.removed.length === 0;
  return evaluateAutomaticReplanPolicy({
    automationLevel: input.automationLevel,
    onlyNewTaskPlacements,
    onlyAiBlockMoves,
    changedBlockCount: countChanges(changeSet),
    maxChangedBlocks: env.SCHEDULE_AUTO_MAX_CHANGED_BLOCKS,
    overflowCount: input.result.overflow.length,
    unscheduledTaskCount: input.result.unscheduled.length,
    hourlyLimitReached: automaticAppliesThisHour >= env.SCHEDULE_AUTO_REPLAN_MAX_PER_HOUR,
    onlyOwnAiBlocksChanged,
    allChangesWithinOneDay,
    allBlocksMeetDeadlines,
    noOtherAssigneeAffected,
    // The planner is deterministic; the transactional policy check below is the final verifier.
    allHardConstraintsSatisfied: input.calendarFresh && input.availabilityValid,
  });
}

async function validatePlanConstraints(tx: Tx, userId: string, input: Awaited<ReturnType<typeof buildReplan>>, now: Date) {
  const blocks = input.result.blocks;
  if (blocks.length === 0) return;
  const plannerBlockIds = input.result.changeSet
    ? [...new Set([...input.blocks.filter((block) => block.taskId && input.tasks.some((task) => task.id === block.taskId)).map((block) => block.id)])]
    : [];
  const otherScheduleBlocks = await tx.scheduleBlock.findMany({
    where: { userId, status: { in: ["planned", "completed"] }, id: { notIn: plannerBlockIds }, startsAt: { lt: input.horizonEnd }, endsAt: { gt: now } },
    select: { startsAt: true, endsAt: true },
  });
  const busy = [
    ...otherScheduleBlocks.map((block) => ({ start: block.startsAt, end: block.endsAt })),
    ...input.externalEvents.map((event) => ({ start: event.startAt, end: event.endAt })),
  ];
  for (const block of blocks) {
    if (busy.some((item) => block.startsAt < item.end && block.endsAt > item.start)) {
      throw AppError.conflict("The replan overlaps an external or user-created calendar commitment", "SCHEDULE_CONFLICT");
    }
  }
  assertScheduleBlocksWithinPolicy(blocks.map((block) => ({ taskId: block.taskId, startsAt: block.startsAt, endsAt: block.endsAt })), {
    timezone: input.timezone,
    availability: input.availability,
    maxDailyWorkMinutes: input.maxDailyWorkMinutes,
    busy,
  }, now);

  const changedTaskIds = [...new Set(blocks.map((block) => block.taskId))];
  const deps = await tx.task.findMany({
    where: { id: { in: changedTaskIds } },
    select: { id: true, title: true, dependencies: { select: { dependsOn: { select: { id: true, title: true, status: true } } } } },
  });
  const existingDependencyIds = [...new Set(deps.flatMap((task) => task.dependencies.filter((dep) => dep.dependsOn.status !== "done").map((dep) => dep.dependsOn.id)))];
  const protectedBlockIds = input.blocks.map((block) => block.id);
  const existingDependencyBlocks = existingDependencyIds.length > 0
    ? await tx.scheduleBlock.findMany({ where: { userId, taskId: { in: existingDependencyIds }, status: "planned", endsAt: { gt: now }, id: { notIn: protectedBlockIds } }, select: { taskId: true, endsAt: true } })
    : [];
  assertTaskDependenciesScheduledBefore(
    blocks.map((block) => ({ taskId: block.taskId, startsAt: block.startsAt, endsAt: block.endsAt })),
    deps.map((task) => ({ id: task.id, title: task.title, dependencies: task.dependencies.map((dep) => dep.dependsOn) })),
    existingDependencyBlocks,
  );
}

async function applyPlannerChanges(
  tx: Tx,
  userId: string,
  input: Awaited<ReturnType<typeof buildReplan>>,
  now: Date,
  automatic: boolean,
  directApplyBlockedReason?: string,
) {
  const changeSet = input.result.changeSet!;
  const oldIds = [...new Set([...changeSet.moved.map((item) => item.blockId), ...changeSet.removed.map((item) => item.blockId)])];
  const oldById = new Map(input.blocks.filter((block) => oldIds.includes(block.id)).map((block) => [block.id, block] as const));
  const beforeSnapshot = [...oldById.values()].map(snapshotBlock);
  const taskById = new Map(input.tasks.map((task) => [task.id, task] as const));
  const afterIds: string[] = [];
  if (automatic) {
    for (const change of changeSet.moved) {
      const current = oldById.get(change.blockId);
      if (!current) throw AppError.conflict("A schedule block changed while replanning", "SCHEDULE_REPLAN_STALE");
      const changed = await tx.scheduleBlock.updateMany({
        where: { id: current.id, userId, version: current.version, status: "planned", createdByAI: true, lockedByUser: false },
        data: { startsAt: change.toStart, endsAt: change.toEnd, version: { increment: 1 } },
      });
      if (changed.count !== 1) throw AppError.conflict("A schedule block changed while replanning", "SCHEDULE_REPLAN_STALE");
      afterIds.push(current.id);
    }
    for (const change of changeSet.removed) {
      const current = oldById.get(change.blockId);
      if (!current) throw AppError.conflict("A schedule block changed while replanning", "SCHEDULE_REPLAN_STALE");
      const changed = await tx.scheduleBlock.updateMany({ where: { id: current.id, userId, version: current.version }, data: { status: "cancelled", version: { increment: 1 } } });
      if (changed.count !== 1) throw AppError.conflict("A schedule block changed while replanning", "SCHEDULE_REPLAN_STALE");
      afterIds.push(current.id);
    }
    for (const change of changeSet.added) {
      const task = taskById.get(change.taskId);
      if (!task || task.workspace.type !== "personal" || task.workspace.ownerId !== userId) {
        throw AppError.conflict("Only the user's own personal tasks can be auto-applied", "SCHEDULE_REPLAN_SCOPE_CHANGED");
      }
      const created = await tx.scheduleBlock.create({
        data: {
          userId,
          workspaceId: task.workspaceId,
          taskId: task.id,
          title: task.title,
          startsAt: change.startsAt,
          endsAt: change.endsAt,
          createdByAI: true,
          lockedByUser: false,
        },
      });
      afterIds.push(created.id);
    }
  }
  const afterRows = automatic && afterIds.length > 0
    ? await tx.scheduleBlock.findMany({ where: { id: { in: afterIds }, userId }, orderBy: [{ startsAt: "asc" }, { id: "asc" }] })
    : [];
  const afterSnapshot = afterRows.map(snapshotBlock);
  const status = automatic ? "applied" as const : "proposed" as const;
  const change = await tx.scheduleChangeSet.create({
    data: {
      userId,
      workspaceId: input.triggerWorkspaceId ?? null,
      status,
      automatic,
      actor: automatic ? "ai_auto" : "ai_proposal",
      triggerIds: input.triggerIds,
      changeSet: serializeChangeSet(changeSet, input.result, directApplyBlockedReason),
      beforeSnapshot: toJson(beforeSnapshot),
      afterSnapshot: toJson(afterSnapshot),
      taskSnapshot: toJson(input.tasks.map((task) => ({ id: task.id, version: task.version, status: task.status, assigneeId: task.assigneeId, dueAt: task.dueAt?.toISOString() ?? null, deadlineType: task.deadlineType, estimatedMinutes: task.estimatedMinutes }))),
      movedBlockCount: changeSet.moved.length,
      unscheduledTaskCount: input.result.overflow.length,
      totalTaskCount: input.result.summary.tasksConsidered,
      ...(automatic ? { appliedAt: now } : { expiresAt: new Date(now.getTime() + 7 * 86_400_000) }),
    },
  });
  if (automatic) {
    await tx.auditLog.create({
      data: {
        userId,
        actor: "ai_auto",
        action: "schedule.auto_applied",
        entity: "ScheduleChangeSet",
        entityId: change.id,
        metadata: toJson({ actor: "ai_auto", triggerIds: input.triggerIds, changeCount: countChanges(changeSet) }),
      },
    });
  }
  const summary = `${changeSet.added.length} added, ${changeSet.moved.length} moved, ${changeSet.removed.length} removed`;
  await createReplanNotification(tx, userId, input.triggerWorkspaceId, change.id, automatic ? "applied" : "proposed", input.locale, summary);
  return { change, beforeSnapshot, afterSnapshot };
}

async function createReplanNotification(
  tx: Tx,
  userId: string,
  workspaceId: string | undefined,
  changeSetId: string,
  state: "proposed" | "applied" | "undone",
  locale: string,
  summary?: string,
) {
  let notificationWorkspaceId = workspaceId;
  if (!notificationWorkspaceId) {
    const personal = await tx.workspace.findFirst({ where: { ownerId: userId, type: "personal" }, select: { id: true } });
    notificationWorkspaceId = personal?.id;
  }
  if (!notificationWorkspaceId) return;
  const isFa = locale === "fa";
  await tx.workspaceNotification.createMany({
    data: [{
      workspaceId: notificationWorkspaceId,
      recipientId: userId,
      actorId: null,
      type: "schedule_replan",
      title: state === "applied"
        ? (isFa ? "برنامه به‌روزرسانی شد" : "Schedule updated")
        : state === "undone"
          ? (isFa ? "بازچینی برنامه برگردانده شد" : "Schedule changes were undone")
          : (isFa ? "پیشنهاد بازچینی برنامه آماده است" : "A schedule replan proposal is ready"),
      body: state === "applied"
        ? (isFa ? `خلاصه: ${summary ?? "تغییرات برنامه اعمال شد"}؛ برای بازگردانی از Undo استفاده کنید.` : `Summary: ${summary ?? "schedule changes applied"}. Use Undo to restore the previous schedule.`)
        : state === "undone"
          ? (isFa ? "بلوک‌های برنامه به وضعیت پیش از بازچینی بازگشتند." : "Schedule blocks were restored to their pre-replan state.")
          : (isFa ? "پیشنهاد جدید آمادهٔ بررسی است و هنوز هیچ بلوکی تغییر نکرده است." : "A new proposal is ready for review; no blocks have been changed."),
      data: toJson({
        scheduleChangeSetId: changeSetId,
        applied: state === "applied",
        undoAvailable: state === "applied",
        ...(summary ? { summary } : {}),
        ...(state === "applied" ? { action: { type: "undo_schedule_change", changeSetId } } : {}),
      }),
      dedupeKey: `schedule-replan:${changeSetId}:${state}`,
    }],
    skipDuplicates: true,
  });
}

async function processUserTriggers(userId: string, now: Date) {
  const debounceBefore = new Date(now.getTime() - env.SCHEDULE_REPLAN_DEBOUNCE_MS);
  return prisma.$transaction(async (tx) => {
    await lockUserMutation(tx, userId);
    const triggers = await tx.scheduleTrigger.findMany({
      where: { userId, processedAt: null, createdAt: { lte: debounceBefore }, OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: 100,
    });
    if (triggers.length === 0) return { processed: 0, applied: false, proposed: false };
    const explicitRequest = triggers.some((trigger) => trigger.type === "manual_replan");
    const preference = await tx.userPreference.findUnique({ where: { userId }, select: { automationLevel: true } });
    if ((preference?.automationLevel ?? "suggest") === "manual" && !explicitRequest) {
      await tx.scheduleTrigger.updateMany({
        where: { id: { in: triggers.map((trigger) => trigger.id) }, userId, processedAt: null },
        data: { processedAt: now, lastError: null, nextAttemptAt: null },
      });
      return { processed: triggers.length, applied: false, proposed: false };
    }
    const input = await buildReplan(tx, userId, triggers, now);
    const changes = input.result.changeSet;
    if (!changes) throw new Error("Planner did not produce a change set for a replan request");
    const changedCount = countChanges(changes);
    let applied = false;
    let proposed = false;
    if (changedCount > 0 || input.result.overflow.length > 0) {
      const previousAutoApplies = await tx.scheduleChangeSet.count({
        where: { userId, automatic: true, status: "applied", createdAt: { gte: new Date(now.getTime() - 60 * 60_000) } },
      });
      let eligibility = evaluateDirectApply(input, now, previousAutoApplies);
      if (eligibility.allowed) {
        try {
          await validatePlanConstraints(tx, userId, input, now);
        } catch (error) {
          eligibility = { allowed: false, reason: error instanceof Error ? error.message : "A hard schedule constraint could not be verified." };
        }
      }
      if (eligibility.allowed) {
        await applyPlannerChanges(tx, userId, input, now, true);
        applied = true;
      } else {
        // A low-confidence/disabled plan is durable and reviewable, never silently applied.
        await applyPlannerChanges(tx, userId, input, now, false, eligibility.reason);
        proposed = true;
      }
    }
    await tx.scheduleTrigger.updateMany({
      where: { id: { in: triggers.map((trigger) => trigger.id) }, userId, processedAt: null },
      data: { processedAt: now, lastError: null, nextAttemptAt: null },
    });
    return { processed: triggers.length, applied, proposed };
  }, { timeout: 30_000 });
}

export async function processScheduleReplanBatch(batchSize = 10, now = new Date()) {
  const debounceBefore = new Date(now.getTime() - env.SCHEDULE_REPLAN_DEBOUNCE_MS);
  const users = await prisma.scheduleTrigger.findMany({
    where: { processedAt: null, createdAt: { lte: debounceBefore }, OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] },
    distinct: ["userId"],
    orderBy: [{ createdAt: "asc" }, { userId: "asc" }],
    take: batchSize,
    select: { userId: true },
  });
  let processed = 0;
  let applied = 0;
  let proposed = 0;
  for (const item of users) {
    try {
      const result = await processUserTriggers(item.userId, now);
      processed += result.processed;
      if (result.applied) applied += 1;
      if (result.proposed) proposed += 1;
    } catch (error) {
      const due = await prisma.scheduleTrigger.findMany({
        where: { userId: item.userId, processedAt: null, createdAt: { lte: debounceBefore }, OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] },
        select: { id: true, attempts: true },
        take: 100,
      });
      const message = (error instanceof Error ? error.message : "schedule_replan_failed").slice(0, 500);
      await Promise.all(due.map((trigger) => prisma.scheduleTrigger.updateMany({
        where: { id: trigger.id, processedAt: null },
        data: {
          attempts: { increment: 1 },
          lastError: message,
          nextAttemptAt: new Date(now.getTime() + Math.min(30 * 60_000, 5_000 * 2 ** Math.min(trigger.attempts, 8))),
        },
      }))).catch(() => undefined);
      logger.warn({ userId: item.userId, err: error }, "Automatic schedule replan failed; triggers will be retried");
    }
  }
  return { users: users.length, processed, applied, proposed };
}

export async function enqueueManualScheduleReplan(userId: string) {
  const workspace = await prisma.workspace.findFirst({ where: { ownerId: userId, type: "personal" }, select: { id: true } });
  if (!workspace) throw AppError.notFound("Personal workspace");
  return prisma.$transaction(async (tx) => enqueueScheduleTrigger(tx, {
    userId,
    workspaceId: workspace.id,
    type: "manual_replan",
    payload: { requestedAt: new Date().toISOString() },
  }));
}

export async function getScheduleReplanMetrics(userId: string, now = new Date()) {
  const since = new Date(now.getTime() - 30 * 86_400_000);
  const records = await prisma.scheduleChangeSet.findMany({
    where: { userId, createdAt: { gte: since } },
    select: { movedBlockCount: true, unscheduledTaskCount: true, totalTaskCount: true, status: true, automatic: true },
  });
  const moved = records.reduce((sum, item) => sum + item.movedBlockCount, 0);
  const withoutSlot = records.reduce((sum, item) => sum + item.unscheduledTaskCount, 0);
  const considered = records.reduce((sum, item) => sum + item.totalTaskCount, 0);
  return {
    periodDays: 30,
    replans: records.length,
    automaticallyApplied: records.filter((item) => item.automatic && item.status === "applied").length,
    averageMovedBlocks: records.length ? Math.round((moved / records.length) * 100) / 100 : 0,
    tasksWithoutSlotPercent: considered ? Math.round((withoutSlot / considered) * 10000) / 100 : 0,
  };
}

export async function expireScheduleReplanProposals(now = new Date()) {
  const result = await prisma.scheduleChangeSet.updateMany({
    where: { status: "proposed", expiresAt: { lte: now } },
    data: { status: "expired" },
  });
  return result.count;
}

export async function listScheduleChangeSets(userId: string, limit = 20) {
  return prisma.scheduleChangeSet.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: limit });
}

function readTaskSnapshot(value: Prisma.JsonValue | null) {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is Prisma.JsonObject => Boolean(item && typeof item === "object" && !Array.isArray(item))).map((item) => ({
    id: String(item.id ?? ""),
    version: Number(item.version ?? 0),
    status: String(item.status ?? ""),
    assigneeId: typeof item.assigneeId === "string" ? item.assigneeId : null,
    dueAt: typeof item.dueAt === "string" ? item.dueAt : null,
    deadlineType: String(item.deadlineType ?? "hard"),
    estimatedMinutes: typeof item.estimatedMinutes === "number" ? item.estimatedMinutes : null,
  }));
}

async function assertTaskSnapshotUnchanged(tx: Tx, userId: string, snapshot: Prisma.JsonValue | null) {
  const expected = readTaskSnapshot(snapshot);
  if (expected.length === 0) return;
  const current = await tx.task.findMany({
    where: { id: { in: expected.map((item) => item.id) } },
    select: { id: true, version: true, status: true, assigneeId: true, dueAt: true, deadlineType: true, estimatedMinutes: true, workspace: { select: { type: true, ownerId: true } } },
  });
  const normalized = current.map((item) => ({
    id: item.id,
    version: item.version,
    status: item.status,
    assigneeId: item.assigneeId,
    dueAt: item.dueAt?.toISOString() ?? null,
    deadlineType: item.deadlineType,
    estimatedMinutes: item.estimatedMinutes,
  })).sort((a, b) => a.id.localeCompare(b.id));
  if (JSON.stringify(normalized) !== JSON.stringify(expected.sort((a, b) => a.id.localeCompare(b.id)))) {
    throw AppError.conflict("A task changed after this schedule proposal was created; generate a fresh replan.", "SCHEDULE_REPLAN_STALE");
  }
  for (const task of current) {
    if (task.workspace.type === "personal" && task.workspace.ownerId !== userId) {
      throw new AppError("A task no longer belongs to this user", 403, { code: "WORKSPACE_FORBIDDEN" });
    }
  }
}

function parseScheduleBlockStatus(value: Prisma.JsonValue | undefined): ScheduleBlockStatus {
  if (value === "planned" || value === "completed" || value === "missed" || value === "cancelled") return value;
  throw AppError.conflict("Stored schedule snapshot has an invalid block status", "SCHEDULE_CHANGE_UNDO_STALE");
}

function readSnapshot(value: Prisma.JsonValue | null): BlockSnapshot[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is Prisma.JsonObject => Boolean(item && typeof item === "object" && !Array.isArray(item))).map((item) => ({
    id: String(item.id ?? ""), workspaceId: String(item.workspaceId ?? ""), userId: String(item.userId ?? ""),
    taskId: typeof item.taskId === "string" ? item.taskId : null, title: String(item.title ?? ""),
    startsAt: String(item.startsAt ?? ""), endsAt: String(item.endsAt ?? ""), status: parseScheduleBlockStatus(item.status),
    lockedByUser: item.lockedByUser === true, createdByAI: item.createdByAI === true,
    version: Number(item.version ?? 0),
  }));
}

export async function undoScheduleChangeSet(userId: string, changeSetId: string, now = new Date()) {
  return prisma.$transaction(async (tx) => {
    await lockUserMutation(tx, userId);
    const record = await tx.scheduleChangeSet.findFirst({ where: { id: changeSetId, userId } });
    if (!record) throw AppError.notFound("Schedule change set");
    const before = readSnapshot(record.beforeSnapshot);
    const after = readSnapshot(record.afterSnapshot);
    if (record.status === "undone") {
      const beforeIds = new Set(before.map((block) => block.id));
      return { id: record.id, status: "undone" as const, restoredBlocks: before.length, removedBlocks: after.filter((block) => !beforeIds.has(block.id)).length, alreadyUndone: true };
    }
    if (record.status !== "applied") throw AppError.conflict("Only an applied schedule change can be undone", "SCHEDULE_CHANGE_NOT_APPLIED");
    await assertTaskSnapshotUnchanged(tx, userId, record.taskSnapshot);
    const beforeIds = new Set(before.map((block) => block.id));
    const addedIds = after.filter((block) => !beforeIds.has(block.id)).map((block) => block.id);
    if (after.length > 0) {
      const current = await tx.scheduleBlock.findMany({ where: { id: { in: after.map((block) => block.id) }, userId } });
      const currentById = new Map(current.map((block) => [block.id, block] as const));
      for (const expected of after) {
        const actual = currentById.get(expected.id);
        if (!actual || JSON.stringify(snapshotBlock(actual)) !== JSON.stringify(expected)) {
          throw AppError.conflict("A schedule block changed after the automatic replan; refusing to overwrite it during undo.", "SCHEDULE_CHANGE_UNDO_STALE");
        }
      }
    }
    for (const id of addedIds) {
      const expected = after.find((block) => block.id === id)!;
      const deleted = await tx.scheduleBlock.deleteMany({ where: { id, userId, version: expected.version } });
      if (deleted.count !== 1) throw AppError.conflict("A schedule block changed during undo", "SCHEDULE_CHANGE_UNDO_STALE");
    }
    for (const block of before) {
      const current = after.find((item) => item.id === block.id);
      if (!current) throw AppError.conflict("Schedule change snapshot is incomplete", "SCHEDULE_CHANGE_UNDO_STALE");
      const restored = await tx.scheduleBlock.updateMany({
        where: { id: block.id, userId, version: current.version },
        data: {
          workspaceId: block.workspaceId, taskId: block.taskId, title: block.title,
          startsAt: new Date(block.startsAt), endsAt: new Date(block.endsAt), status: block.status,
          lockedByUser: block.lockedByUser, createdByAI: block.createdByAI, version: { increment: 1 },
        },
      });
      if (restored.count !== 1) throw AppError.conflict("A schedule block changed during undo", "SCHEDULE_CHANGE_UNDO_STALE");
    }
    await tx.scheduleChangeSet.update({ where: { id: record.id }, data: { status: "undone", undoneAt: now } });
    if (record.workspaceId) await createReplanNotification(tx, userId, record.workspaceId, record.id, "undone", "en");
    return { id: record.id, status: "undone" as const, restoredBlocks: before.length, removedBlocks: addedIds.length };
  });
}

function readPlannerChangeSet(value: Prisma.JsonValue): PlannerChangeSet {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw AppError.conflict("Stored schedule proposal is invalid", "SCHEDULE_REPLAN_INVALID");
  const object = value as Prisma.JsonObject;
  const list = (key: string) => Array.isArray(object[key]) ? object[key] as Prisma.JsonArray : [];
  const readDate = (value: Prisma.JsonValue | undefined) => {
    const parsed = new Date(typeof value === "string" ? value : "");
    if (!Number.isFinite(parsed.getTime())) throw AppError.conflict("Stored schedule proposal contains an invalid date", "SCHEDULE_REPLAN_INVALID");
    return parsed;
  };
  const readReason = (value: Prisma.JsonValue | undefined) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return { fa: "بازچینی برنامه", en: "Schedule replan" };
    const reason = value as Prisma.JsonObject;
    return { fa: String(reason.fa ?? "بازچینی برنامه"), en: String(reason.en ?? "Schedule replan") };
  };
  return {
    added: list("added").map((item) => {
      const row = item as Prisma.JsonObject;
      return { taskId: String(row.taskId ?? ""), title: String(row.title ?? ""), startsAt: readDate(row.startsAt), endsAt: readDate(row.endsAt), reason: readReason(row.reason) };
    }),
    moved: list("moved").map((item) => {
      const row = item as Prisma.JsonObject;
      return { blockId: String(row.blockId ?? ""), taskId: String(row.taskId ?? ""), title: String(row.title ?? ""), fromStart: readDate(row.fromStart), fromEnd: readDate(row.fromEnd), toStart: readDate(row.toStart), toEnd: readDate(row.toEnd), reason: readReason(row.reason) };
    }),
    removed: list("removed").map((item) => {
      const row = item as Prisma.JsonObject;
      return { blockId: String(row.blockId ?? ""), taskId: String(row.taskId ?? ""), title: String(row.title ?? ""), startsAt: readDate(row.startsAt), endsAt: readDate(row.endsAt), reason: readReason(row.reason) };
    }),
  };
}

export async function applyScheduleChangeSetProposal(userId: string, changeSetId: string, now = new Date()) {
  return prisma.$transaction(async (tx) => {
    await lockUserMutation(tx, userId);
    const record = await tx.scheduleChangeSet.findFirst({ where: { id: changeSetId, userId } });
    if (!record) throw AppError.notFound("Schedule change set");
    if (record.status !== "proposed") throw AppError.conflict("This schedule proposal is no longer available", "SCHEDULE_REPLAN_NOT_PROPOSED");
    if (record.expiresAt && record.expiresAt <= now) {
      await tx.scheduleChangeSet.update({ where: { id: record.id }, data: { status: "expired" } });
      throw AppError.conflict("This schedule proposal has expired", "SCHEDULE_REPLAN_EXPIRED");
    }
    await assertUserCalendarConnectionsFresh(tx, userId, now);
    await assertTaskSnapshotUnchanged(tx, userId, record.taskSnapshot);
    const changeSet = readPlannerChangeSet(record.changeSet);
    if (countChanges(changeSet) === 0) throw AppError.conflict("This proposal contains no schedule block changes to apply", "SCHEDULE_REPLAN_EMPTY");
    const before = readSnapshot(record.beforeSnapshot);
    const oldIds = [...new Set([...changeSet.moved.map((item) => item.blockId), ...changeSet.removed.map((item) => item.blockId)])];
    const currentOld = oldIds.length > 0 ? await tx.scheduleBlock.findMany({ where: { id: { in: oldIds }, userId } }) : [];
    const currentById = new Map(currentOld.map((block) => [block.id, block] as const));
    for (const expected of before) {
      const actual = currentById.get(expected.id);
      if (!actual || JSON.stringify(snapshotBlock(actual)) !== JSON.stringify(expected)) {
        throw AppError.conflict("The schedule changed after this proposal was created; generate a fresh replan.", "SCHEDULE_REPLAN_STALE");
      }
    }
    const frozenCutoff = now.getTime() + env.SCHEDULE_FROZEN_WINDOW_MINUTES * 60_000;
    for (const change of [...changeSet.moved, ...changeSet.removed]) {
      const current = currentById.get(change.blockId);
      if (!current || current.status !== "planned" || !current.createdByAI || current.lockedByUser || current.startsAt.getTime() <= frozenCutoff) {
        throw AppError.conflict("Pinned, user-created, or frozen blocks cannot be changed by a schedule proposal.", "SCHEDULE_REPLAN_BLOCK_PROTECTED");
      }
    }

    const taskIds = [...new Set([...changeSet.added.map((item) => item.taskId), ...changeSet.moved.map((item) => item.taskId), ...changeSet.removed.map((item) => item.taskId)].filter(Boolean))];
    const tasks = taskIds.length > 0 ? await tx.task.findMany({
      where: { id: { in: taskIds }, status: { in: ["todo", "in_progress"] } },
      select: {
        id: true, workspaceId: true, userId: true, assigneeId: true, title: true, status: true, startAt: true, dueAt: true, deadlineType: true,
        workspace: { select: { type: true, ownerId: true } },
        dependencies: { select: { dependsOn: { select: { id: true, title: true, status: true } } } },
      },
    }) : [];
    if (tasks.length !== taskIds.length) throw AppError.conflict("One or more tasks are no longer schedulable", "TASK_NOT_SCHEDULABLE");
    const memberships = await tx.workspaceMember.findMany({ where: { userId }, select: { workspaceId: true, role: true } });
    const membershipByWorkspace = new Map(memberships.map((item) => [item.workspaceId, item.role] as const));
    for (const task of tasks) {
      if (task.workspace.type === "personal" ? task.workspace.ownerId !== userId || task.userId !== userId : task.assigneeId !== userId) {
        throw new AppError("A task is no longer assigned to this user", 403, { code: "WORKSPACE_FORBIDDEN" });
      }
      if (membershipByWorkspace.get(task.workspaceId) === "guest") throw new AppError("Guests cannot apply schedule proposals", 403, { code: "WORKSPACE_FORBIDDEN" });
    }

    const plannedChanges = [
      ...changeSet.added.map((item) => ({ taskId: item.taskId, startsAt: item.startsAt, endsAt: item.endsAt })),
      ...changeSet.moved.map((item) => ({ taskId: item.taskId, startsAt: item.toStart, endsAt: item.toEnd })),
    ];
    for (const block of plannedChanges) {
      const task = tasks.find((item) => item.id === block.taskId)!;
      if (task.startAt && block.startsAt < task.startAt) throw AppError.conflict("A proposed block is before the task start date", "TASK_TIME_CONSTRAINT");
      if (task.deadlineType === "hard" && task.dueAt && block.endsAt > task.dueAt) throw AppError.conflict("A proposed block is after a hard deadline", "TASK_TIME_CONSTRAINT");
    }
    if (plannedChanges.length > 0) {
      const first = plannedChanges.reduce((min, item) => Math.min(min, item.startsAt.getTime()), Number.POSITIVE_INFINITY);
      const last = plannedChanges.reduce((max, item) => Math.max(max, item.endsAt.getTime()), 0);
      const [user, preference, existingBlocks, externalEvents] = await Promise.all([
        tx.user.findUniqueOrThrow({ where: { id: userId }, select: { timezone: true } }),
        tx.userPreference.findUnique({ where: { userId }, select: { availability: true, maxDailyWorkMinutes: true } }),
        tx.scheduleBlock.findMany({ where: { userId, status: { in: ["planned", "completed"] }, id: { notIn: oldIds }, startsAt: { lt: new Date(last) }, endsAt: { gt: new Date(first) } }, select: { startsAt: true, endsAt: true } }),
        tx.calendarExternalEvent.findMany({ where: { connection: { userId, status: "active" }, status: { not: "cancelled" }, startAt: { lt: new Date(last) }, endAt: { gt: new Date(first) } }, select: { startAt: true, endAt: true } }),
      ]);
      const parsed = availabilitySchema.safeParse(preference?.availability);
      const busy = [
        ...existingBlocks.map((item) => ({ start: item.startsAt, end: item.endsAt })),
        ...externalEvents.map((item) => ({ start: item.startAt, end: item.endAt })),
      ];
      for (const block of plannedChanges) {
        if (busy.some((item) => block.startsAt < item.end && block.endsAt > item.start)) throw AppError.conflict("A proposed block now overlaps a calendar commitment", "SCHEDULE_CONFLICT");
      }
      assertScheduleBlocksWithinPolicy(plannedChanges, {
        timezone: user.timezone,
        availability: parsed.success ? parsed.data : DEFAULT_AVAILABILITY,
        maxDailyWorkMinutes: preference?.maxDailyWorkMinutes ?? 360,
        busy,
      }, now);
      const dependencyIds = [...new Set(tasks.flatMap((task) => task.dependencies.filter((dep) => dep.dependsOn.status !== "done").map((dep) => dep.dependsOn.id)))];
      const existingDependencyBlocks = dependencyIds.length > 0
        ? await tx.scheduleBlock.findMany({ where: { userId, taskId: { in: dependencyIds }, status: "planned", endsAt: { gt: now }, id: { notIn: oldIds } }, select: { taskId: true, endsAt: true } })
        : [];
      assertTaskDependenciesScheduledBefore(
        plannedChanges,
        tasks.map((task) => ({ id: task.id, title: task.title, dependencies: task.dependencies.map((dep) => dep.dependsOn) })),
        existingDependencyBlocks,
      );
    }

    for (const change of changeSet.moved) {
      const current = currentById.get(change.blockId)!;
      const updated = await tx.scheduleBlock.updateMany({
        where: { id: change.blockId, userId, version: current.version, status: "planned" },
        data: { startsAt: change.toStart, endsAt: change.toEnd, version: { increment: 1 } },
      });
      if (updated.count !== 1) throw AppError.conflict("A schedule block changed while applying this proposal", "SCHEDULE_REPLAN_STALE");
    }
    for (const change of changeSet.removed) {
      const current = currentById.get(change.blockId)!;
      const updated = await tx.scheduleBlock.updateMany({
        where: { id: change.blockId, userId, version: current.version, status: "planned" },
        data: { status: "cancelled", version: { increment: 1 } },
      });
      if (updated.count !== 1) throw AppError.conflict("A schedule block changed while applying this proposal", "SCHEDULE_REPLAN_STALE");
    }
    const taskById = new Map(tasks.map((task) => [task.id, task] as const));
    const addedIds: string[] = [];
    for (const change of changeSet.added) {
      const task = taskById.get(change.taskId)!;
      const created = await tx.scheduleBlock.create({ data: {
        userId, workspaceId: task.workspaceId, taskId: task.id, title: task.title,
        startsAt: change.startsAt, endsAt: change.endsAt, createdByAI: true, lockedByUser: false,
      } });
      addedIds.push(created.id);
    }
    const afterIds = [...oldIds, ...addedIds];
    const afterRows = afterIds.length > 0 ? await tx.scheduleBlock.findMany({ where: { id: { in: afterIds }, userId } }) : [];
    const updated = await tx.scheduleChangeSet.update({
      where: { id: record.id },
      data: { status: "applied", appliedAt: now, beforeSnapshot: toJson(before), afterSnapshot: toJson(afterRows.map(snapshotBlock)) },
    });
    await createReplanNotification(tx, userId, record.workspaceId ?? undefined, record.id, "applied", "en");
    return { id: updated.id, status: updated.status, appliedAt: updated.appliedAt, changeSet: updated.changeSet };
  }, { timeout: 30_000 });
}

export async function rejectScheduleChangeSet(userId: string, changeSetId: string) {
  const changed = await prisma.scheduleChangeSet.updateMany({ where: { id: changeSetId, userId, status: "proposed" }, data: { status: "rejected" } });
  if (changed.count !== 1) throw AppError.conflict("This schedule proposal is no longer available", "SCHEDULE_REPLAN_NOT_PROPOSED");
  return { id: changeSetId, status: "rejected" as const };
}
