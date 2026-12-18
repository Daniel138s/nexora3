import { createHash } from "node:crypto";
import { AppError } from "../../common/errors/app-error.js";
import { lockUserMutation } from "../../common/utils/lock-user.js";
import { localDate, plannerHorizonOffsetForCalendarDayCount, planningHorizonEnd, zonedTimeToUtc } from "../../common/utils/time.js";
import { prisma, type Prisma } from "../../infrastructure/prisma.js";
import { availabilitySchema, DEFAULT_AVAILABILITY, type AvailabilityWindow } from "../users/availability.js";
import { buildAdaptiveProfile, applyDurationCalibration, type AdaptiveProfile } from "../adaptive/adaptive-learning.js";
import { buildBehavioralLearningProfile, type BehavioralLearningProfile } from "../adaptive/behavior-learning.js";
import { buildAdaptiveSchedulingOptions, type AdaptiveScheduleScenarioId, type AdaptiveSchedulingResult } from "../schedule/adaptive-scheduling.js";
import { buildAdaptiveReschedulingSummary, recoveryContextExplanation } from "../schedule/adaptive-rescheduling.js";
import { buildNextActionBriefing } from "../ai/decision-core.js";
import { assertScheduleBlocksWithinPolicy, assertTaskDependenciesScheduledBefore, assertUserCalendarConnectionsFresh, loadSchedulePolicyContext } from "../schedule/schedule-policy.js";
import { sweepMissed as sweepElapsedScheduleBlocks } from "../schedule/schedule.service.js";
import type { PlannerInput } from "../schedule/planner.js";
import type { BlockInput } from "../schedule/schedule.schema.js";
import {
  storedAdaptivePlanSchema,
  storedScheduleCommitResultSchema,
  storedScheduleInputSchema,
  type ProposeMyWorkScheduleInput,
  type ProposeMyWorkRescheduleInput,
} from "./scheduling.schema.js";

const OPEN_STATUSES = ["todo", "in_progress"] as const;
const PLAN_TTL_MINUTES = 30;
const PLAN_REVIEW_BUFFER_MINUTES = 10;
const MAX_PLANNABLE_TASKS = 500;
const MAX_PLAN_BLOCKS = 200;
const MINUTE_MS = 60_000;

type QueryClient = Prisma.TransactionClient;

type WorkspaceMembership = {
  workspaceId: string;
  role: "owner" | "admin" | "member" | "guest";
  workspace: {
    id: string;
    name: string;
    type: "personal" | "team";
    ownerId: string;
  };
};

type BusyInterval = { start: Date; end: Date };
type PlannerCommitment = {
  kind: "schedule_block" | "external_event";
  id: string;
  title: string;
  startsAt: Date;
  endsAt: Date;
  status: string;
  task: { id: string; title: string; status: string; goalTitle: string | null } | null;
  provider: string | null;
  isAllDay: boolean;
};

type UnifiedTask = {
  id: string;
  workspaceId: string;
  title: string;
  status: "todo" | "in_progress";
  priority: "low" | "medium" | "high" | "urgent";
  startAt: Date | null;
  dueAt: Date | null;
  estimatedMinutes: number | null;
  originalEstimatedMinutes: number | null;
  estimateAdjustmentFactor: number;
  estimateAdjustmentReason: string | null;
  estimateCalibrationSamples: number;
  energyRequirement: "low" | "medium" | "high";
  focusRequirement: "low" | "medium" | "high";
  splitAllowed: boolean;
  updatedAt: Date;
  workspace: { id: string; name: string; type: "personal" | "team"; ownerId: string; role: WorkspaceMembership["role"] };
  project: { id: string; name: string } | null;
  goal: { id: string; title: string; status: string; deadline: Date | null } | null;
  dependencies: Array<{ id: string; title: string; status: string }>;
};

type UnifiedSnapshot = {
  snapshotHash: string;
  timezone: string;
  availability: AvailabilityWindow[];
  maxDailyWorkMinutes: number;
  bufferMinutes: number;
  tasks: UnifiedTask[];
  busy: BusyInterval[];
  calendarCommitments: PlannerCommitment[];
  adaptiveProfile: AdaptiveProfile;
  behaviorProfile: BehavioralLearningProfile;
  taskMetadata: Map<string, Record<string, unknown>>;
  workspaceSummary: { personal: number; team: number; total: number };
  taskSummary: { personal: number; team: number; total: number; readOnlyTeamTasksExcluded: boolean };
  historyBlocks: Array<{ id: string; taskId: string | null; status: string; startsAt: Date; endsAt: Date }>;
};

function toInputJson(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value ?? null)) as Prisma.InputJsonValue;
}

function toIso(value: Date | null): string | null {
  return value?.toISOString() ?? null;
}

function hashSnapshot(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function getTaskScopeClauses(
  userId: string,
  memberships: WorkspaceMembership[],
) {
  const personalWorkspaceIds = memberships
    .filter((item) => item.workspace.type === "personal" && item.workspace.ownerId === userId)
    .map((item) => item.workspaceId);
  // Guest membership is intentionally read-only and cannot create schedule blocks.
  const teamWorkspaceIds = memberships
    .filter((item) => item.workspace.type === "team" && item.role !== "guest")
    .map((item) => item.workspaceId);

  const clauses: Prisma.TaskWhereInput[] = [];
  if (personalWorkspaceIds.length > 0) {
    clauses.push({ workspaceId: { in: personalWorkspaceIds }, userId });
  }
  if (teamWorkspaceIds.length > 0) {
    clauses.push({ workspaceId: { in: teamWorkspaceIds }, assigneeId: userId });
  }

  return { personalWorkspaceIds, teamWorkspaceIds, clauses };
}

function buildStartOfLocalDay(referenceTime: Date, timezone: string): Date {
  const today = localDate(referenceTime, timezone);
  return zonedTimeToUtc({
    year: today.year,
    month: today.month,
    day: today.day,
    hour: 0,
    minute: 0,
  }, timezone);
}

async function loadUnifiedSnapshot(
  db: QueryClient,
  userId: string,
  input: ProposeMyWorkScheduleInput,
  referenceTime: Date,
  options: { allowMissingRequestedTasks?: boolean } = {},
): Promise<UnifiedSnapshot> {
  await assertUserCalendarConnectionsFresh(db, userId, referenceTime);
  const memberships = await db.workspaceMember.findMany({
    where: { userId },
    select: {
      workspaceId: true,
      role: true,
      workspace: { select: { id: true, name: true, type: true, ownerId: true } },
    },
    orderBy: [{ joinedAt: "asc" }, { workspaceId: "asc" }],
  }) as WorkspaceMembership[];

  const { personalWorkspaceIds, teamWorkspaceIds, clauses } = getTaskScopeClauses(userId, memberships);
  const workspaceIds = [...new Set([...personalWorkspaceIds, ...teamWorkspaceIds])].sort();
  const [user, preference] = await Promise.all([
    db.user.findUniqueOrThrow({ where: { id: userId }, select: { timezone: true } }),
    db.userPreference.findUnique({
      where: { userId },
      select: { availability: true, maxDailyWorkMinutes: true, bufferMinutes: true },
    }),
  ]);
  const timezone = user.timezone;
  const horizonEnd = planningHorizonEnd(referenceTime, timezone, input.horizonDays, PLAN_REVIEW_BUFFER_MINUTES);
  const availabilityResult = availabilitySchema.safeParse(preference?.availability);
  const availability = availabilityResult.success ? availabilityResult.data : DEFAULT_AVAILABILITY;
  const maxDailyWorkMinutes = preference?.maxDailyWorkMinutes ?? 360;
  const bufferMinutes = preference?.bufferMinutes ?? 10;
  const startOfToday = buildStartOfLocalDay(referenceTime, timezone);

  const taskWhere: Prisma.TaskWhereInput | null = clauses.length > 0
    ? {
        AND: [
          { status: { in: [...OPEN_STATUSES] } },
          { OR: clauses },
          { blocks: { none: { userId, status: "planned", endsAt: { gt: referenceTime } } } },
          ...(input.taskIds ? [{ id: { in: input.taskIds } }] : []),
        ],
      }
    : null;

  const [rawTasks, busyBlocks, externalEvents, focusSessions, completedTasks, historyBlocks, behaviorEvents] = await Promise.all([
    taskWhere
      ? db.task.findMany({
          where: taskWhere,
          orderBy: [{ dueAt: { sort: "asc", nulls: "last" } }, { priority: "desc" }, { id: "asc" }],
          take: MAX_PLANNABLE_TASKS + 1,
          select: {
            id: true,
            workspaceId: true,
            title: true,
            status: true,
            priority: true,
            startAt: true,
            dueAt: true,
            estimatedMinutes: true,
            energyRequirement: true,
            focusRequirement: true,
            splitAllowed: true,
            updatedAt: true,
            workspace: { select: { id: true, name: true, type: true, ownerId: true } },
            project: { select: { id: true, name: true } },
            goal: { select: { id: true, title: true, status: true, deadline: true } },
            dependencies: {
              select: { dependsOn: { select: { id: true, title: true, status: true } } },
            },
          },
        })
      : Promise.resolve([]),
    db.scheduleBlock.findMany({
      where: {
        userId,
        startsAt: { lt: horizonEnd },
        OR: [
          { status: "planned", endsAt: { gt: referenceTime } },
          { status: "completed", endsAt: { gt: startOfToday } },
        ],
      },
      select: {
        id: true, workspaceId: true, status: true, title: true, taskId: true, startsAt: true, endsAt: true,
        task: { select: { id: true, title: true, status: true, goal: { select: { title: true } } } },
      },
      orderBy: [{ startsAt: "asc" }, { id: "asc" }],
    }),
    db.calendarExternalEvent.findMany({
      where: {
        connection: { userId, status: "active" },
        status: { not: "cancelled" },
        startAt: { lt: horizonEnd },
        endAt: { gt: referenceTime },
      },
      select: { id: true, connectionId: true, status: true, title: true, isAllDay: true, startAt: true, endAt: true, updatedAt: true },
      orderBy: [{ startAt: "asc" }, { id: "asc" }],
    }),
    workspaceIds.length > 0
      ? db.focusSession.findMany({
          where: {
            userId,
            workspaceId: { in: workspaceIds },
            mode: "focus",
            status: "completed",
            startedAt: { gte: new Date(referenceTime.getTime() - 180 * 86_400_000), lte: referenceTime },
          },
          select: { id: true, taskId: true, mode: true, status: true, elapsedSeconds: true, startedAt: true, qualityRating: true, distractionCount: true },
          orderBy: [{ startedAt: "desc" }, { id: "asc" }],
          take: 2000,
        })
      : Promise.resolve([]),
    clauses.length > 0
      ? db.task.findMany({
          where: {
            AND: [
              { status: "done", completedAt: { gte: new Date(referenceTime.getTime() - 180 * 86_400_000), lte: referenceTime } },
              { OR: clauses },
            ],
          },
          select: { id: true, status: true, estimatedMinutes: true, completedAt: true, energyRequirement: true, focusRequirement: true, dueAt: true },
          orderBy: [{ completedAt: "desc" }, { id: "asc" }],
          take: 1000,
        })
      : Promise.resolve([]),
    db.scheduleBlock.findMany({
      where: {
        userId,
        startsAt: { gte: new Date(referenceTime.getTime() - 180 * 86_400_000), lte: referenceTime },
        status: { in: ["completed", "missed", "cancelled", "planned"] },
      },
      select: { id: true, taskId: true, status: true, startsAt: true, endsAt: true },
      orderBy: [{ startsAt: "desc" }, { id: "asc" }],
      take: 2000,
    }),
    db.behaviorEvent.findMany({
      where: { userId, occurredAt: { gte: new Date(referenceTime.getTime() - 180 * 86_400_000), lte: referenceTime } },
      select: { id: true, eventType: true, occurredAt: true },
      orderBy: [{ occurredAt: "desc" }, { id: "asc" }],
      take: 5000,
    }),
  ]);

  if (rawTasks.length > MAX_PLANNABLE_TASKS) {
    throw AppError.unprocessable(`Your current workload contains more than ${MAX_PLANNABLE_TASKS} unscheduled tasks. Select a smaller task set to build a reliable plan.`);
  }
  if (input.taskIds && rawTasks.length !== input.taskIds.length && !options.allowMissingRequestedTasks) {
    throw AppError.notFound("One or more schedulable tasks");
  }

  const adaptiveProfile = buildAdaptiveProfile({
    timezone,
    now: referenceTime,
    sessions: focusSessions,
    tasks: completedTasks,
  });
  const behaviorProfile = buildBehavioralLearningProfile({
    timezone,
    blocks: historyBlocks,
    tasks: completedTasks.map((task) => ({ dueAt: task.dueAt, completedAt: task.completedAt })),
    focusSessions: focusSessions.map((session) => ({
      startedAt: session.startedAt,
      elapsedSeconds: session.elapsedSeconds,
      qualityRating: session.qualityRating,
      status: session.status,
    })),
    events: behaviorEvents,
  });

  const taskMetadata = new Map<string, Record<string, unknown>>();
  const tasks: UnifiedTask[] = rawTasks.map((task) => {
    if (task.status !== "todo" && task.status !== "in_progress") {
      throw AppError.conflict("A task changed status while the planning snapshot was being assembled", "TASK_NOT_SCHEDULABLE");
    }
    const membership = memberships.find((item) => item.workspaceId === task.workspaceId);
    const role = membership?.role ?? "guest";
    const source = task.workspace.type === "personal" ? "personal" : "team";
    const calibrated = task.estimatedMinutes === null
      ? { minutes: null, factor: 1, adjusted: false, reason: null }
      : applyDurationCalibration({
          minutes: task.estimatedMinutes,
          energyRequirement: task.energyRequirement,
          focusRequirement: task.focusRequirement,
          profile: adaptiveProfile,
        });
    const estimateCalibrationSamples = adaptiveProfile.durationCalibrations.find((calibration) =>
      calibration.energyRequirement === task.energyRequirement
      && calibration.focusRequirement === task.focusRequirement,
    )?.sampleTasks ?? 0;
    const dependencies = task.dependencies
      .map((dependency) => dependency.dependsOn)
      .sort((a, b) => a.id.localeCompare(b.id));
    const normalized: UnifiedTask = {
      id: task.id,
      workspaceId: task.workspaceId,
      title: task.title,
      status: task.status,
      priority: task.priority,
      startAt: task.startAt,
      dueAt: task.dueAt,
      estimatedMinutes: calibrated.minutes,
      originalEstimatedMinutes: task.estimatedMinutes,
      estimateAdjustmentFactor: calibrated.factor,
      estimateAdjustmentReason: calibrated.reason,
      estimateCalibrationSamples,
      energyRequirement: task.energyRequirement,
      focusRequirement: task.focusRequirement,
      splitAllowed: task.splitAllowed,
      updatedAt: task.updatedAt,
      workspace: { id: task.workspace.id, name: task.workspace.name, type: task.workspace.type, ownerId: task.workspace.ownerId, role },
      project: task.project,
      goal: task.goal,
      dependencies,
    };
    taskMetadata.set(task.id, {
      workspaceId: task.workspaceId,
      workspaceName: task.workspace.name,
      source,
      projectId: task.project?.id ?? null,
      projectName: task.project?.name ?? null,
      goalId: task.goal?.id ?? null,
      goalTitle: task.goal?.title ?? null,
      goalStatus: task.goal?.status ?? null,
      goalDeadline: task.goal?.deadline ?? null,
      priority: task.priority,
      startAt: task.startAt,
      dueAt: task.dueAt,
      estimatedMinutes: task.estimatedMinutes,
      planningEstimateMinutes: calibrated.minutes,
      estimateAdjusted: calibrated.adjusted,
      estimateAdjustmentFactor: calibrated.factor,
      estimateAdjustmentReason: calibrated.reason,
      permissions: { canSchedule: role !== "guest", canComplete: role !== "guest", canEdit: role !== "guest" },
    });
    return normalized;
  });

  const busy: BusyInterval[] = [
    ...busyBlocks.map((block) => ({ start: block.startsAt, end: block.endsAt })),
    ...externalEvents.map((event) => ({ start: event.startAt, end: event.endAt })),
  ];
  const calendarCommitments: PlannerCommitment[] = [
    ...busyBlocks
      .filter((block) => block.status === "planned" && block.endsAt > referenceTime)
      .map((block) => ({
        kind: "schedule_block" as const,
        id: block.id,
        title: block.title,
        startsAt: block.startsAt,
        endsAt: block.endsAt,
        status: block.status,
        task: block.task ? { id: block.task.id, title: block.task.title, status: block.task.status, goalTitle: block.task.goal?.title ?? null } : null,
        provider: null,
        isAllDay: false,
      })),
    ...externalEvents.map((event) => ({
      kind: "external_event" as const,
      id: event.id,
      title: event.title,
      startsAt: event.startAt,
      endsAt: event.endAt,
      status: event.status,
      task: null,
      provider: null,
      isAllDay: event.isAllDay,
    })),
  ].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime() || a.id.localeCompare(b.id)).slice(0, 40);

  const snapshotMaterial = {
    referenceTime: referenceTime.toISOString(),
    horizonDays: input.horizonDays,
    taskIds: [...(input.taskIds ?? [])].sort(),
    timezone,
    availability,
    maxDailyWorkMinutes,
    bufferMinutes,
    memberships: memberships.map((item) => ({ workspaceId: item.workspaceId, role: item.role, type: item.workspace.type, ownerId: item.workspace.ownerId, name: item.workspace.name })),
    tasks: rawTasks.map((task) => ({
      id: task.id,
      workspaceId: task.workspaceId,
      title: task.title,
      status: task.status,
      priority: task.priority,
      startAt: toIso(task.startAt),
      dueAt: toIso(task.dueAt),
      estimatedMinutes: task.estimatedMinutes,
      energyRequirement: task.energyRequirement,
      focusRequirement: task.focusRequirement,
      splitAllowed: task.splitAllowed,
      updatedAt: task.updatedAt.toISOString(),
      projectId: task.project?.id ?? null,
      projectName: task.project?.name ?? null,
      goalId: task.goal?.id ?? null,
      goalTitle: task.goal?.title ?? null,
      goalStatus: task.goal?.status ?? null,
      goalDeadline: toIso(task.goal?.deadline ?? null),
      dependencies: task.dependencies.map((dependency) => ({ id: dependency.dependsOn.id, title: dependency.dependsOn.title, status: dependency.dependsOn.status })).sort((a, b) => a.id.localeCompare(b.id)),
    })).sort((a, b) => a.id.localeCompare(b.id)),
    scheduleBlocks: busyBlocks.map((block) => ({ id: block.id, workspaceId: block.workspaceId, taskId: block.taskId, title: block.title, status: block.status, startsAt: block.startsAt.toISOString(), endsAt: block.endsAt.toISOString() })),
    externalEvents: externalEvents.map((event) => ({ id: event.id, connectionId: event.connectionId, title: event.title, isAllDay: event.isAllDay, status: event.status, startAt: event.startAt.toISOString(), endAt: event.endAt.toISOString(), updatedAt: event.updatedAt.toISOString() })),
    historyBlocks: historyBlocks.map((block) => ({ id: block.id, taskId: block.taskId, status: block.status, startsAt: block.startsAt.toISOString(), endsAt: block.endsAt.toISOString() })),
    adaptiveProfile,
    behaviorProfile,
  };

  const personalTaskCount = tasks.filter((task) => task.workspace.type === "personal").length;
  const teamTaskCount = tasks.length - personalTaskCount;
  const readOnlyTeamTasksExcluded = memberships.some((item) => item.workspace.type === "team" && item.role === "guest");

  return {
    snapshotHash: hashSnapshot(snapshotMaterial),
    timezone,
    availability,
    maxDailyWorkMinutes,
    bufferMinutes,
    tasks,
    busy,
    calendarCommitments,
    adaptiveProfile,
    behaviorProfile,
    taskMetadata,
    workspaceSummary: {
      personal: personalWorkspaceIds.length,
      team: memberships.filter((item) => item.workspace.type === "team").length,
      total: memberships.length,
    },
    taskSummary: {
      personal: personalTaskCount,
      team: teamTaskCount,
      total: tasks.length,
      readOnlyTeamTasksExcluded,
    },
    historyBlocks: historyBlocks.map((block) => ({ id: block.id, taskId: block.taskId, status: block.status, startsAt: block.startsAt, endsAt: block.endsAt })),
  };
}

function buildPlannerInput(
  snapshot: UnifiedSnapshot,
  input: ProposeMyWorkScheduleInput,
  now: Date,
  options: { allowPastDueForRecovery?: boolean; reviewBufferMinutes?: number } = {},
): PlannerInput {
  return {
    // Interactive proposals reserve a short review window. Opt-in automatic
    // scheduling passes zero because the user has already granted standing consent.
    now: new Date(now.getTime() + (options.reviewBufferMinutes ?? PLAN_REVIEW_BUFFER_MINUTES) * MINUTE_MS),
    timezone: snapshot.timezone,
    availability: snapshot.availability,
    tasks: snapshot.tasks.map((task) => ({
      id: task.id,
      title: task.title,
      priority: task.priority,
      startAt: task.startAt,
      dueAt: options.allowPastDueForRecovery && task.dueAt && task.dueAt.getTime() < now.getTime() ? null : task.dueAt,
      estimatedMinutes: task.estimatedMinutes,
      originalEstimatedMinutes: task.originalEstimatedMinutes,
      estimateAdjustmentFactor: task.estimateAdjustmentFactor,
      estimateAdjustmentReason: task.estimateAdjustmentReason,
      estimateCalibrationSamples: task.estimateCalibrationSamples,
      energyRequirement: task.energyRequirement,
      focusRequirement: task.focusRequirement,
      splitAllowed: task.splitAllowed,
      dependencies: task.dependencies.map((dependency) => ({ id: dependency.id, title: dependency.title, status: dependency.status })),
    })),
    busy: snapshot.busy,
    horizonDays: input.horizonDays,
    maxDailyMinutes: snapshot.maxDailyWorkMinutes,
    bufferMinutes: snapshot.bufferMinutes,
    focusWindows: snapshot.adaptiveProfile.focusWindows,
  };
}

function enrichOptions(options: AdaptiveSchedulingResult, snapshot: UnifiedSnapshot) {
  return {
    ...options,
    scenarios: options.scenarios.map((scenario) => ({
      ...scenario,
      proposal: {
        ...scenario.proposal,
        blocks: scenario.proposal.blocks.map((block) => ({ ...block, ...(snapshot.taskMetadata.get(block.taskId) ?? {}) })),
        unscheduled: scenario.proposal.unscheduled.map((item) => ({ ...item, ...(snapshot.taskMetadata.get(item.taskId) ?? {}) })),
        taskDecisions: scenario.proposal.taskDecisions.map((item) => ({ ...item, ...(snapshot.taskMetadata.get(item.taskId) ?? {}) })),
      },
    })),
    scopeSummary: snapshot.workspaceSummary,
    taskSummary: snapshot.taskSummary,
  };
}

async function buildMyWorkSchedulePreview(
  userId: string,
  input: ProposeMyWorkScheduleInput,
  now: Date,
  plannerOptions: { reviewBufferMinutes?: number } = {},
) {
  const snapshot = await loadUnifiedSnapshot(prisma, userId, input, now);
  const plannerInput = buildPlannerInput(snapshot, input, now, plannerOptions);
  const options = buildAdaptiveSchedulingOptions(plannerInput, snapshot.behaviorProfile);
  if (options.scenarios.some((scenario) => scenario.proposal.blocks.length > MAX_PLAN_BLOCKS)) {
    throw AppError.unprocessable(`A proposed plan may contain at most ${MAX_PLAN_BLOCKS} schedule blocks. Select fewer tasks or shorten the planning horizon.`);
  }
  return { snapshot, enriched: enrichOptions({ ...options, generatedAt: now.toISOString() }, snapshot) };
}

/** Read-only planner preview. It does not persist a proposal or create blocks. */
export async function previewMyWorkSchedule(
  userId: string,
  input: ProposeMyWorkScheduleInput,
  now = new Date(),
) {
  const { snapshot, enriched } = await buildMyWorkSchedulePreview(userId, input, now, { reviewBufferMinutes: 0 });
  return {
    snapshotHash: snapshot.snapshotHash,
    scopeSummary: snapshot.workspaceSummary,
    taskSummary: snapshot.taskSummary,
    calendarCommitments: snapshot.calendarCommitments.map((item) => ({
      ...item,
      startsAt: item.startsAt.toISOString(),
      endsAt: item.endsAt.toISOString(),
    })),
    proposal: enriched,
    writesPerformed: false as const,
    proposalPersisted: false as const,
  };
}

/**
 * Build the compact read-only decision surface shared by Chat and Today.
 * It reuses the unified cross-workspace planner and never persists a draft.
 */
export async function getMyWorkNextActions(
  userId: string,
  input: ProposeMyWorkScheduleInput,
  now = new Date(),
) {
  // The public next-actions horizon is an inclusive count of local calendar
  // dates (1 means today only). The shared planner keeps its legacy maximum
  // day-offset semantics, so convert at this API boundary rather than changing
  // existing scheduling/proposal contracts.
  const plannerInput = {
    ...input,
    horizonDays: plannerHorizonOffsetForCalendarDayCount(input.horizonDays),
  };
  const { snapshot, enriched } = await buildMyWorkSchedulePreview(userId, plannerInput, now, { reviewBufferMinutes: 0 });
  const selected = enriched.scenarios.find((scenario) => scenario.id === enriched.recommendedScenarioId);
  if (!selected) throw AppError.conflict("The planner did not return its recommended scenario", "PLAN_SCENARIO_MISSING");

  const briefing = buildNextActionBriefing({
    plan: selected.proposal,
    generatedAt: new Date(enriched.generatedAt),
    horizonDays: input.horizonDays,
    maxActions: 3,
  });
  const taskDetails = snapshot.taskMetadata;
  const nextActions = briefing.nextActions.map((action) => {
    const detail = taskDetails.get(action.taskId);
    return {
      ...action,
      kind: "suggested_task" as const,
      source: detail?.["source"] ?? null,
      workspaceName: detail?.["workspaceName"] ?? null,
      projectName: detail?.["projectName"] ?? null,
      goal: detail?.["goalId"] ? {
        id: detail["goalId"],
        title: detail["goalTitle"],
        status: detail["goalStatus"],
        deadline: detail["goalDeadline"],
      } : null,
      priority: detail?.["priority"] ?? null,
      dueAt: detail?.["dueAt"] ?? null,
      originalEstimateMinutes: detail?.["estimatedMinutes"] ?? null,
      planningEstimateMinutes: detail?.["planningEstimateMinutes"] ?? action.minutes,
      estimateAdjusted: detail?.["estimateAdjusted"] ?? action.estimateAdjusted,
      estimateAdjustmentFactor: detail?.["estimateAdjustmentFactor"] ?? 1,
      estimateAdjustmentReason: detail?.["estimateAdjustmentReason"] ?? action.estimateReason,
    };
  });
  const calendarCommitments = snapshot.calendarCommitments.map((item) => ({
    ...item,
    startsAt: item.startsAt.toISOString(),
    endsAt: item.endsAt.toISOString(),
  })).slice(0, 20);
  const firstSuggested = nextActions[0] ?? null;
  const firstCommitment = calendarCommitments
    .filter((item) => !item.isAllDay)
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt))[0] ?? null;
  const commitmentTime = firstCommitment ? Date.parse(firstCommitment.startsAt) : Number.POSITIVE_INFINITY;
  const suggestionTime = firstSuggested ? Date.parse(firstSuggested.startsAt) : Number.POSITIVE_INFINITY;
  const recommendedNextAction = firstCommitment && commitmentTime <= suggestionTime
    ? { ...firstCommitment, kind: "existing_commitment" as const, taskId: firstCommitment.task?.id ?? null }
    : firstSuggested;

  return {
    ...briefing,
    nextActions,
    recommendedNextAction,
    selectedScenario: {
      id: selected.id,
      title: selected.title,
      score: selected.score,
      reason: enriched.recommendationReason,
      tradeoffs: selected.tradeoffs,
    },
    alternatives: enriched.scenarios
      .filter((scenario) => scenario.id !== selected.id)
      .map((scenario) => ({ id: scenario.id, title: scenario.title, score: scenario.score, metrics: scenario.metrics, tradeoffs: scenario.tradeoffs })),
    scopeSummary: snapshot.workspaceSummary,
    taskSummary: snapshot.taskSummary,
    calendarCommitments,
    plannerWarnings: selected.proposal.warnings,
    writesPerformed: false as const,
    proposalPersisted: false as const,
    snapshotHash: snapshot.snapshotHash,
  };
}

export async function proposeMyWorkSchedule(
  userId: string,
  input: ProposeMyWorkScheduleInput,
  now = new Date(),
  plannerOptions: { reviewBufferMinutes?: number } = {},
) {
  const { snapshot, enriched } = await buildMyWorkSchedulePreview(userId, input, now, plannerOptions);
  const expiresAt = new Date(now.getTime() + PLAN_TTL_MINUTES * MINUTE_MS);
  const storedInput = { ...input, snapshotAt: now.toISOString() };

  const record = await prisma.schedulePlanProposal.create({
    data: {
      userId,
      status: "draft",
      snapshotHash: snapshot.snapshotHash,
      input: toInputJson(storedInput),
      proposal: toInputJson(enriched),
      expiresAt,
    },
    select: { id: true, status: true, snapshotHash: true, createdAt: true, expiresAt: true },
  });

  return {
    id: record.id,
    status: record.status,
    snapshotHash: record.snapshotHash,
    createdAt: record.createdAt,
    expiresAt: record.expiresAt,
    proposal: enriched,
  };
}

/**
 * Build a recovery proposal from missed schedule blocks and overdue open work.
 * Past deadlines are preserved as risk metadata, but removed as hard placement
 * constraints so the planner can offer a recovery slot without pretending the
 * original deadline can still be met.
 */
export async function proposeMyWorkReschedule(userId: string, input: ProposeMyWorkRescheduleInput, now = new Date()) {
  // Match the calendar's existing housekeeping behavior so My Work can recover
  // elapsed blocks even when the user has not opened the Calendar page first.
  const sweepMembership = await prisma.workspaceMember.findFirst({ where: { userId, workspace: { type: "personal", ownerId: userId } }, select: { workspaceId: true } });
  const sweepResult = sweepMembership
    ? await sweepElapsedScheduleBlocks(userId, sweepMembership.workspaceId, now)
    : { missedCount: 0, taskIds: [] as string[] };
  const snapshot = await loadUnifiedSnapshot(prisma, userId, {
    horizonDays: input.horizonDays,
    ...(input.taskIds ? { taskIds: input.taskIds } : {}),
  }, now);
  const missedCounts = new Map<string, number>();
  for (const block of snapshot.historyBlocks) {
    if (block.status === "missed" && block.taskId) missedCounts.set(block.taskId, (missedCounts.get(block.taskId) ?? 0) + 1);
  }

  const candidateTasks = input.taskIds
    ? snapshot.tasks
    : snapshot.tasks.filter((task) => (missedCounts.get(task.id) ?? 0) > 0 || Boolean(task.dueAt && task.dueAt.getTime() < now.getTime()));
  if (candidateTasks.length === 0) {
    throw new AppError("No missed or overdue open tasks were found. You can use the regular AI Planner to schedule upcoming work.", 422, { code: "NO_RECOVERABLE_TASKS" });
  }

  const candidateIds = new Set(candidateTasks.map((task) => task.id));
  const candidateMetadata = new Map([...snapshot.taskMetadata.entries()].filter(([taskId]) => candidateIds.has(taskId)));
  const personalCount = candidateTasks.filter((task) => task.workspace.type === "personal").length;
  const planningSnapshot: UnifiedSnapshot = {
    ...snapshot,
    tasks: candidateTasks,
    taskMetadata: candidateMetadata,
    taskSummary: {
      personal: personalCount,
      team: candidateTasks.length - personalCount,
      total: candidateTasks.length,
      readOnlyTeamTasksExcluded: snapshot.taskSummary.readOnlyTeamTasksExcluded,
    },
  };

  const plannerInput = buildPlannerInput(planningSnapshot, { horizonDays: input.horizonDays, ...(input.taskIds ? { taskIds: input.taskIds } : {}) }, now, { allowPastDueForRecovery: true });
  const options = buildAdaptiveSchedulingOptions(plannerInput, snapshot.behaviorProfile);
  if (options.scenarios.some((scenario) => scenario.proposal.blocks.length > MAX_PLAN_BLOCKS)) {
    throw AppError.unprocessable(`A recovery proposal may contain at most ${MAX_PLAN_BLOCKS} schedule blocks. Select fewer tasks or shorten the planning horizon.`);
  }

  const enriched = enrichOptions({ ...options, generatedAt: now.toISOString() }, planningSnapshot);
  const scenarioRecovery = enriched.scenarios.map((scenario, index) => {
    const sourceScenario = options.scenarios[index]!;
    return {
      ...scenario,
      rescheduling: buildAdaptiveReschedulingSummary({
        tasks: candidateTasks.map((task) => ({
          id: task.id,
          title: task.title,
          dueAt: task.dueAt,
          estimatedMinutes: task.estimatedMinutes,
          splitAllowed: task.splitAllowed,
          dependencies: task.dependencies,
          missedBlockCount: missedCounts.get(task.id) ?? 0,
        })),
        proposal: sourceScenario.proposal,
        now,
        horizonDays: input.horizonDays,
        ...(input.reason ? { reason: input.reason } : {}),
        ...(input.notes ? { notes: input.notes } : {}),
        elapsedBlocksMarkedMissed: sweepResult.missedCount,
      }),
    };
  });
  const recommendedRecovery = scenarioRecovery.find((scenario) => scenario.id === options.recommendedScenarioId)?.rescheduling;
  const proposal = {
    ...enriched,
    scenarios: scenarioRecovery,
    rescheduling: {
      ...recommendedRecovery,
      elapsedBlocksMarkedMissed: sweepResult.missedCount,
      contextExplanation: recoveryContextExplanation(input.reason),
    },
  };

  const expiresAt = new Date(now.getTime() + PLAN_TTL_MINUTES * MINUTE_MS);
  const storedInput = {
    horizonDays: input.horizonDays,
    ...(input.taskIds ? { taskIds: input.taskIds } : {}),
    snapshotAt: now.toISOString(),
    mode: "reschedule" as const,
    ...(input.reason ? { reason: input.reason } : {}),
    ...(input.notes ? { notes: input.notes } : {}),
  };
  const record = await prisma.schedulePlanProposal.create({
    data: {
      userId,
      status: "draft",
      snapshotHash: snapshot.snapshotHash,
      input: toInputJson(storedInput),
      proposal: toInputJson(proposal),
      expiresAt,
    },
    select: { id: true, status: true, snapshotHash: true, createdAt: true, expiresAt: true },
  });

  return {
    id: record.id,
    status: record.status,
    snapshotHash: record.snapshotHash,
    createdAt: record.createdAt,
    expiresAt: record.expiresAt,
    proposal,
  };
}

/** Mark abandoned draft proposals as expired without deleting their audit history. */
export async function expireStaleSchedulePlanProposals(now = new Date()) {
  const result = await prisma.schedulePlanProposal.updateMany({
    where: { status: "draft", expiresAt: { lte: now } },
    data: { status: "expired" },
  });
  return result.count;
}

export async function getMyWorkSchedulePlan(userId: string, id: string, now = new Date()) {
  const record = await prisma.schedulePlanProposal.findFirst({ where: { id, userId } });
  if (!record) throw AppError.notFound("Schedule plan");
  if (record.status === "draft" && record.expiresAt <= now) {
    await prisma.schedulePlanProposal.updateMany({ where: { id, userId, status: "draft" }, data: { status: "expired" } });
    return await prisma.schedulePlanProposal.findFirst({ where: { id, userId } }) ?? { ...record, status: "expired" as const };
  }
  return record;
}

function assertUnifiedCommitPolicy(
  blocks: Array<{ taskId: string; title: string; startsAt: Date; endsAt: Date }>,
  snapshot: UnifiedSnapshot,
  scenarioId: AdaptiveScheduleScenarioId,
  now: Date,
) {
  assertScheduleBlocksWithinPolicy(
    blocks,
    {
      timezone: snapshot.timezone,
      availability: snapshot.availability,
      maxDailyWorkMinutes: snapshot.maxDailyWorkMinutes,
      busy: snapshot.busy,
    },
    now,
    { maxDailyMultiplier: scenarioId === "lighter_load" ? 0.85 : 1 },
  );
}

/**
 * Commit exact-time blocks for the user's own work across multiple workspaces.
 * This is the cross-workspace counterpart to the workspace-local createBlocks
 * service and shares its per-user schedule lock/conflict checks.
 */
export async function createMyWorkScheduleBlocks(
  userId: string,
  blocks: BlockInput[],
  defaultWorkspaceId?: string,
  now = new Date(),
) {
  if (blocks.length === 0 || blocks.length > 50) throw AppError.badRequest("Provide between 1 and 50 calendar blocks");
  const sorted = [...blocks].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  for (let index = 1; index < sorted.length; index += 1) {
    if (sorted[index]!.startsAt < sorted[index - 1]!.endsAt) {
      throw new AppError("Submitted blocks overlap each other", 409, { code: "SCHEDULE_CONFLICT" });
    }
  }

  const taskIds = [...new Set(blocks.flatMap((block) => block.taskId ? [block.taskId] : []))];
  return prisma.$transaction(async (tx) => {
    await lockUserMutation(tx, userId);
    const policyContext = await loadSchedulePolicyContext(tx, userId, blocks);
    assertScheduleBlocksWithinPolicy(blocks, policyContext, now);

    const memberships = await tx.workspaceMember.findMany({
      where: { userId },
      select: { workspaceId: true, role: true, workspace: { select: { type: true, ownerId: true } } },
    });
    const personalWorkspaceIds = memberships
      .filter((item) => item.workspace.type === "personal" && item.workspace.ownerId === userId)
      .map((item) => item.workspaceId);
    const teamWorkspaceIds = memberships
      .filter((item) => item.workspace.type === "team" && item.role !== "guest")
      .map((item) => item.workspaceId);
    const taskScopeClauses: Prisma.TaskWhereInput[] = [];
    if (personalWorkspaceIds.length > 0) taskScopeClauses.push({ workspaceId: { in: personalWorkspaceIds }, userId });
    if (teamWorkspaceIds.length > 0) taskScopeClauses.push({ workspaceId: { in: teamWorkspaceIds }, assigneeId: userId });

    const tasks = taskIds.length > 0 && taskScopeClauses.length > 0
      ? await tx.task.findMany({
          where: { id: { in: taskIds }, OR: taskScopeClauses },
          select: {
            id: true,
            title: true,
            status: true,
            workspaceId: true,
            startAt: true,
            dueAt: true,
            dependencies: { select: { dependsOn: { select: { id: true, title: true, status: true } } } },
          },
        })
      : [];
    if (tasks.length !== taskIds.length) {
      throw AppError.badRequest("Each task must belong to your personal workspace or be assigned to you in a non-guest team workspace");
    }
    const closedTasks = tasks.filter((task) => task.status !== "todo" && task.status !== "in_progress");
    if (closedTasks.length > 0) {
      throw AppError.conflict("A completed or cancelled task cannot receive a new planned calendar block", "TASK_NOT_SCHEDULABLE");
    }
    const taskById = new Map<string, (typeof tasks)[number]>(tasks.map((task): [string, (typeof tasks)[number]] => [task.id, task]));
    for (const block of blocks) {
      if (!block.taskId) continue;
      const task = taskById.get(block.taskId);
      if (!task) continue;
      if (task.startAt && block.startsAt < task.startAt) {
        throw AppError.conflict(`The selected time is before the start date of "${task.title}"`, "TASK_TIME_CONSTRAINT");
      }
      if (task.dueAt && block.endsAt > task.dueAt) {
        throw AppError.conflict(`The selected time ends after the deadline of "${task.title}"`, "TASK_TIME_CONSTRAINT");
      }
    }

    const defaultMembership = defaultWorkspaceId ? memberships.find((item) => item.workspaceId === defaultWorkspaceId) : undefined;
    if (blocks.some((block) => !block.taskId)) {
      if (!defaultWorkspaceId || !defaultMembership) throw AppError.notFound("Workspace");
      if (defaultMembership.role === "guest") throw new AppError("Guests cannot create calendar blocks in this workspace", 403, { code: "WORKSPACE_FORBIDDEN" });
    }

    const selectedTaskIds = new Set(taskIds);
    const indegree = new Map<string, number>(taskIds.map((id): [string, number] => [id, 0]));
    const dependents = new Map<string, string[]>(taskIds.map((id): [string, string[]] => [id, []]));
    for (const task of tasks) {
      for (const dependency of task.dependencies) {
        const prerequisiteId = dependency.dependsOn.id;
        if (dependency.dependsOn.status !== "done" && selectedTaskIds.has(prerequisiteId)) {
          indegree.set(task.id, (indegree.get(task.id) ?? 0) + 1);
          dependents.get(prerequisiteId)?.push(task.id);
        }
      }
    }
    const ready = taskIds.filter((id) => indegree.get(id) === 0);
    let visited = 0;
    while (ready.length > 0) {
      const id = ready.shift()!;
      visited += 1;
      for (const dependentId of dependents.get(id) ?? []) {
        const next = (indegree.get(dependentId) ?? 0) - 1;
        indegree.set(dependentId, next);
        if (next === 0) ready.push(dependentId);
      }
    }
    if (visited !== taskIds.length) {
      throw AppError.conflict("The selected tasks contain a circular dependency and cannot be scheduled together", "TASK_DEPENDENCY_CYCLE");
    }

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

    const rangeStart = new Date(Math.min(...blocks.map((block) => block.startsAt.getTime())));
    const rangeEnd = new Date(Math.max(...blocks.map((block) => block.endsAt.getTime())));
    const existingBlocks = await tx.scheduleBlock.findMany({
      where: { userId, status: { in: ["planned", "completed"] }, startsAt: { lt: rangeEnd }, endsAt: { gt: rangeStart } },
      select: { id: true, startsAt: true, endsAt: true },
    });
    const externalEvents = await tx.calendarExternalEvent.findMany({
      where: {
        connection: { userId, status: "active" },
        status: { not: "cancelled" },
        startAt: { lt: rangeEnd },
        endAt: { gt: rangeStart },
      },
      select: { id: true, startAt: true, endAt: true },
    });
    for (const block of blocks) {
      const conflictIds = [
        ...existingBlocks.filter((item) => item.startsAt < block.endsAt && item.endsAt > block.startsAt).map((item) => item.id),
        ...externalEvents.filter((item) => item.startAt < block.endsAt && item.endAt > block.startsAt).map((item) => `external-calendar:${item.id}`),
      ];
      if (conflictIds.length > 0) {
        throw new AppError("The time slot overlaps with existing schedule blocks or external calendar events", 409, {
          code: "SCHEDULE_CONFLICT",
          details: conflictIds.map((id) => ({ field: "startsAt", message: `Overlaps block ${id}` })),
        });
      }
    }

    const created = [];
    for (const block of blocks) {
      const task = block.taskId ? taskById.get(block.taskId) : undefined;
      const title = block.title ?? task?.title;
      if (!title) throw AppError.badRequest("A calendar block needs a title or a valid taskId");
      const workspaceId = task?.workspaceId ?? defaultWorkspaceId;
      if (!workspaceId) throw AppError.badRequest("A workspace is required for a standalone calendar block");
      created.push(await tx.scheduleBlock.create({
        data: {
          workspaceId,
          userId,
          title,
          startsAt: block.startsAt,
          endsAt: block.endsAt,
          ...(block.taskId ? { taskId: block.taskId } : {}),
        },
      }));
    }
    await tx.behaviorEvent.create({
      data: {
        userId,
        eventType: "proposal_accepted",
        subjectType: "proposal",
        metadata: toInputJson({ source: "unified_exact_schedule_commit", blockCount: created.length, taskCount: taskIds.length, committedAt: now.toISOString() }),
      },
    });
    return created;
  });
}

export async function commitMyWorkSchedulePlan(
  userId: string,
  id: string,
  scenarioId: AdaptiveScheduleScenarioId,
  blockIndexes?: number[],
  now = new Date(),
  source: "user_approved" | "auto_schedule" = "user_approved",
  autoScheduleEvent?: { eventId: string; workspaceId: string; taskId: string; locale: string },
) {
  const requestedSelectionKey = blockIndexes ? [...blockIndexes].sort((a, b) => a - b).join(",") : "all";
  if (blockIndexes && (blockIndexes.length === 0 || new Set(blockIndexes).size !== blockIndexes.length)) {
    throw AppError.badRequest("Select at least one unique schedule block");
  }
  const result = await prisma.$transaction(async (tx) => {
    await lockUserMutation(tx, userId);

    await tx.$queryRaw`SELECT "id" FROM "SchedulePlanProposal" WHERE "id" = ${id}::uuid AND "userId" = ${userId}::uuid FOR UPDATE`;
    const record = await tx.schedulePlanProposal.findFirst({ where: { id, userId } });
    if (!record) throw AppError.notFound("Schedule plan");
    if (record.status === "applied") {
      const savedResult = storedScheduleCommitResultSchema.safeParse(record.result);
      if (
        !savedResult.success
        || savedResult.data.scenarioId !== scenarioId
        || (savedResult.data.selectionKey ?? "all") !== requestedSelectionKey
      ) {
        throw AppError.conflict("This schedule plan was already applied with a different scenario or block selection", "SCHEDULE_PLAN_ALREADY_APPLIED");
      }
      const existingBlocks = await tx.scheduleBlock.findMany({
        where: { id: { in: savedResult.data.blockIds }, userId },
        orderBy: [{ startsAt: "asc" }, { id: "asc" }],
      });
      return {
        kind: "success" as const,
        data: {
          proposalId: record.id,
          scenarioId,
          status: "applied" as const,
          blocks: existingBlocks,
          summary: savedResult.data.summary,
        },
      };
    }
    if (record.status !== "draft") throw AppError.conflict("This schedule plan is no longer available to commit", "SCHEDULE_PLAN_NOT_DRAFT");
    if (record.expiresAt <= now) {
      await tx.schedulePlanProposal.update({ where: { id: record.id }, data: { status: "expired" } });
      return { kind: "error" as const, message: "This schedule proposal has expired. Generate a new plan.", code: "SCHEDULE_PLAN_EXPIRED" };
    }

    const storedInput = storedScheduleInputSchema.safeParse(record.input);
    const storedPlan = storedAdaptivePlanSchema.safeParse(record.proposal);
    if (!storedInput.success || !storedPlan.success) {
      await tx.schedulePlanProposal.update({ where: { id: record.id }, data: { status: "expired" } });
      return { kind: "error" as const, message: "The stored schedule proposal is invalid. Generate a new plan.", code: "SCHEDULE_PLAN_INVALID" };
    }

    const scenario = storedPlan.data.scenarios.find((item) => item.id === scenarioId);
    if (!scenario) throw AppError.badRequest("The selected scenario is not part of this proposal");
    const scenarioBlocks = scenario.proposal.blocks;
    const selectedIndexes = blockIndexes ?? scenarioBlocks.map((_, index) => index);
    if (selectedIndexes.some((index) => index >= scenarioBlocks.length)) {
      throw AppError.badRequest("One or more selected schedule blocks do not exist in this proposal");
    }
    const selectedIndexSet = new Set(selectedIndexes);
    const blocks = selectedIndexes.map((index) => scenarioBlocks[index]!);
    if (blocks.length === 0) throw AppError.unprocessable("Select at least one schedulable block to commit");
    const selectedTaskIds = new Set(blocks.map((block) => block.taskId));
    if (scenarioBlocks.some((block, index) => selectedTaskIds.has(block.taskId) !== selectedIndexSet.has(index))) {
      throw AppError.badRequest("Select all proposed blocks for a task together");
    }

    const taskIds = [...selectedTaskIds].sort();
    const input = {
      horizonDays: storedInput.data.horizonDays,
      ...(storedInput.data.taskIds ? { taskIds: storedInput.data.taskIds } : {}),
    };
    const referenceTime = storedInput.data.snapshotAt;
    const lockUser = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { timezone: true } });
    const startOfToday = buildStartOfLocalDay(referenceTime, lockUser.timezone);
    const horizonEnd = planningHorizonEnd(referenceTime, lockUser.timezone, input.horizonDays, PLAN_REVIEW_BUFFER_MINUTES);

    // Lock every row that can affect this user's schedule snapshot. The user lock
    // above follows the same order used by task and schedule mutations elsewhere.
    for (const taskId of taskIds) {
      await tx.$queryRaw`SELECT "id" FROM "Task" WHERE "id" = ${taskId}::uuid FOR UPDATE`;
    }
    await tx.$queryRaw`SELECT "workspaceId" FROM "WorkspaceMember" WHERE "userId" = ${userId}::uuid ORDER BY "workspaceId" FOR SHARE`;
    await tx.$queryRaw`SELECT "id" FROM "ScheduleBlock" WHERE "userId" = ${userId}::uuid AND "startsAt" < ${horizonEnd} AND (("status" = 'planned' AND "endsAt" > ${referenceTime}) OR ("status" = 'completed' AND "endsAt" > ${startOfToday})) ORDER BY "id" FOR SHARE`;
    await tx.$queryRaw`SELECT e."id" FROM "CalendarExternalEvent" e JOIN "CalendarConnection" c ON c."id" = e."connectionId" WHERE c."userId" = ${userId}::uuid AND c."status" = 'active' AND e."status" <> 'cancelled' AND e."startAt" < ${horizonEnd} AND e."endAt" > ${referenceTime} ORDER BY e."id" FOR SHARE OF e, c`;

    const snapshot = await loadUnifiedSnapshot(tx, userId, input, referenceTime, { allowMissingRequestedTasks: true });
    if (snapshot.snapshotHash !== record.snapshotHash) {
      await tx.schedulePlanProposal.update({ where: { id: record.id }, data: { status: "expired" } });
      return { kind: "error" as const, message: "Your tasks, calendar, membership or planning settings changed after this proposal was created. Generate a fresh plan.", code: "SCHEDULE_PLAN_STALE" };
    }

    const taskById = new Map<string, UnifiedTask>(snapshot.tasks.map((task): [string, UnifiedTask] => [task.id, task]));
    for (const block of blocks) {
      const task = taskById.get(block.taskId);
      if (!task || (task.status !== "todo" && task.status !== "in_progress")) {
        throw AppError.conflict("One or more tasks are no longer available for scheduling", "TASK_NOT_SCHEDULABLE");
      }
      if (task.workspace.type === "team" && task.workspace.role === "guest") {
        throw new AppError("You no longer have permission to schedule one or more team tasks", 403, { code: "WORKSPACE_FORBIDDEN" });
      }
    }

    // A user may omit whole tasks from a proposal, but a dependent task must
    // never be committed without its unfinished prerequisite being scheduled
    // earlier (either in this selection or in an existing calendar block).
    const dependencyIds = [...new Set(blocks.flatMap((block) =>
      taskById.get(block.taskId)?.dependencies
        .filter((dependency) => dependency.status !== "done")
        .map((dependency) => dependency.id) ?? [],
    ))];
    const existingDependencyBlocks = dependencyIds.length > 0
      ? await tx.scheduleBlock.findMany({
          where: { userId, taskId: { in: dependencyIds }, status: "planned", endsAt: { gt: now } },
          select: { taskId: true, endsAt: true },
        })
      : [];
    const selectedTasks = [...selectedTaskIds].map((taskId) => taskById.get(taskId)!);
    for (const block of blocks) {
      const task = taskById.get(block.taskId)!;
      if (task.startAt && new Date(block.startsAt).getTime() < task.startAt.getTime()) {
        throw AppError.conflict(`The selected time is before the start date of "${task.title}"`, "TASK_TIME_CONSTRAINT");
      }
      // A deadline that was already past when a recovery proposal was generated
      // remains a recorded risk, not a hard placement constraint. Future
      // deadlines remain strict at commit time.
      if (task.dueAt && task.dueAt.getTime() >= referenceTime.getTime() && new Date(block.endsAt).getTime() > task.dueAt.getTime()) {
        throw AppError.conflict(`The selected time ends after the deadline of "${task.title}"`, "TASK_TIME_CONSTRAINT");
      }
    }
    assertTaskDependenciesScheduledBefore(
      blocks,
      selectedTasks.map((task) => ({ id: task.id, title: task.title, dependencies: task.dependencies })),
      existingDependencyBlocks,
    );

    assertUnifiedCommitPolicy(blocks, snapshot, scenarioId, now);

    const created = [];
    for (const block of blocks) {
      const task = taskById.get(block.taskId)!;
      created.push(await tx.scheduleBlock.create({
        data: {
          workspaceId: task.workspaceId,
          userId,
          taskId: task.id,
          title: task.title,
          startsAt: block.startsAt,
          endsAt: block.endsAt,
        },
      }));
    }

    await tx.behaviorEvent.create({
      data: {
        userId,
        // Automatically applied plans must not be learned as explicit user acceptance.
        eventType: source === "auto_schedule" ? "proposal_auto_applied" : "proposal_accepted",
        subjectType: "proposal",
        subjectId: record.id,
        metadata: toInputJson({ source: source === "auto_schedule" ? "auto_schedule" : "unified_schedule_commit", scenarioId, selectionKey: requestedSelectionKey, blockCount: created.length, taskCount: taskIds.length }),
      },
    });
    if (autoScheduleEvent) {
      const autoBlock = created.find((block) => block.taskId === autoScheduleEvent.taskId);
      if (!autoBlock) throw new AppError("Automatic scheduling did not persist the expected task block", 500, { code: "AUTO_SCHEDULE_RESULT_UNVERIFIED" });
      const isPersian = autoScheduleEvent.locale === "fa";
      await tx.workspaceNotification.createMany({
        data: [{
          workspaceId: autoScheduleEvent.workspaceId,
          recipientId: userId,
          actorId: null,
          type: "auto_schedule",
          title: isPersian ? "وظیفه به‌صورت خودکار زمان‌بندی شد" : "Task scheduled automatically",
          body: isPersian
            ? `وظیفه «${autoBlock.title}» با رعایت ظرفیت، ساعات دسترسی و تعهدهای تقویم زمان‌بندی شد.`
            : `“${autoBlock.title}” was placed using your availability, daily capacity and existing calendar commitments.`,
          data: toInputJson({
            source: "auto_schedule",
            taskId: autoScheduleEvent.taskId,
            proposalId: record.id,
            scheduleBlockId: autoBlock.id,
            startsAt: autoBlock.startsAt.toISOString(),
            endsAt: autoBlock.endsAt.toISOString(),
          }),
          dedupeKey: `auto-schedule:${autoScheduleEvent.eventId}`,
        }],
        skipDuplicates: true,
      });
    }
    const summary = { blocksCreated: created.length, tasksScheduled: taskIds.length };
    await tx.schedulePlanProposal.update({
      where: { id: record.id },
      data: {
        status: "applied",
        appliedAt: now,
        result: toInputJson({ scenarioId, selectionKey: requestedSelectionKey, blockIds: created.map((block) => block.id), summary }),
      },
    });

    return {
      kind: "success" as const,
      data: {
        proposalId: record.id,
        scenarioId,
        status: "applied" as const,
        blocks: created,
        summary,
      },
    };
  }, { isolationLevel: "Serializable" });

  if (result.kind === "error") throw AppError.conflict(result.message, result.code);
  return result.data;
}


/**
 * Opt-in event handler for a newly created task. It uses the same unified,
 * deterministic planner and transactional commit path as the interactive AI
 * Planner. Only the assignee's own preference can authorize placement; team
 * tasks are never placed on the creator's calendar unless they are assigned
 * to that creator. Existing blocks are treated as immutable commitments.
 */
export async function autoScheduleNewTaskFromEvent(input: {
  taskId: string;
  workspaceId: string;
  eventId: string;
  now?: Date;
}) {
  const now = input.now ?? new Date();
  const task = await prisma.task.findFirst({
    where: { id: input.taskId, workspaceId: input.workspaceId },
    select: {
      id: true,
      title: true,
      status: true,
      assigneeId: true,
      workspace: { select: { id: true, type: true, ownerId: true } },
    },
  });
  if (!task || (task.status !== "todo" && task.status !== "in_progress")) {
    return { status: "not_eligible" as const };
  }

  const userId = task.workspace.type === "personal" ? task.workspace.ownerId : task.assigneeId;
  if (!userId) return { status: "unassigned_team_task" as const };

  const dedupeKey = `auto-schedule:${input.eventId}`;
  const [preference, membership, existingNotification] = await Promise.all([
    prisma.userPreference.findUnique({
      where: { userId },
      select: { autoScheduleNewTasks: true, locale: true },
    }),
    prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId: input.workspaceId, userId } },
      select: { role: true },
    }),
    prisma.workspaceNotification.findUnique({ where: { dedupeKey }, select: { id: true } }),
  ]);
  if (existingNotification) return { status: "already_processed" as const };
  if (!preference?.autoScheduleNewTasks) return { status: "disabled" as const };
  if (!membership || membership.role === "guest") return { status: "not_schedulable" as const };

  const createNotification = async (result: {
    status: "scheduled" | "unscheduled";
    blockId?: string;
    proposalId?: string;
    startsAt?: Date;
    endsAt?: Date;
    reason?: string;
  }) => {
    const isPersian = preference.locale === "fa";
    const title = result.status === "scheduled"
      ? (isPersian ? "وظیفه به‌صورت خودکار زمان‌بندی شد" : "Task scheduled automatically")
      : (isPersian ? "برای این وظیفه زمان خالی پیدا نشد" : "No available time found for this task");
    const body = result.status === "scheduled"
      ? (isPersian ? `وظیفه «${task.title}» با رعایت ظرفیت، ساعات دسترسی و تعهدهای تقویم زمان‌بندی شد.` : `“${task.title}” was placed using your availability, daily capacity and existing calendar commitments.`)
      : (isPersian ? `وظیفه «${task.title}» در تقویم ثبت نشد. ${result.reason ?? "ظرفیت یا زمان آزاد کافی وجود ندارد."}` : `“${task.title}” remains unscheduled. ${result.reason ?? "There was not enough safe capacity or free time."}`);
    await prisma.workspaceNotification.createMany({
      data: [{
        workspaceId: input.workspaceId,
        recipientId: userId,
        actorId: null,
        type: "auto_schedule",
        title,
        body: body.slice(0, 1000),
        data: toInputJson({
          source: "auto_schedule",
          taskId: task.id,
          proposalId: result.proposalId ?? null,
          scheduleBlockId: result.blockId ?? null,
          startsAt: result.startsAt?.toISOString() ?? null,
          endsAt: result.endsAt?.toISOString() ?? null,
          reason: result.reason ?? null,
        }),
        dedupeKey,
      }],
      skipDuplicates: true,
    });
  };

  // A replay after a worker crash must notify from the already-created block,
  // not create a second block or a second proposal.
  const existingBlock = await prisma.scheduleBlock.findFirst({
    where: { userId, taskId: task.id, status: "planned", endsAt: { gt: now } },
    orderBy: [{ startsAt: "asc" }, { id: "asc" }],
  });
  if (existingBlock) {
    return { status: "already_scheduled" as const, blockId: existingBlock.id };
  }

  const proposal = await proposeMyWorkSchedule(
    userId,
    { horizonDays: 30, taskIds: [task.id] },
    now,
    { reviewBufferMinutes: 0 },
  );
  const recommended = proposal.proposal.scenarios.find((scenario) => scenario.id === proposal.proposal.recommendedScenarioId);
  const viableScenario = [...proposal.proposal.scenarios]
    .filter((scenario) => scenario.proposal.blocks.some((block) => block.taskId === task.id))
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))[0];
  const selectedScenario = viableScenario ?? recommended;
  const taskBlocks = selectedScenario?.proposal.blocks.filter((block) => block.taskId === task.id) ?? [];

  if (!selectedScenario || taskBlocks.length === 0) {
    const reason = selectedScenario?.proposal.unscheduled.find((item) => item.taskId === task.id)?.reason
      ?? "No safe slot was found within the next 30 days.";
    await prisma.schedulePlanProposal.updateMany({
      where: { id: proposal.id, status: "draft" },
      data: { status: "expired" },
    });
    await createNotification({ status: "unscheduled", proposalId: proposal.id, reason });
    return { status: "unscheduled" as const, proposalId: proposal.id, reason };
  }

  const committed = await commitMyWorkSchedulePlan(
    userId,
    proposal.id,
    selectedScenario.id,
    undefined,
    now,
    "auto_schedule",
    { eventId: input.eventId, workspaceId: input.workspaceId, taskId: task.id, locale: preference.locale },
  );
  const block = committed.blocks.find((item) => item.taskId === task.id);
  if (!block) {
    throw new AppError("Automatic scheduling did not persist the expected task block", 500, { code: "AUTO_SCHEDULE_RESULT_UNVERIFIED" });
  }
  return { status: "scheduled" as const, proposalId: proposal.id, blockId: block.id };
}


export async function rejectMyWorkSchedulePlan(userId: string, id: string) {
  const result = await prisma.$transaction(async (tx) => {
    await lockUserMutation(tx, userId);
    await tx.$queryRaw`SELECT "id" FROM "SchedulePlanProposal" WHERE "id" = ${id}::uuid AND "userId" = ${userId}::uuid FOR UPDATE`;
    const record = await tx.schedulePlanProposal.findFirst({ where: { id, userId } });
    if (!record) throw AppError.notFound("Schedule plan");
    if (record.status !== "draft") throw AppError.conflict("This schedule plan is no longer available to reject", "SCHEDULE_PLAN_NOT_DRAFT");
    if (record.expiresAt <= new Date()) {
      await tx.schedulePlanProposal.update({ where: { id: record.id }, data: { status: "expired" } });
      return { kind: "expired" as const };
    }

    await tx.schedulePlanProposal.update({ where: { id: record.id }, data: { status: "rejected" } });
    await tx.behaviorEvent.create({
      data: {
        userId,
        eventType: "proposal_rejected",
        subjectType: "proposal",
        subjectId: record.id,
        metadata: toInputJson({ source: "unified_schedule_reject" }),
      },
    });
    return { kind: "rejected" as const, data: { id: record.id, status: "rejected" as const } };
  }, { isolationLevel: "Serializable" });
  if (result.kind === "expired") throw AppError.conflict("This schedule proposal has expired", "SCHEDULE_PLAN_EXPIRED");
  return result.data;
}
