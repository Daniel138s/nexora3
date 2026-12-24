import {
  addDays,
  localDate,
  parseHm,
  zonedTimeToUtc,
} from "../../common/utils/time.js";
import type { AvailabilityWindow } from "../users/availability.js";
import { focusWindowScoreAt, type DemandLevel, type FocusWindow } from "../adaptive/adaptive-learning.js";

/**
 * Deterministic planning engine. This module deliberately has no database or AI
 * dependency so that every scheduling decision can be tested and explained.
 *
 * Rules:
 * - Respect the user's local-time availability, task start dates, and all existing calendar blocks.
 * - Order tasks by earliest deadline, then priority.
 * - Never exceed the daily work limit (existing commitments count against it).
 * - Keep a buffer between planned focus blocks and split long tasks into chunks.
 * - Do not partially reserve a task when the entire estimate cannot be placed.
 */

export type PlannerTask = {
  id: string;
  title: string;
  priority: "low" | "medium" | "high" | "urgent";
  startAt?: Date | null;
  dueAt: Date | null;
  deadlineType?: "hard" | "soft";
  estimatedMinutes: number | null;
  originalEstimatedMinutes?: number | null;
  energyRequirement?: DemandLevel;
  focusRequirement?: DemandLevel;
  splitAllowed?: boolean;
  /** Open prerequisites. Dependencies already marked done do not constrain placement. */
  dependencies?: Array<{ id: string; title: string; status: string }>;
  /** Legacy title-only blocker input used by the workspace-local scheduler. */
  blockedBy?: string[];
  estimateAdjustmentFactor?: number;
  estimateAdjustmentReason?: string | null;
  /** Number of comparable completed tasks supporting the personal duration calibration. */
  estimateCalibrationSamples?: number;
};

export type PlannerEstimateEvidence = {
  source: "user_estimate" | "personal_calibration" | "system_default";
  confidence: "low" | "medium" | "high";
  sampleTasks: number;
};

export type BusyInterval = { start: Date; end: Date };

export type PlannerExistingBlock = {
  id: string;
  taskId: string | null;
  title: string;
  startsAt: Date;
  endsAt: Date;
  lockedByUser?: boolean;
  createdByAI?: boolean;
};

export type PlannerChangeReason = { fa: string; en: string };
export type PlannerChangeSet = {
  added: Array<{ taskId: string; title: string; startsAt: Date; endsAt: Date; reason: PlannerChangeReason }>;
  moved: Array<{ blockId: string; taskId: string; title: string; fromStart: Date; fromEnd: Date; toStart: Date; toEnd: Date; reason: PlannerChangeReason }>;
  removed: Array<{ blockId: string; taskId: string; title: string; startsAt: Date; endsAt: Date; reason: PlannerChangeReason }>;
};

export type PlannerOverflow = {
  taskId: string;
  title: string;
  reason: string;
  reasonFa: string;
  options: { fa: string[]; en: string[] };
};

export type PlannerInput = {
  now: Date;
  timezone: string;
  availability: AvailabilityWindow[];
  tasks: PlannerTask[];
  busy: BusyInterval[];
  /** Includes today plus this many following local calendar days. */
  horizonDays?: number;
  /** Earliest instant at which newly proposed work may start. */
  earliestStartAt?: Date;
  defaultTaskMinutes?: number;
  maxBlockMinutes?: number;
  minChunkMinutes?: number;
  /** New planned work plus existing calendar commitments may not exceed this per day. */
  maxDailyMinutes?: number;
  /** Break inserted between consecutive blocks created by this planner. */
  bufferMinutes?: number;
  focusWindows?: FocusWindow[];
  /** Opt-in constraints and preferences used only by trigger-driven re-planning. */
  replanning?: {
    existingBlocks: PlannerExistingBlock[];
    frozenWindowMinutes?: number;
    useSlack?: boolean;
    reason?: PlannerChangeReason;
  };
};

export type PlannedBlock = {
  taskId: string;
  title: string;
  startsAt: Date;
  endsAt: Date;
};

export type Unscheduled = { taskId: string; title: string; reason: string };

export type PlannerDaySummary = {
  date: string;
  freeWindowMinutes: number;
  availableMinutes: number;
  maxDailyMinutes: number;
  committedMinutes: number;
  scheduledMinutes: number;
  remainingCapacityMinutes: number;
  utilizationPercent: number;
};

export type PlannerSummary = {
  tasksConsidered: number;
  tasksScheduled: number;
  blocksCreated: number;
  unscheduledTasks: number;
  freeWindowMinutes: number;
  availableMinutes: number;
  maxCapacityMinutes: number;
  committedMinutes: number;
  scheduledMinutes: number;
  remainingCapacityMinutes: number;
  utilizationPercent: number;
};

export type PlannerTaskDecision = {
  taskId: string;
  title: string;
  originalEstimateMinutes: number | null;
  planningEstimateMinutes: number;
  estimateAdjusted: boolean;
  estimateAdjustmentFactor: number;
  estimateReason: string | null;
  estimateEvidence: PlannerEstimateEvidence;
  blockedBy: string[];
};

export type PlannerResult = {
  blocks: PlannedBlock[];
  taskDecisions: PlannerTaskDecision[];
  unscheduled: Unscheduled[];
  warnings: string[];
  summary: PlannerSummary;
  days: PlannerDaySummary[];
  overflow: PlannerOverflow[];
  changeSet?: PlannerChangeSet;
};

type Slot = { start: number; end: number; date: string };
type LocalDay = {
  date: string;
  weekday: number;
  start: number;
  end: number;
  hasAvailability: boolean;
};
type Placement = { chunks: Slot[]; remaining: Slot[]; addedByDay: Map<string, number> };
type PlacementFailure = "no-time" | "daily-capacity" | "needs-splitting";

const MINUTE = 60_000;
const PRIORITY_RANK = { urgent: 4, high: 3, medium: 2, low: 1 } as const;
const DEFAULT_DAILY_LIMIT = 360;
const DEFAULT_BUFFER = 10;

function buildEstimateEvidence(task: PlannerTask): PlannerEstimateEvidence {
  const suppliedEstimate = task.originalEstimatedMinutes ?? task.estimatedMinutes;
  const hasSuppliedEstimate = suppliedEstimate !== null
    && Number.isFinite(suppliedEstimate)
    && suppliedEstimate > 0;
  const sampleTasks = Number.isFinite(task.estimateCalibrationSamples)
    ? Math.max(0, Math.floor(task.estimateCalibrationSamples ?? 0))
    : 0;

  if (!hasSuppliedEstimate) {
    return { source: "system_default", confidence: "low", sampleTasks: 0 };
  }
  if (sampleTasks >= 3) {
    return {
      source: "personal_calibration",
      confidence: sampleTasks >= 10 ? "high" : sampleTasks >= 5 ? "medium" : "low",
      sampleTasks,
    };
  }
  return { source: "user_estimate", confidence: "low", sampleTasks: 0 };
}

function assertUniquePlannerDemand(input: PlannerInput): void {
  const taskIds = new Set<string>();
  for (const task of input.tasks) {
    if (!task.id || taskIds.has(task.id)) {
      throw new RangeError(`PlannerInput.tasks contains a missing or duplicate task id: ${task.id || "<empty>"}`);
    }
    taskIds.add(task.id);
    if (task.estimatedMinutes !== null && (!Number.isFinite(task.estimatedMinutes) || task.estimatedMinutes < 0)) {
      throw new RangeError(`Planner task ${task.id} has an invalid estimate; use null for an unknown estimate`);
    }
  }

  const blockIds = new Set<string>();
  for (const block of input.replanning?.existingBlocks ?? []) {
    if (!block.id || blockIds.has(block.id)) {
      throw new RangeError(`PlannerInput.replanning contains a missing or duplicate block id: ${block.id || "<empty>"}`);
    }
    blockIds.add(block.id);
  }
}

function assertPlannerDemandReconciled(
  input: PlannerInput,
  result: PlannerResult,
  fixedBlocks: PlannerExistingBlock[],
): void {
  const taskIds = new Set(input.tasks.map((task) => task.id));
  const decisions = new Map(result.taskDecisions.map((decision) => [decision.taskId, decision]));
  const unscheduledIds = new Set(result.unscheduled.map((item) => item.taskId));
  const fixedMinutes = new Map<string, number>();
  const allocatedMinutes = new Map<string, number>();
  const countMinutes = (block: Pick<PlannerExistingBlock, "startsAt" | "endsAt">) =>
    Math.ceil((block.endsAt.getTime() - block.startsAt.getTime()) / MINUTE);

  for (const block of fixedBlocks) {
    if (block.taskId && taskIds.has(block.taskId)) {
      fixedMinutes.set(block.taskId, (fixedMinutes.get(block.taskId) ?? 0) + countMinutes(block));
    }
  }
  for (const block of result.blocks) {
    allocatedMinutes.set(block.taskId, (allocatedMinutes.get(block.taskId) ?? 0) + countMinutes(block));
  }

  for (const task of input.tasks) {
    const decision = decisions.get(task.id);
    if (!decision) throw new Error(`Planner did not produce a decision for task ${task.id}`);
    const fixed = fixedMinutes.get(task.id) ?? 0;
    const totalAllocated = allocatedMinutes.get(task.id) ?? 0;
    const newlyAllocated = totalAllocated - fixed;
    const expectedNew = unscheduledIds.has(task.id) ? 0 : decision.planningEstimateMinutes;
    if (newlyAllocated < 0 || newlyAllocated !== expectedNew) {
      throw new Error(`Planner demand did not reconcile for task ${task.id}: expected ${expectedNew}, received ${newlyAllocated}`);
    }
  }
}

export function planSchedule(input: PlannerInput): PlannerResult {
  assertUniquePlannerDemand(input);
  const horizonDays = positiveInteger(input.horizonDays, 14, 0, 30);
  const defaultMinutes = positiveInteger(input.defaultTaskMinutes, 30, 1, 24 * 60);
  const maxBlockMinutes = positiveInteger(input.maxBlockMinutes, 120, 1, 12 * 60);
  const minChunkMinutes = positiveInteger(input.minChunkMinutes, 25, 1, 12 * 60);
  const maxDailyMinutes = positiveInteger(input.maxDailyMinutes, DEFAULT_DAILY_LIMIT, 1, 24 * 60);
  const bufferMinutes = nonNegativeInteger(input.bufferMinutes, DEFAULT_BUFFER, 0, 180);
  const nowMs = input.now.getTime();
  const warnings: string[] = [];
  const blocks: PlannedBlock[] = [];
  const unscheduled: Unscheduled[] = [];
  const taskDecisions: PlannerTaskDecision[] = [];

  if (!Number.isFinite(nowMs)) {
    throw new RangeError("PlannerInput.now must be a valid Date");
  }
  if (input.availability.length === 0) {
    warnings.push("No availability is configured, so nothing can be scheduled.");
  }

  const days = buildLocalDays(input, horizonDays);
  const frozenCutoff = nowMs + nonNegativeInteger(input.replanning?.frozenWindowMinutes, 60, 0, 360) * MINUTE;
  const existingBlocks = (input.replanning?.existingBlocks ?? []).filter((block) =>
    Number.isFinite(block.startsAt.getTime())
    && Number.isFinite(block.endsAt.getTime())
    && block.endsAt > block.startsAt
    && block.endsAt.getTime() > nowMs,
  );
  const fixedExistingBlocks = existingBlocks.filter((block) =>
    block.lockedByUser === true
    || block.createdByAI !== true
    || block.startsAt.getTime() <= frozenCutoff,
  );
  const preferredBlocks = existingBlocks.filter((block) => !fixedExistingBlocks.includes(block));
  const intervals = mergeIntervals(
    [
      ...input.busy
        .filter((item) => Number.isFinite(item.start.getTime()) && Number.isFinite(item.end.getTime()))
        .filter((item) => item.end.getTime() > item.start.getTime())
        .map((item) => ({ start: item.start.getTime(), end: item.end.getTime() })),
      ...fixedExistingBlocks.map((block) => ({ start: block.startsAt.getTime(), end: block.endsAt.getTime() })),
    ],
  );
  const committedByDay = countBusyMinutesByDay(days, intervals);
  const requestedEarliest = input.earliestStartAt && Number.isFinite(input.earliestStartAt.getTime())
    ? input.earliestStartAt.getTime()
    : nowMs;
  const earliest = ceilToMinutes(Math.max(nowMs, requestedEarliest), 5);
  const bufferedBusyIntervals = intervals.map((interval) => ({
    start: interval.start - bufferMinutes * MINUTE,
    end: interval.end + bufferMinutes * MINUTE,
  }));
  const initialSlots = subtract(
    buildAvailabilitySlots(input, days, earliest),
    bufferedBusyIntervals,
  );
  const freeWindowByDay = sumSlotsByDay(initialSlots);
  const scheduledByDay = new Map<string, number>();
  let slots = initialSlots.map((slot) => ({ ...slot }));
  for (const block of fixedExistingBlocks) {
    if (block.taskId && input.tasks.some((task) => task.id === block.taskId)) {
      blocks.push({ taskId: block.taskId, title: block.title, startsAt: block.startsAt, endsAt: block.endsAt });
    }
  }

  for (const day of days) {
    const committed = committedByDay.get(day.date) ?? 0;
    if (committed > maxDailyMinutes) {
      warnings.push(
        `${day.date} already has ${committed} booked minutes, above the daily planning limit of ${maxDailyMinutes} minutes.`,
      );
    }
  }

  const taskById = new Map<string, PlannerTask>(input.tasks.map((task): [string, PlannerTask] => [task.id, task]));
  const pending = new Set(input.tasks.map((task) => task.id));
  const scheduledEndByTask = new Map<string, number>();
  for (const block of fixedExistingBlocks) {
    if (block.taskId) scheduledEndByTask.set(block.taskId, Math.max(scheduledEndByTask.get(block.taskId) ?? Number.NEGATIVE_INFINITY, block.endsAt.getTime()));
  }
  const failedTaskIds = new Set<string>();

  while (pending.size > 0) {
    // Kahn-style dependency ordering: a task becomes eligible only after every
    // unfinished prerequisite included in this planning set has been processed.
    const ready = [...pending]
      .map((id) => taskById.get(id)!)
      .filter((task) => (task.dependencies ?? []).every((dependency) =>
        dependency.status === "done" || !taskById.has(dependency.id) || !pending.has(dependency.id),
      ))
      .sort((a, b) => compareTasks(a, b, nowMs, input.replanning?.useSlack === true));

    if (ready.length === 0) {
      // No node is ready: the remaining prerequisite graph contains a cycle,
      // or tasks downstream of that cycle. None can be scheduled safely.
      const cyclicChain = [...pending].map((id) => taskById.get(id)!).sort(compareTasks);
      for (const task of cyclicChain) {
        const estimate = task.estimatedMinutes;
        const taskMinutes = estimate !== null && Number.isFinite(estimate) && estimate > 0 ? Math.ceil(estimate) : defaultMinutes;
        const dependencies = task.dependencies ?? [];
        const blockers = dependencies.filter((dependency) => dependency.status !== "done").map((dependency) => dependency.title);
        taskDecisions.push({
          taskId: task.id,
          title: task.title,
          originalEstimateMinutes: task.originalEstimatedMinutes ?? estimate,
          planningEstimateMinutes: taskMinutes,
          estimateAdjusted: Boolean(task.estimateAdjustmentFactor && Math.abs(task.estimateAdjustmentFactor - 1) >= 0.01),
          estimateAdjustmentFactor: task.estimateAdjustmentFactor ?? 1,
          estimateReason: task.estimateAdjustmentReason ?? null,
          estimateEvidence: buildEstimateEvidence(task),
          blockedBy: blockers.length > 0 ? blockers : task.blockedBy ?? [],
        });
        unscheduled.push({
          taskId: task.id,
          title: task.title,
          reason: "Cannot schedule this task because its prerequisite chain contains a circular dependency.",
        });
        failedTaskIds.add(task.id);
        pending.delete(task.id);
      }
      warnings.push("One or more task dependency chains contain a cycle; those tasks were left unscheduled.");
      break;
    }

    // Process one ready task at a time. This keeps prerequisite completion
    // timestamps available before dependent tasks are placed.
    const task = ready[0]!;
    pending.delete(task.id);
    const estimate = task.estimatedMinutes;
    const taskMinutes = estimate === 0
      ? 0
      : estimate !== null && Number.isFinite(estimate) && estimate > 0
        ? Math.ceil(estimate)
        : defaultMinutes;
    if (estimate !== 0 && (estimate === null || !Number.isFinite(estimate) || estimate <= 0)) {
      warnings.push(`"${task.title}" has no estimate or a non-positive estimate; assumed ${defaultMinutes} minutes.`);
    }

    const dependencies = task.dependencies ?? [];
    const unresolvedDependencies = dependencies.filter((dependency) => dependency.status !== "done");
    const dependencyBlockers = unresolvedDependencies.filter((dependency) =>
      !taskById.has(dependency.id) || failedTaskIds.has(dependency.id) || !scheduledEndByTask.has(dependency.id),
    );
    const legacyBlockers = task.dependencies === undefined ? task.blockedBy ?? [] : [];
    const blockedBy = [...dependencyBlockers.map((dependency) => dependency.title), ...legacyBlockers];
    taskDecisions.push({
      taskId: task.id,
      title: task.title,
      originalEstimateMinutes: task.originalEstimatedMinutes ?? estimate,
      planningEstimateMinutes: taskMinutes,
      estimateAdjusted: Boolean(task.estimateAdjustmentFactor && Math.abs(task.estimateAdjustmentFactor - 1) >= 0.01),
      estimateAdjustmentFactor: task.estimateAdjustmentFactor ?? 1,
      estimateReason: task.estimateAdjustmentReason ?? null,
      estimateEvidence: buildEstimateEvidence(task),
      blockedBy,
    });

    if (blockedBy.length > 0) {
      unscheduled.push({ taskId: task.id, title: task.title, reason: `Blocked by unfinished prerequisite task(s): ${[...new Set(blockedBy)].join(", ")}.` });
      failedTaskIds.add(task.id);
      continue;
    }

    if (task.deadlineType !== "soft" && task.dueAt && task.dueAt.getTime() < nowMs) {
      unscheduled.push({ taskId: task.id, title: task.title, reason: "The due date has already passed." });
      failedTaskIds.add(task.id);
      continue;
    }
    if (task.deadlineType !== "soft" && task.startAt && task.dueAt && task.startAt.getTime() >= task.dueAt.getTime()) {
      unscheduled.push({ taskId: task.id, title: task.title, reason: "The task start date is at or after its due date." });
      failedTaskIds.add(task.id);
      continue;
    }
    if (taskMinutes === 0) continue;

    const prerequisiteReadyAt = unresolvedDependencies.reduce(
      (latest, dependency) => Math.max(latest, scheduledEndByTask.get(dependency.id) ?? latest),
      nowMs,
    );
    const preferredBlocksForTask = preferredBlocks.filter((block) => block.taskId === task.id);
    const focusWindows = input.focusWindows ?? [];
    const placementInput = {
      slots,
      needed: taskMinutes * MINUTE,
      notBefore: Math.max(
        nowMs,
        task.startAt && Number.isFinite(task.startAt.getTime()) ? task.startAt.getTime() : nowMs,
        prerequisiteReadyAt,
      ),
      deadline: task.deadlineType === "soft" && input.replanning
        ? Number.POSITIVE_INFINITY
        : task.dueAt?.getTime() ?? Number.POSITIVE_INFINITY,
      preferredBlocks: preferredBlocksForTask,
      preferExisting: Boolean(input.replanning),
      maxBlock: maxBlockMinutes * MINUTE,
      minChunk: minChunkMinutes * MINUTE,
      buffer: bufferMinutes * MINUTE,
      maxDailyMinutes,
      committedByDay,
      scheduledByDay,
      splitAllowed: task.splitAllowed ?? true,
      focusRequirement: task.focusRequirement ?? "medium",
      energyRequirement: task.energyRequirement ?? "medium",
      focusWindows,
      timezone: input.timezone,
    };
    let placementResult = tryPlace(placementInput);
    const hasSoftPlacementPreference = (placementInput.preferExisting && preferredBlocksForTask.length > 0)
      || focusWindows.some((window) => window.sampleCount >= 3 && window.score !== null);
    if (!placementResult.placement && hasSoftPlacementPreference) {
      // Retry exactly once from the original slots and counters. Movable-block
      // locations and learned focus ratings rank candidates only; they are not
      // hard constraints. Availability, busy blocks, capacity, deadlines,
      // dependencies, buffers, chunking and explicit task constraints remain.
      placementResult = tryPlace({
        ...placementInput,
        preferredBlocks: [],
        preferExisting: false,
        focusWindows: [],
      });
    }

    if (!placementResult.placement) {
      const reason: string = placementResult.failure === "daily-capacity"
        ? `The daily work limit (${maxDailyMinutes} minutes) leaves too little capacity for this task.`
        : placementResult.failure === "needs-splitting"
          ? "This task needs one uninterrupted block, but its estimate is longer than the available focus block. Allow splitting or reduce the estimate."
          : task.dueAt
            ? "Not enough free time before the due date."
            : `Not enough free time in the next ${horizonDays} days.`;
      unscheduled.push({ taskId: task.id, title: task.title, reason });
      failedTaskIds.add(task.id);
      continue;
    }

    const placement = placementResult.placement;
    slots = placement.remaining;
    for (const [date, minutes] of placement.addedByDay) {
      scheduledByDay.set(date, (scheduledByDay.get(date) ?? 0) + minutes);
    }
    for (const chunk of placement.chunks) {
      blocks.push({
        taskId: task.id,
        title: task.title,
        startsAt: new Date(chunk.start),
        endsAt: new Date(chunk.end),
      });
    }
    const taskScheduledEnd = Math.max(...placement.chunks.map((chunk) => chunk.end));
    scheduledEndByTask.set(task.id, Math.max(scheduledEndByTask.get(task.id) ?? Number.NEGATIVE_INFINITY, taskScheduledEnd));
    if (task.deadlineType === "soft" && task.dueAt && taskScheduledEnd > task.dueAt.getTime()) {
      warnings.push(`"${task.title}" is planned after its soft deadline; review the due date or scope.`);
    }
  }

  if (unscheduled.length > 0) {
    warnings.push(`${unscheduled.length} task(s) could not be scheduled; review the reasons and adjust the plan if needed.`);
  }

  blocks.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  const remainingFreeWindowByDay = sumSlotsByDay(slots);
  const daysSummary = days.map((day): PlannerDaySummary => {
    const committedMinutes = committedByDay.get(day.date) ?? 0;
    const scheduledMinutes = scheduledByDay.get(day.date) ?? 0;
    const freeWindowMinutes = freeWindowByDay.get(day.date) ?? 0;
    const dailyCapacityAfterCommitments = Math.max(0, maxDailyMinutes - committedMinutes);
    const availableMinutes = Math.min(freeWindowMinutes, dailyCapacityAfterCommitments);
    const remainingDailyWorkLimit = Math.max(0, maxDailyMinutes - committedMinutes - scheduledMinutes);
    const remainingCapacityMinutes = Math.min(remainingFreeWindowByDay.get(day.date) ?? 0, remainingDailyWorkLimit);
    return {
      date: day.date,
      freeWindowMinutes,
      availableMinutes,
      maxDailyMinutes,
      committedMinutes,
      scheduledMinutes,
      remainingCapacityMinutes,
      utilizationPercent: percentage(committedMinutes + scheduledMinutes, maxDailyMinutes),
    };
  });

  const consideredDays = days.filter((day) => day.hasAvailability || (committedByDay.get(day.date) ?? 0) > 0);
  const maxCapacityMinutes = consideredDays.length * maxDailyMinutes;
  const committedMinutes = consideredDays.reduce((sum, day) => sum + (committedByDay.get(day.date) ?? 0), 0);
  const scheduledMinutes = consideredDays.reduce((sum, day) => sum + (scheduledByDay.get(day.date) ?? 0), 0);
  const freeWindowMinutes = consideredDays.reduce((sum, day) => sum + (freeWindowByDay.get(day.date) ?? 0), 0);
  const availableMinutes = consideredDays.reduce((sum, day) => {
    const committed = committedByDay.get(day.date) ?? 0;
    return sum + Math.min(freeWindowByDay.get(day.date) ?? 0, Math.max(0, maxDailyMinutes - committed));
  }, 0);
  const remainingCapacityMinutes = consideredDays.reduce((sum, day) => {
    const committed = committedByDay.get(day.date) ?? 0;
    const scheduled = scheduledByDay.get(day.date) ?? 0;
    const remainingDailyWorkLimit = Math.max(0, maxDailyMinutes - committed - scheduled);
    return sum + Math.min(remainingFreeWindowByDay.get(day.date) ?? 0, remainingDailyWorkLimit);
  }, 0);
  const scheduledTaskIds = new Set(blocks.map((block) => block.taskId));

  const overflow = unscheduled.map((item): PlannerOverflow => ({
    taskId: item.taskId,
    title: item.title,
    reason: item.reason,
    reasonFa: item.reason.startsWith("Blocked by unfinished prerequisite")
      ? "وابستگی‌های انجام‌نشده مانع زمان‌بندی این وظیفه هستند."
      : item.reason.includes("circular dependency")
        ? "زنجیرهٔ وابستگی این وظیفه دوری است و نیاز به اصلاح دارد."
        : item.reason.includes("due date has already passed")
          ? "موعد این وظیفه گذشته است."
          : item.reason.includes("at or after its due date")
            ? "زمان شروع وظیفه در موعد یا پس از آن قرار دارد."
            : item.reason.includes("daily work limit")
              ? "محدودیت ظرفیت روزانه فضای کافی برای این وظیفه باقی نمی‌گذارد."
              : item.reason.includes("uninterrupted block")
                ? "این وظیفه به یک بازهٔ پیوسته نیاز دارد؛ تقسیم‌کردن یا کاهش برآورد زمان را بررسی کنید."
                : item.reason.includes("before the due date")
                  ? "تا پیش از موعد، زمان خالی کافی وجود ندارد."
                  : "در افق برنامه‌ریزی فعلی زمان خالی کافی پیدا نشد.",
    options: {
      fa: ["ساعات کاری را افزایش دهید", "ددلاین را جابه‌جا کنید", "دامنهٔ کار را کاهش دهید", "کار را واگذار کنید"],
      en: ["Extend working hours", "Move the deadline", "Reduce scope", "Delegate the work"],
    },
  }));
  const result: PlannerResult = {
    blocks,
    taskDecisions,
    unscheduled,
    overflow,
    warnings: [...new Set(warnings)],
    days: daysSummary,
    summary: {
      tasksConsidered: input.tasks.length,
      tasksScheduled: scheduledTaskIds.size,
      blocksCreated: blocks.length,
      unscheduledTasks: unscheduled.length,
      freeWindowMinutes,
      availableMinutes,
      maxCapacityMinutes,
      committedMinutes,
      scheduledMinutes,
      remainingCapacityMinutes,
      utilizationPercent: percentage(committedMinutes + scheduledMinutes, maxCapacityMinutes),
    },
  };
  if (input.replanning) result.changeSet = buildPlannerChangeSet(existingBlocks, blocks, input.replanning.reason);
  assertPlannerDemandReconciled(input, result, fixedExistingBlocks);
  return result;
}

function buildPlannerChangeSet(
  existing: PlannerExistingBlock[],
  planned: PlannedBlock[],
  defaultReason?: PlannerChangeReason,
): PlannerChangeSet {
  const reason = defaultReason ?? {
    fa: "برای رعایت قیود برنامه، این بازچینی کمترین تغییر لازم را اعمال می‌کند.",
    en: "This replan makes the smallest necessary change while preserving scheduling constraints.",
  };
  const oldRemaining = new Set(existing.map((_, index) => index));
  const newRemaining = new Set(planned.map((_, index) => index));

  for (const oldIndex of [...oldRemaining]) {
    const oldBlock = existing[oldIndex]!;
    const match = [...newRemaining].find((newIndex) => {
      const next = planned[newIndex]!;
      return oldBlock.taskId === next.taskId
        && oldBlock.startsAt.getTime() === next.startsAt.getTime()
        && oldBlock.endsAt.getTime() === next.endsAt.getTime();
    });
    if (match !== undefined) {
      oldRemaining.delete(oldIndex);
      newRemaining.delete(match);
    }
  }

  const moved: PlannerChangeSet["moved"] = [];
  for (const oldIndex of [...oldRemaining]) {
    const oldBlock = existing[oldIndex]!;
    if (!oldBlock.taskId) continue;
    const candidateIndex = [...newRemaining]
      .filter((index) => planned[index]!.taskId === oldBlock.taskId)
      .sort((a, b) => Math.abs(planned[a]!.startsAt.getTime() - oldBlock.startsAt.getTime()) - Math.abs(planned[b]!.startsAt.getTime() - oldBlock.startsAt.getTime()))[0];
    if (candidateIndex === undefined) continue;
    const next = planned[candidateIndex]!;
    oldRemaining.delete(oldIndex);
    newRemaining.delete(candidateIndex);
    moved.push({
      blockId: oldBlock.id,
      taskId: oldBlock.taskId,
      title: next.title,
      fromStart: oldBlock.startsAt,
      fromEnd: oldBlock.endsAt,
      toStart: next.startsAt,
      toEnd: next.endsAt,
      reason,
    });
  }

  return {
    added: [...newRemaining].map((index) => {
      const block = planned[index]!;
      return { taskId: block.taskId, title: block.title, startsAt: block.startsAt, endsAt: block.endsAt, reason };
    }),
    moved,
    removed: [...oldRemaining].map((index) => {
      const block = existing[index]!;
      return {
        blockId: block.id,
        taskId: block.taskId ?? "",
        title: block.title,
        startsAt: block.startsAt,
        endsAt: block.endsAt,
        reason,
      };
    }),
  };
}

function positiveInteger(value: number | undefined, fallback: number, min: number, max: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(value)));
}

function nonNegativeInteger(value: number | undefined, fallback: number, min: number, max: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(value)));
}

function percentage(value: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((value / total) * 100);
}

function dateKey(date: { year: number; month: number; day: number }): string {
  return `${date.year}-${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}`;
}

function buildLocalDays(input: PlannerInput, horizonDays: number): LocalDay[] {
  const today = localDate(input.now, input.timezone);
  const configuredWeekdays = new Set(input.availability.map((window) => window.weekday));
  // An explicit earliest start (the user's requested first day) also defines
  // the first day of the reported window: the lead-in days before it are never
  // part of a request such as "the seven days starting tomorrow".
  const requestedEarliest = input.earliestStartAt && Number.isFinite(input.earliestStartAt.getTime())
    ? input.earliestStartAt.getTime()
    : null;
  return Array.from({ length: horizonDays + 1 }, (_, offset) => {
    const dateParts = addDays(today, offset);
    const nextParts = addDays(dateParts, 1);
    return {
      date: dateKey(dateParts),
      weekday: dateParts.weekday,
      start: zonedTimeToUtc({ ...dateParts, hour: 0, minute: 0 }, input.timezone).getTime(),
      end: zonedTimeToUtc({ ...nextParts, hour: 0, minute: 0 }, input.timezone).getTime(),
      hasAvailability: configuredWeekdays.has(dateParts.weekday),
    };
  }).filter((day) => requestedEarliest === null || day.end > requestedEarliest);
}

function compareTasks(a: PlannerTask, b: PlannerTask, nowMs = 0, useSlack = false): number {
  const dueA = a.dueAt?.getTime() ?? Number.POSITIVE_INFINITY;
  const dueB = b.dueAt?.getTime() ?? Number.POSITIVE_INFINITY;
  if (useSlack) {
    const slackA = dueA === Number.POSITIVE_INFINITY ? Number.POSITIVE_INFINITY : dueA - nowMs - Math.max(1, a.estimatedMinutes ?? 30) * MINUTE;
    const slackB = dueB === Number.POSITIVE_INFINITY ? Number.POSITIVE_INFINITY : dueB - nowMs - Math.max(1, b.estimatedMinutes ?? 30) * MINUTE;
    if (slackA !== slackB) return slackA < slackB ? -1 : 1;
  }
  if (dueA !== dueB) return dueA < dueB ? -1 : 1;
  const rank = PRIORITY_RANK[b.priority] - PRIORITY_RANK[a.priority];
  if (rank !== 0) return rank;
  const focusRank = ({ high: 3, medium: 2, low: 1 } as const)[b.focusRequirement ?? "medium"] - ({ high: 3, medium: 2, low: 1 } as const)[a.focusRequirement ?? "medium"];
  if (focusRank !== 0) return focusRank;
  return a.id.localeCompare(b.id);
}

function buildAvailabilitySlots(input: PlannerInput, days: LocalDay[], earliest: number): Slot[] {
  const slots: Slot[] = [];
  for (const day of days) {
    const windows = input.availability
      .filter((window) => window.weekday === day.weekday)
      .map((window) => {
        const start = parseHm(window.start);
        const end = parseHm(window.end);
        return {
          start: zonedTimeToUtc({
            year: Number(day.date.slice(0, 4)), month: Number(day.date.slice(5, 7)), day: Number(day.date.slice(8, 10)),
            hour: start.hour, minute: start.minute,
          }, input.timezone).getTime(),
          end: zonedTimeToUtc({
            year: Number(day.date.slice(0, 4)), month: Number(day.date.slice(5, 7)), day: Number(day.date.slice(8, 10)),
            hour: end.hour, minute: end.minute,
          }, input.timezone).getTime(),
          date: day.date,
        };
      });
    for (const slot of mergeSlots(windows)) {
      const start = Math.max(slot.start, earliest);
      if (slot.end > start) slots.push({ ...slot, start });
    }
  }
  return slots;
}

function ceilToMinutes(ms: number, minutes: number): number {
  const unit = minutes * MINUTE;
  return Math.ceil(ms / unit) * unit;
}

function mergeSlots(slots: Slot[]): Slot[] {
  const sorted = [...slots].sort((a, b) => a.start - b.start);
  const merged: Slot[] = [];
  for (const slot of sorted) {
    if (slot.end <= slot.start) continue;
    const last = merged[merged.length - 1];
    if (last && last.date === slot.date && slot.start <= last.end) {
      last.end = Math.max(last.end, slot.end);
    } else {
      merged.push({ ...slot });
    }
  }
  return merged;
}

function mergeIntervals(slots: Array<{ start: number; end: number }>): Array<{ start: number; end: number }> {
  const sorted = [...slots].sort((a, b) => a.start - b.start);
  const merged: Array<{ start: number; end: number }> = [];
  for (const slot of sorted) {
    const last = merged[merged.length - 1];
    if (last && slot.start <= last.end) last.end = Math.max(last.end, slot.end);
    else merged.push({ ...slot });
  }
  return merged;
}

function subtract(free: Slot[], busy: Array<{ start: number; end: number }>): Slot[] {
  let result = free.map((slot) => ({ ...slot }));
  for (const interval of busy) {
    const next: Slot[] = [];
    for (const slot of result) {
      if (interval.end <= slot.start || interval.start >= slot.end) {
        next.push(slot);
        continue;
      }
      if (interval.start > slot.start) next.push({ ...slot, end: interval.start });
      if (interval.end < slot.end) next.push({ ...slot, start: interval.end });
    }
    result = next;
  }
  return result.filter((slot) => slot.end > slot.start).sort((a, b) => a.start - b.start);
}

function countBusyMinutesByDay(
  days: LocalDay[],
  busy: Array<{ start: number; end: number }>,
): Map<string, number> {
  const result = new Map<string, number>();
  for (const day of days) {
    const clipped = busy
      .map((interval) => ({ start: Math.max(interval.start, day.start), end: Math.min(interval.end, day.end) }))
      .filter((interval) => interval.end > interval.start);
    const merged = mergeIntervals(clipped);
    const minutes = Math.round(merged.reduce((sum, interval) => sum + interval.end - interval.start, 0) / MINUTE);
    result.set(day.date, minutes);
  }
  return result;
}

function sumSlotsByDay(slots: Slot[]): Map<string, number> {
  const result = new Map<string, number>();
  for (const slot of slots) {
    result.set(slot.date, (result.get(slot.date) ?? 0) + Math.round((slot.end - slot.start) / MINUTE));
  }
  return result;
}

function tryPlace(input: {
  slots: Slot[];
  needed: number;
  notBefore: number;
  deadline: number;
  maxBlock: number;
  minChunk: number;
  buffer: number;
  preferredBlocks?: PlannerExistingBlock[];
  preferExisting?: boolean;
  maxDailyMinutes: number;
  committedByDay: Map<string, number>;
  scheduledByDay: Map<string, number>;
  splitAllowed: boolean;
  focusRequirement: DemandLevel;
  energyRequirement: DemandLevel;
  focusWindows: FocusWindow[];
  timezone: string;
}): { placement: Placement | null; failure: PlacementFailure } {
  if (!input.splitAllowed && input.needed > input.maxBlock) {
    return { placement: null, failure: "needs-splitting" };
  }
  let remaining = input.slots.map((slot) => ({ ...slot }));
  const chunks: Slot[] = [];
  const addedByDay = new Map<string, number>();
  let left = input.needed;
  let taskEarliestStart = input.notBefore;
  let sawCapacityLimit = false;

  // Reconsider the earliest free slot after each chunk. Subtracting the chunk
  // and its buffer from all free slots preserves earlier short slots for smaller
  // tasks, while still preventing any block from being scheduled too close to it.
  while (left > 0) {
    let placedChunk = false;
    const requiredChunk = input.splitAllowed ? Math.min(left, input.minChunk) : left;
    const candidates = remaining
      .filter((slot) => slot.end > taskEarliestStart)
      .flatMap((slot) => {
        const usableEnd = Math.min(slot.end, input.deadline);
        const firstStart = ceilToMinutes(Math.max(slot.start, taskEarliestStart), 5);
        const lastStart = usableEnd - requiredChunk;
        if (lastStart < firstStart) return [];
        const starts = [firstStart];
        for (const preferred of input.preferredBlocks ?? []) {
          const preferredStart = preferred.startsAt.getTime();
          if (preferredStart >= firstStart && preferredStart <= lastStart) starts.push(preferredStart);
        }
        // Search half-hour boundaries inside long free windows. This lets
        // high-focus work move into a proven peak window instead of always
        // being placed at the beginning of an availability window.
        const firstHalfHour = ceilToMinutes(firstStart, 30);
        if (firstHalfHour > firstStart && firstHalfHour <= lastStart) starts.push(firstHalfHour);
        for (let candidateStart = firstHalfHour + 30 * MINUTE; candidateStart <= lastStart; candidateStart += 30 * MINUTE) {
          starts.push(candidateStart);
        }
        return [...new Set(starts)].map((start) => {
          const focusScore = focusWindowScoreAt(new Date(start), input.timezone, input.focusWindows, input.focusRequirement);
          const energyScore = focusWindowScoreAt(new Date(start), input.timezone, input.focusWindows, input.energyRequirement);
          const preference = focusScore === null && energyScore === null
            ? null
            : ((focusScore ?? energyScore ?? 50) + (energyScore ?? focusScore ?? 50)) / 2;
          const movePenalty = input.preferredBlocks?.length
            ? Math.min(...input.preferredBlocks.map((block) => Math.abs(start - block.startsAt.getTime())))
            : Number.POSITIVE_INFINITY;
          return { slot, start, preference, movePenalty };
        });
      })
      .sort((a, b) => {
        if (input.preferExisting && a.movePenalty !== b.movePenalty) return a.movePenalty - b.movePenalty;
        // Unobserved windows are neutral (50), not automatically worse than
        // windows that happen to have some recorded feedback.
        const scoreA = a.preference ?? 50;
        const scoreB = b.preference ?? 50;
        if (Math.abs(scoreA - scoreB) > 0.01) return scoreB - scoreA;
        return a.start - b.start;
      });
    for (const candidate of candidates) {
      const slot = candidate.slot;
      const usableEnd = Math.min(slot.end, input.deadline);
      // Chunks of the same task stay in chronological order even if an earlier
      // short slot is skipped for the first chunk.
      const blockStart = candidate.start;
      // Task durations and daily capacity are measured in whole minutes. Round
      // available room down so a block never spills past an irregular event end.
      const available = Math.floor((usableEnd - blockStart) / MINUTE) * MINUTE;
      if (available <= 0) continue;

      if (available < requiredChunk) continue;
      if (!input.splitAllowed && (available < left || left > input.maxBlock)) continue;

      const alreadyCommitted = input.committedByDay.get(slot.date) ?? 0;
      const alreadyPlanned = (input.scheduledByDay.get(slot.date) ?? 0) + (addedByDay.get(slot.date) ?? 0);
      const remainingDailyBudget = Math.max(0, input.maxDailyMinutes - alreadyCommitted - alreadyPlanned) * MINUTE;
      if (remainingDailyBudget < requiredChunk) {
        sawCapacityLimit = true;
        continue;
      }

      const take = input.splitAllowed
        ? Math.min(available, left, input.maxBlock, remainingDailyBudget)
        : left;
      if (take < requiredChunk) {
        sawCapacityLimit = true;
        continue;
      }

      const chunk = { start: blockStart, end: blockStart + take, date: slot.date };
      chunks.push(chunk);
      addedByDay.set(slot.date, (addedByDay.get(slot.date) ?? 0) + Math.round(take / MINUTE));
      left -= take;
      taskEarliestStart = chunk.end + input.buffer;
      remaining = subtract(remaining, [{
        start: chunk.start - input.buffer,
        end: chunk.end + input.buffer,
      }]);
      placedChunk = true;
      break;
    }

    if (!placedChunk) {
      return {
        placement: null,
        failure: sawCapacityLimit ? "daily-capacity" : !input.splitAllowed ? "needs-splitting" : "no-time",
      };
    }
  }

  return { placement: { chunks, remaining, addedByDay }, failure: "no-time" };
}
