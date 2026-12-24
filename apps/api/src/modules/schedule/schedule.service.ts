import { AppError } from "../../common/errors/app-error.js";
import { lockUserMutation } from "../../common/utils/lock-user.js";
import { enqueueScheduleTrigger } from "./schedule-trigger.service.js";
import { localDate, planningHorizonEnd, zonedTimeToUtc } from "../../common/utils/time.js";
import { prisma, type Prisma } from "../../infrastructure/prisma.js";
import { getPreferences } from "../users/user.service.js";
import { planSchedule, type PlannerInput, type PlannerResult } from "./planner.js";
import { buildAdaptiveSchedulingOptions, type AdaptiveSchedulingResult, type AdaptiveScheduleScenarioId } from "./adaptive-scheduling.js";
import { applyDurationCalibration, type AdaptiveProfile } from "../adaptive/adaptive-learning.js";
import type { BehavioralLearningProfile } from "../adaptive/behavior-learning.js";
import { getAdaptiveProfile, getBehavioralLearningProfile, getPredictiveIntelligence } from "../adaptive/adaptive.service.js";
import { getWorkspaceAccess } from "../workspaces/workspace-access.js";
import { enqueueWorkspaceEvent } from "../workflows/workspace-events.js";
import { assertScheduleBlocksWithinPolicy, assertTaskDependenciesScheduledBefore, assertUserCalendarConnectionsFresh, loadSchedulePolicyContext } from "./schedule-policy.js";
import type {
  BlockInput,
  CalendarFeedQuery,
  ListBlocksQuery,
  ProposeScheduleInput,
  UpdateBlockInput,
} from "./schedule.schema.js";

const MAX_RANGE_MS = 62 * 24 * 60 * 60 * 1000;

/** Statuses that occupy calendar time. Missed / cancelled blocks do not. */
const OCCUPYING = ["planned", "completed"] as const;

type Tx = Prisma.TransactionClient;

export type AdaptiveScheduleProposal = PlannerResult & { adaptive: { profile: AdaptiveProfile; adjustedTaskCount: number } };
export type AdaptiveScheduleOptions = AdaptiveSchedulingResult & { adaptive: { profile: AdaptiveProfile; adjustedTaskCount: number } };

type PreparedSchedule = {
  plannerInput: PlannerInput;
  profile: AdaptiveProfile;
  behaviorProfile: BehavioralLearningProfile | null;
};

/** Load and calibrate one planning snapshot shared by every scenario. */
async function prepareSchedule(
  userId: string,
  input: ProposeScheduleInput,
  now: Date,
  includeBehaviorProfile = false,
  requestedWorkspaceId?: string,
): Promise<PreparedSchedule> {
  const workspace = await getWorkspaceAccess(userId, requestedWorkspaceId);
  await assertUserCalendarConnectionsFresh(prisma, userId, now);
  const workspaceId = workspace.id;
  const isTeamWorkspace = workspace.type === "team";
  const [user, preferences] = await Promise.all([
    prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { timezone: true } }),
    getPreferences(userId),
  ]);

  const localToday = localDate(now, user.timezone);
  const horizonEnd = planningHorizonEnd(now, user.timezone, input.horizonDays);
  const startOfToday = zonedTimeToUtc({
    year: localToday.year,
    month: localToday.month,
    day: localToday.day,
    hour: 0,
    minute: 0,
  }, user.timezone);

  const [rawTasks, busyBlocks, externalCalendarEvents, profile, behaviorProfile] = await Promise.all([
    prisma.task.findMany({
      where: {
        workspaceId,
        status: { in: ["todo", "in_progress"] },
        ...(isTeamWorkspace ? { assigneeId: userId } : {}),
        ...(input.taskIds ? { id: { in: input.taskIds } } : {}),
        ...(input.includeScheduled
          ? {}
          : { blocks: { none: { status: "planned", endsAt: { gt: now } } } }),
      },
      select: {
        id: true,
        title: true,
        priority: true,
        startAt: true,
        dueAt: true,
        estimatedMinutes: true,
        energyRequirement: true,
        focusRequirement: true,
        splitAllowed: true,
        deadlineType: true,
        dependencies: {
          include: { dependsOn: { select: { id: true, title: true, status: true } } },
        },
      },
    }),
    prisma.scheduleBlock.findMany({
      where: {
        userId,
        startsAt: { lt: horizonEnd },
        OR: [
          { status: "planned", endsAt: { gt: now } },
          { status: "completed", endsAt: { gt: startOfToday } },
        ],
      },
      select: { startsAt: true, endsAt: true },
    }),
    prisma.calendarExternalEvent.findMany({
      where: {
        connection: { userId, status: "active" },
        status: { not: "cancelled" },
        startAt: { lt: horizonEnd },
        endAt: { gt: now },
      },
      select: { startAt: true, endAt: true },
    }),
    getAdaptiveProfile(userId, now, workspaceId),
    includeBehaviorProfile ? getBehavioralLearningProfile(userId, now, workspaceId) : Promise.resolve(null),
  ]);

  const adjustedTasks = rawTasks.map((task) => {
    const originalEstimate = task.estimatedMinutes;
    const adjusted = originalEstimate === null
      ? { minutes: null, factor: 1, adjusted: false, reason: null }
      : applyDurationCalibration({
          minutes: originalEstimate,
          energyRequirement: task.energyRequirement,
          focusRequirement: task.focusRequirement,
          profile,
        });
    return {
      id: task.id,
      title: task.title,
      priority: task.priority,
      startAt: task.startAt,
      dueAt: task.dueAt,
      estimatedMinutes: adjusted.minutes,
      originalEstimatedMinutes: originalEstimate,
      energyRequirement: task.energyRequirement,
      focusRequirement: task.focusRequirement,
      splitAllowed: task.splitAllowed,
      deadlineType: task.deadlineType,
      // Pass the structured dependency graph, exactly like the My Work
      // scheduling path, so both adapters produce the same decisions for the
      // same task set. The planner orders prerequisite -> dependent and only
      // places a dependent after its prerequisite has been scheduled and its
      // planned end is known; nothing is *assumed* to have finished. A
      // prerequisite that cannot be placed still blocks its dependents.
      // ``blockedBy`` remains the legacy flat form for callers with no graph.
      dependencies: task.dependencies.map((dependency) => dependency.dependsOn),
      estimateAdjustmentFactor: adjusted.factor,
      estimateAdjustmentReason: adjusted.reason,
      estimateCalibrationSamples: profile.durationCalibrations.find((calibration) =>
        calibration.energyRequirement === task.energyRequirement
        && calibration.focusRequirement === task.focusRequirement,
      )?.sampleTasks ?? 0,
    };
  });

  return {
    profile,
    behaviorProfile,
    plannerInput: {
      now,
      timezone: user.timezone,
      availability: preferences.availability,
      tasks: adjustedTasks,
      busy: [
        ...busyBlocks.map((block) => ({ start: block.startsAt, end: block.endsAt })),
        ...externalCalendarEvents.map((event) => ({ start: event.startAt, end: event.endAt })),
      ],
      horizonDays: input.horizonDays,
      maxDailyMinutes: preferences.maxDailyWorkMinutes,
      bufferMinutes: preferences.bufferMinutes,
      focusWindows: profile.focusWindows,
    },
  };
}

export async function proposeSchedule(
  userId: string,
  input: ProposeScheduleInput,
  now = new Date(),
  requestedWorkspaceId?: string,
): Promise<AdaptiveScheduleProposal> {
  const prepared = await prepareSchedule(userId, input, now, false, requestedWorkspaceId);
  const proposal = planSchedule(prepared.plannerInput);
  return {
    ...proposal,
    adaptive: {
      profile: prepared.profile,
      adjustedTaskCount: proposal.taskDecisions.filter((decision) => decision.estimateAdjusted).length,
    },
  };
}

/** Generate side-by-side scheduling alternatives without writing to the calendar. */
export async function proposeAdaptiveSchedule(
  userId: string,
  input: ProposeScheduleInput,
  now = new Date(),
  requestedWorkspaceId?: string,
): Promise<AdaptiveScheduleOptions> {
  const prepared = await prepareSchedule(userId, input, now, true, requestedWorkspaceId);
  const options = buildAdaptiveSchedulingOptions(prepared.plannerInput, prepared.behaviorProfile ?? undefined);
  return {
    ...options,
    adaptive: {
      profile: prepared.profile,
      adjustedTaskCount: options.scenarios.find((scenario) => scenario.id === options.recommendedScenarioId)?.proposal.taskDecisions.filter((decision) => decision.estimateAdjusted).length ?? 0,
    },
  };
}

export async function readAdaptiveProfile(userId: string, workspaceId?: string) {
  return getAdaptiveProfile(userId, new Date(), workspaceId);
}

export async function readBehavioralLearningProfile(userId: string, workspaceId?: string) {
  return getBehavioralLearningProfile(userId, new Date(), workspaceId);
}

export async function readPredictiveIntelligence(userId: string, workspaceId?: string) {
  return getPredictiveIntelligence(userId, new Date(), workspaceId);
}

async function findConflicts(
  tx: Tx,
  userId: string,
  start: Date,
  end: Date,
  excludeId?: string,
) {
  const blocks = await tx.scheduleBlock.findMany({
    where: {
      userId,
      status: { in: [...OCCUPYING] },
      startsAt: { lt: end },
      endsAt: { gt: start },
      ...(excludeId ? { id: { not: excludeId } } : {}),
    },
    select: { id: true },
  });
  const externalEvents = await tx.calendarExternalEvent.findMany({
    where: {
      connection: { userId, status: "active" },
      status: { not: "cancelled" },
      startAt: { lt: end },
      endAt: { gt: start },
    },
    select: { id: true },
  });
  return [...blocks, ...externalEvents.map((event) => ({ id: `external-calendar:${event.id}` }))];
}

function conflictError(ids: string[]) {
  return new AppError("The time slot overlaps with existing schedule blocks or external calendar events", 409, {
    code: "SCHEDULE_CONFLICT",
    details: ids.map((id) => ({ field: "startsAt", message: `Overlaps block ${id}` })),
  });
}

async function findConflictsForBlocks(
  tx: Tx,
  userId: string,
  blocks: BlockInput[],
  excludeId?: string,
) {
  if (blocks.length === 0) return [];
  const ranges = blocks.map((block) => ({ startsAt: { lt: block.endsAt }, endsAt: { gt: block.startsAt } }));
  const existingBlocks = await tx.scheduleBlock.findMany({
    where: {
      userId,
      status: { in: [...OCCUPYING] },
      ...(excludeId ? { id: { not: excludeId } } : {}),
      OR: ranges,
    },
    select: { id: true, startsAt: true, endsAt: true },
  });
  const externalEvents = await tx.calendarExternalEvent.findMany({
    where: {
      connection: { userId, status: "active" },
      status: { not: "cancelled" },
      OR: blocks.map((block) => ({ startAt: { lt: block.endsAt }, endAt: { gt: block.startsAt } })),
    },
    select: { id: true, startAt: true, endAt: true },
  });
  return blocks.map((block) => ({
    block,
    conflicts: [
      ...existingBlocks.filter((item) => item.startsAt < block.endsAt && item.endsAt > block.startsAt).map((item) => item.id),
      ...externalEvents.filter((item) => item.startAt < block.endsAt && item.endAt > block.startsAt).map((item) => `external-calendar:${item.id}`),
    ],
  }));
}

/** Serialises schedule writes of one user, so concurrent requests cannot double-book. */
async function lockUserSchedule(tx: Tx, userId: string) {
  await lockUserMutation(tx, userId);
}

export async function createBlocks(
  userId: string,
  blocks: BlockInput[],
  options: { acceptedProposal?: boolean; scenarioId?: AdaptiveScheduleScenarioId; allowOutsideAvailability?: boolean } = {},
  requestedWorkspaceId?: string,
) {
  const workspace = await getWorkspaceAccess(userId, requestedWorkspaceId);
  if (workspace.role === "guest") throw new AppError("Guests cannot schedule workspace tasks", 403, { code: "WORKSPACE_FORBIDDEN" });
  const workspaceId = workspace.id;
  const isTeamWorkspace = workspace.type === "team";
  if (blocks.some((block) => !block.title?.trim() && !block.taskId)) throw AppError.badRequest("A block needs a title or a taskId");
  const taskIds = [...new Set(blocks.flatMap((b) => (b.taskId ? [b.taskId] : [])))];

  // Blocks inside one request must not overlap each other either.
  const sorted = [...blocks].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i]!.startsAt < sorted[i - 1]!.endsAt) {
      throw new AppError("Submitted blocks overlap each other", 409, { code: "SCHEDULE_CONFLICT" });
    }
  }

  return prisma.$transaction(async (tx) => {
    await lockUserSchedule(tx, userId);

    // Re-read linked tasks after the calendar lock. A task may have been
    // completed after a proposal was generated but before the user committed it.
    const tasks = taskIds.length === 0 ? [] : await tx.task.findMany({
      where: { id: { in: taskIds }, workspaceId, ...(isTeamWorkspace ? { assigneeId: userId } : {}) },
      select: {
        id: true,
        title: true,
        status: true,
        dependencies: { select: { dependsOn: { select: { id: true, title: true, status: true } } } },
      },
    });
    if (tasks.length !== taskIds.length) {
      throw AppError.badRequest(isTeamWorkspace ? "Team task must be assigned to you before it can be scheduled" : "taskId does not reference one of your personal workspace tasks");
    }
    const closedTasks = tasks.filter((task) => task.status !== "todo" && task.status !== "in_progress");
    if (closedTasks.length > 0) {
      throw AppError.conflict("A completed or cancelled task cannot receive a new planned calendar block", "TASK_NOT_SCHEDULABLE");
    }
    const titles = new Map(tasks.map((task) => [task.id, task.title]));
    const now = new Date();
    const dependencyIds = [...new Set(tasks.flatMap((task) => task.dependencies.map((dependency) => dependency.dependsOn.id)))];
    const existingDependencyBlocks = dependencyIds.length > 0
      ? await tx.scheduleBlock.findMany({
          where: { userId, taskId: { in: dependencyIds }, status: "planned", endsAt: { gt: now } },
          select: { taskId: true, endsAt: true },
        })
      : [];
    assertTaskDependenciesScheduledBefore(
      blocks.filter((block): block is BlockInput & { taskId: string } => Boolean(block.taskId)),
      tasks.map((task) => ({ id: task.id, title: task.title, dependencies: task.dependencies.map((dependency) => dependency.dependsOn) })),
      existingDependencyBlocks,
    );

    const conflictResults = await findConflictsForBlocks(tx, userId, blocks);
    const conflictIds = [...new Set(conflictResults.flatMap((result) => result.conflicts))];
    if (conflictIds.length > 0) throw conflictError(conflictIds);

    // Exact-time writes and AI-generated plans share one policy. A lighter-load
    // scenario keeps its stricter 85% daily cap; manual blocks use the normal cap.
    const policyContext = await loadSchedulePolicyContext(tx, userId, blocks, { now });
    assertScheduleBlocksWithinPolicy(blocks, policyContext, now, {
      maxDailyMultiplier: options.scenarioId === "lighter_load" ? 0.85 : 1,
      // Direct block creation represents an explicit user-selected time.
      // Working-hour availability guides generated proposals; it must not
      // reject a deliberate manual booking. Accepted planner proposals remain
      // constrained unless the caller explicitly opts out.
      allowOutsideAvailability: options.allowOutsideAvailability ?? !options.acceptedProposal,
    });

    const created = [];
    for (const block of blocks) {
      const title = block.title ?? (block.taskId ? titles.get(block.taskId) : undefined);
      if (!title) throw AppError.badRequest("A block needs a title or a taskId");

      created.push(
        await tx.scheduleBlock.create({
          data: {
            workspaceId,
            userId,
            title,
            startsAt: block.startsAt,
            endsAt: block.endsAt,
            ...(block.taskId ? { taskId: block.taskId } : {}),
            ...(options.acceptedProposal ? { createdByAI: true } : {}),
          },
        }),
      );
    }
    if (options.acceptedProposal) {
      await tx.behaviorEvent.create({ data: { userId, eventType: "proposal_accepted", subjectType: "proposal", metadata: { blockCount: created.length, source: options.scenarioId ? "adaptive_schedule_commit" : "schedule_commit", ...(options.scenarioId ? { scenarioId: options.scenarioId } : {}) } } });
    }
    return created;
  });
}

export async function listCalendarFeed(userId: string, workspaceId: string, query: CalendarFeedQuery, now = new Date()) {
  await getWorkspaceAccess(userId, workspaceId);
  const from = query.from ?? now;
  const to = query.to ?? new Date(from.getTime() + 7 * 86_400_000);
  if (to <= from) throw AppError.badRequest("`to` must be after `from`");
  if (to.getTime() - from.getTime() > MAX_RANGE_MS) throw AppError.badRequest("The requested range cannot exceed 62 days");
  const [blocks, externalEvents] = await Promise.all([
    prisma.scheduleBlock.findMany({
      where: { userId, workspaceId, startsAt: { lt: to }, endsAt: { gt: from } },
      orderBy: [{ startsAt: "asc" }, { id: "asc" }],
      take: query.limit + 1,
      select: {
        id: true, title: true, startsAt: true, endsAt: true, status: true,
        task: { select: { id: true, title: true, status: true, priority: true } },
      },
    }),
    query.includeExternal ? prisma.calendarExternalEvent.findMany({
      where: {
        connection: { userId, workspaceId, status: "active" },
        status: { not: "cancelled" },
        startAt: { lt: to },
        endAt: { gt: from },
      },
      orderBy: [{ startAt: "asc" }, { id: "asc" }],
      take: query.limit + 1,
      select: {
        id: true, title: true, description: true, location: true, htmlLink: true,
        startAt: true, endAt: true, status: true, isAllDay: true,
        connection: { select: { provider: true } },
      },
    }) : Promise.resolve([]),
  ]);
  const items = [
    ...blocks.map((block) => ({
      kind: "schedule_block" as const,
      id: block.id,
      title: block.title,
      startsAt: block.startsAt,
      endsAt: block.endsAt,
      status: block.status,
      source: "nexora" as const,
      isAllDay: false,
      task: block.task,
    })),
    ...externalEvents.map((event) => ({
      kind: "external_event" as const,
      id: event.id,
      title: event.title,
      startsAt: event.startAt,
      endsAt: event.endAt,
      status: event.status,
      source: event.connection.provider,
      isAllDay: event.isAllDay,
      description: event.description,
      location: event.location,
      htmlLink: event.htmlLink,
      task: null,
    })),
  ].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime()).slice(0, query.limit);
  return {
    items,
    meta: {
      from,
      to,
      limit: query.limit,
      hasMore: blocks.length > query.limit || externalEvents.length > query.limit || blocks.length + externalEvents.length > query.limit,
    },
  };
}

export async function listBlocks(userId: string, workspaceId: string, query: ListBlocksQuery, now = new Date()) {
  await getWorkspaceAccess(userId, workspaceId);
  const from = query.from ?? now;
  const to = query.to ?? new Date(from.getTime() + 7 * 86_400_000);

  if (to <= from) throw AppError.badRequest("`to` must be after `from`");
  if (to.getTime() - from.getTime() > MAX_RANGE_MS) {
    throw AppError.badRequest("The requested range cannot exceed 62 days");
  }

  const memberships = await prisma.workspaceMember.findMany({ where: { userId }, select: { workspaceId: true } });
  const workspaceIds = memberships.map((membership) => membership.workspaceId);
  if (workspaceIds.length === 0) return [];
  return prisma.scheduleBlock.findMany({
    // Calendar is a user-level view: include this user's blocks from every
    // workspace they still belong to, not only the currently selected one.
    where: {
      userId,
      workspaceId: { in: workspaceIds },
      startsAt: { lt: to },
      endsAt: { gt: from },
      ...(query.status ? { status: query.status } : {}),
    },
    orderBy: [{ startsAt: "asc" }, { id: "asc" }],
    take: query.limit,
  });
}

export async function getBlock(userId: string, id: string, workspaceId: string) {
  await getWorkspaceAccess(userId, workspaceId);
  const block = await prisma.scheduleBlock.findFirst({ where: { id, userId } });
  if (!block) throw AppError.notFound("Schedule block");
  await getWorkspaceAccess(userId, block.workspaceId);
  return block;
}

export async function updateBlock(
  userId: string,
  id: string,
  input: UpdateBlockInput,
  requestedWorkspaceId?: string,
  options: { allowOutsideAvailability?: boolean } = {},
) {
  await getWorkspaceAccess(userId, requestedWorkspaceId);
  return prisma.$transaction(async (tx) => {
    // Any change that can affect calendar occupancy must be serialized before
    // reading the current row. This also prevents a concurrent cancellation
    // and reactivation from bypassing the overlap check.
    const occupancyMayChange =
      input.status !== undefined || input.startsAt !== undefined || input.endsAt !== undefined;
    if (occupancyMayChange) await lockUserSchedule(tx, userId);

    const existing = await tx.scheduleBlock.findFirst({
      where: { id, userId },
      include: {
        task: {
          select: {
            id: true, title: true, status: true, workspaceId: true, assigneeId: true, priority: true, projectId: true,
            startAt: true, dueAt: true,
            dependencies: { select: { dependsOn: { select: { id: true, title: true, status: true } } } },
          },
        },
      },
    });
    if (!existing) throw AppError.notFound("Schedule block");
    const blockMembership = await tx.workspaceMember.findFirst({
      where: { userId, workspaceId: existing.workspaceId },
      select: { role: true, workspace: { select: { type: true } } },
    });
    if (!blockMembership) throw AppError.notFound("Schedule block");
    if (blockMembership.role === "guest") throw new AppError("Guests cannot update schedule blocks in this workspace", 403, { code: "WORKSPACE_FORBIDDEN" });
    const startsAt = input.startsAt ?? existing.startsAt;
    // Moving a block by its start time carries its duration along; only an
    // explicit `endsAt` may change how long the block lasts. Without this, a
    // drag-style "startsAt only" PATCH would silently shrink or invert the
    // block and be rejected as an invalid time range.
    const existingDurationMs = Math.max(0, existing.endsAt.getTime() - existing.startsAt.getTime());
    const endsAt = input.endsAt
      ?? (input.startsAt !== undefined ? new Date(startsAt.getTime() + existingDurationMs) : existing.endsAt);
    if (endsAt <= startsAt) throw AppError.badRequest("endsAt must be after startsAt");

    const status = input.status ?? existing.status;
    const timesChanged = startsAt.getTime() !== existing.startsAt.getTime() || endsAt.getTime() !== existing.endsAt.getTime();
    const becomesOccupying =
      (OCCUPYING as readonly string[]).includes(status) &&
      (timesChanged || !(OCCUPYING as readonly string[]).includes(existing.status));

    // A cancelled/missed block may be reactivated at its old time. Check it
    // just like a newly-created block; otherwise two active blocks can overlap.
    if (becomesOccupying) {
      const now = new Date();
      if (status === "planned" && existing.task) {
        if (existing.task.status !== "todo" && existing.task.status !== "in_progress") {
          throw AppError.conflict("A completed or cancelled task cannot receive a planned calendar block", "TASK_NOT_SCHEDULABLE");
        }
        if (blockMembership.workspace.type === "team" && existing.task.assigneeId !== userId) {
          throw new AppError("This task is no longer assigned to you", 403, { code: "WORKSPACE_FORBIDDEN" });
        }
        const dependencyIds = existing.task.dependencies.map((dependency) => dependency.dependsOn.id);
        const existingDependencyBlocks = dependencyIds.length > 0
          ? await tx.scheduleBlock.findMany({
              where: { userId, id: { not: id }, taskId: { in: dependencyIds }, status: "planned", endsAt: { gt: now } },
              select: { taskId: true, endsAt: true },
            })
          : [];
        assertTaskDependenciesScheduledBefore(
          [{ taskId: existing.task.id, startsAt, endsAt }],
          [{ id: existing.task.id, title: existing.task.title, dependencies: existing.task.dependencies.map((dependency) => dependency.dependsOn) }],
          existingDependencyBlocks,
        );
      }
      if (status === "planned") {
        const policyContext = await loadSchedulePolicyContext(tx, userId, [{ startsAt, endsAt }], { excludeBlockId: id, now });
        assertScheduleBlocksWithinPolicy([{ startsAt, endsAt }], policyContext, now, {
          allowOutsideAvailability: options.allowOutsideAvailability === true,
        });
      }
      if (status === "planned" && existing.taskId && !existing.task) {
        const taskWorkspaceId = existing.workspaceId;
        const taskWorkspace = await tx.workspace.findUnique({ where: { id: taskWorkspaceId }, select: { type: true } });
        const openTask = await tx.task.findFirst({
          where: {
            id: existing.taskId,
            workspaceId: taskWorkspaceId,
            status: { in: ["todo", "in_progress"] },
            ...(taskWorkspace?.type === "team" ? { assigneeId: userId } : {}),
          },
          select: { id: true },
        });
        if (!openTask) throw AppError.conflict("A completed or cancelled task cannot have a planned calendar block", "TASK_NOT_SCHEDULABLE");
      }
      const conflicts = await findConflicts(tx, userId, startsAt, endsAt, id);
      if (conflicts.length > 0) throw conflictError(conflicts.map((c) => c.id));
    }

    const updated = await tx.scheduleBlock.update({
      where: { id },
      data: {
        startsAt,
        endsAt,
        status,
        ...(input.title !== undefined ? { title: input.title } : {}),
        lockedByUser: true,
        createdByAI: false,
        version: { increment: 1 },
      },
    });

    // Keep task dates aligned only when they were originally the exact same
    // range as this block. A focus block may be shorter than a task deadline;
    // moving that block must not silently rewrite the task's real deadline.
    const taskDatesMirrorBlock = Boolean(
      existing.task
      && existing.task.status !== "done"
      && existing.task.status !== "cancelled"
      && existing.task.startAt?.getTime() === existing.startsAt.getTime()
      && existing.task.dueAt?.getTime() === existing.endsAt.getTime(),
    );
    if (timesChanged && existing.task && taskDatesMirrorBlock) {
      await tx.task.update({
        where: { id: existing.task.id },
        data: { startAt: startsAt, dueAt: endsAt, version: { increment: 1 } },
      });
      await tx.workspaceActivity.create({
        data: {
          workspaceId: existing.task.workspaceId,
          actorId: userId,
          action: "task.updated",
          entityType: "task",
          entityId: existing.task.id,
          metadata: { fields: ["startAt", "dueAt"], source: "calendar_block_update" },
        },
      });
      await enqueueWorkspaceEvent(tx, {
        workspaceId: existing.task.workspaceId,
        actorId: userId,
        eventType: "task.updated",
        entityType: "task",
        entityId: existing.task.id,
        payload: {
          taskId: existing.task.id,
          title: existing.task.title,
          status: existing.task.status,
          priority: existing.task.priority,
          assigneeId: existing.task.assigneeId,
          projectId: existing.task.projectId,
          dueAt: endsAt.toISOString(),
          source: "calendar_block_update",
          workflowDepth: 0,
        },
      });
    }

    if (timesChanged) {
      await tx.behaviorEvent.create({ data: { userId, eventType: "schedule_block_rescheduled", subjectType: "schedule_block", subjectId: id, metadata: { source: "schedule_block_update" } } });
    }

    // Keep the habit check-in in sync when its calendar block is changed directly.
    if (existing.routineOccurrenceId) {
      await tx.routineOccurrence.update({
        where: { id: existing.routineOccurrenceId },
        data: {
          ...(timesChanged ? { startsAt, endsAt } : {}),
          status: status === "completed" ? "completed" : status === "missed" ? "missed" : status === "cancelled" ? "skipped" : "planned",
          completedAt: status === "completed" ? new Date() : null,
          skippedAt: status === "cancelled" ? new Date() : null,
        },
      });
    }
    return updated;
  });
}

export async function deleteBlock(userId: string, id: string, requestedWorkspaceId: string) {
  await getWorkspaceAccess(userId, requestedWorkspaceId);
  await prisma.$transaction(async (tx) => {
    await lockUserSchedule(tx, userId);
    const block = await tx.scheduleBlock.findFirst({ where: { id, userId } });
    if (!block) throw AppError.notFound("Schedule block");
    const blockMembership = await tx.workspaceMember.findFirst({ where: { userId, workspaceId: block.workspaceId }, select: { role: true } });
    if (!blockMembership) throw AppError.notFound("Schedule block");
    if (blockMembership.role === "guest") throw new AppError("Guests cannot delete schedule blocks in this workspace", 403, { code: "WORKSPACE_FORBIDDEN" });

    if (block.routineOccurrenceId) {
      await tx.routineOccurrence.updateMany({
        where: { id: block.routineOccurrenceId, userId, status: "planned" },
        data: { status: "skipped", skippedAt: new Date() },
      });
    }
    // Deleting a calendar block never deletes or mutates its linked task.
    await tx.scheduleBlock.delete({ where: { id: block.id } });
  });
}

/**
 * Marks elapsed planned blocks as missed in one serialized transaction.
 * Routine check-ins are updated atomically with their calendar blocks so the
 * calendar and habit history can never disagree after a scheduler/API race.
 */
export async function sweepMissed(userId: string, workspaceId: string, now = new Date()) {
  await getWorkspaceAccess(userId, workspaceId);
  return prisma.$transaction(async (tx) => {
    await lockUserSchedule(tx, userId);
    const memberships = await tx.workspaceMember.findMany({ where: { userId }, select: { workspaceId: true } });
    const workspaceIds = memberships.map((membership) => membership.workspaceId);
    if (workspaceIds.length === 0) return { missedCount: 0, taskIds: [] as string[] };
    const overdue = await tx.scheduleBlock.findMany({
      where: { userId, workspaceId: { in: workspaceIds }, status: "planned", endsAt: { lt: now } },
      select: { id: true, workspaceId: true, taskId: true, routineOccurrenceId: true, startsAt: true, endsAt: true, task: { select: { status: true } } },
    });
    if (overdue.length > 0) {
      for (const block of overdue) {
        const updated = await tx.scheduleBlock.updateMany({
          where: { id: block.id, userId, status: "planned" },
          data: { status: "missed", version: { increment: 1 } },
        });
        if (updated.count !== 1) continue;
        await enqueueScheduleTrigger(tx, {
          userId,
          workspaceId: block.workspaceId,
          type: "block_missed",
          scopeStart: block.startsAt,
          scopeEnd: block.endsAt,
          payload: { blockId: block.id, taskId: block.taskId },
        });
        if (block.taskId && block.task?.status !== "done" && block.task?.status !== "cancelled") {
          await enqueueScheduleTrigger(tx, {
            userId,
            workspaceId: block.workspaceId,
            type: "task_overrun",
            scopeStart: block.startsAt,
            scopeEnd: block.endsAt,
            payload: { blockId: block.id, taskId: block.taskId },
          });
        }
      }
    }

    const occurrenceIds = overdue.flatMap((block) => block.routineOccurrenceId ? [block.routineOccurrenceId] : []);
    if (occurrenceIds.length > 0) {
      await tx.routineOccurrence.updateMany({
        where: { id: { in: occurrenceIds }, userId, status: "planned" },
        data: { status: "missed", completedAt: null, skippedAt: null },
      });
    }

    const taskIds = [...new Set(overdue.flatMap((block) => block.taskId ? [block.taskId] : []))];
    return { missedCount: overdue.length, taskIds };
  });
}
