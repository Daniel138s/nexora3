import type { PlannerResult } from "./planner.js";

export type RescheduleReason = "too_busy" | "unexpected_work" | "low_energy" | "dependency" | "unclear" | "other";
export type RescheduleAction = "reschedule" | "resolve_dependency" | "shorten_or_split" | "defer_for_capacity";
export type RescheduleDeadlineState = "overdue" | "due_soon" | "upcoming" | "none";

export type RescheduleTaskInput = {
  id: string;
  title: string;
  dueAt: Date | null;
  estimatedMinutes: number | null;
  splitAllowed: boolean;
  dependencies: Array<{ id: string; title: string; status: string }>;
  missedBlockCount: number;
};

export type RescheduleTaskAction = {
  taskId: string;
  title: string;
  action: RescheduleAction;
  explanation: string;
  missedBlockCount: number;
  deadlineState: RescheduleDeadlineState;
  proposedBlockCount: number;
  proposedMinutes: number;
  unscheduledReason: string | null;
  alternatives: string[];
  confidence: "low" | "medium" | "high";
};

export type AdaptiveReschedulingSummary = {
  generatedAt: string;
  horizonDays: number;
  reason: RescheduleReason | null;
  notes: string | null;
  tasksReviewed: number;
  tasksWithMissedBlocks: number;
  missedBlocks: number;
  overdueTasks: number;
  tasksRecoverableInHorizon: number;
  tasksBlockedOrDeferred: number;
  noAutomaticBlockCreation: true;
  elapsedBlocksMarkedMissed: number;
  noTaskDeletion: true;
  noAutomaticDelegation: true;
  taskActions: RescheduleTaskAction[];
};

function deadlineState(dueAt: Date | null, now: Date): RescheduleDeadlineState {
  if (!dueAt) return "none";
  if (dueAt.getTime() < now.getTime()) return "overdue";
  if (dueAt.getTime() <= now.getTime() + 48 * 60 * 60 * 1000) return "due_soon";
  return "upcoming";
}

function missedReason(reason: RescheduleReason | null): string {
  switch (reason) {
    case "too_busy": return "You reported that the day was too busy. The new plan protects more realistic capacity rather than assuming the missed work can simply be added on top.";
    case "unexpected_work": return "You reported unexpected work. Existing commitments are retained and only the unfinished work is placed into remaining free time.";
    case "low_energy": return "You reported low energy. The plan uses the existing focus and energy preferences; it does not infer a health or motivation condition.";
    case "dependency": return "You reported a dependency issue. Unfinished prerequisites are checked before dependent work is placed.";
    case "unclear": return "The reason for the missed work is unclear. The plan uses schedule, capacity and dependency evidence only.";
    case "other": return "The plan takes your additional context into account as explanatory context only; scheduling constraints remain deterministic.";
    default: return "The plan uses missed schedule blocks, deadlines, dependencies and available capacity to find a realistic recovery path.";
  }
}

/**
 * Builds explainable recovery actions from a deterministic planner result.
 * It never changes task ownership, task status, estimates or deadlines.
 */
export function buildAdaptiveReschedulingSummary(input: {
  tasks: RescheduleTaskInput[];
  proposal: PlannerResult;
  now: Date;
  horizonDays: number;
  reason?: RescheduleReason;
  notes?: string;
  elapsedBlocksMarkedMissed?: number;
}): AdaptiveReschedulingSummary {
  const blocksByTask = new Map<string, PlannerResult["blocks"]>();
  for (const block of input.proposal.blocks) {
    const blocks = blocksByTask.get(block.taskId) ?? [];
    blocks.push(block);
    blocksByTask.set(block.taskId, blocks);
  }
  const unscheduledByTask = new Map(input.proposal.unscheduled.map((item) => [item.taskId, item]));

  const taskActions = input.tasks.map((task): RescheduleTaskAction => {
    const blocks = blocksByTask.get(task.id) ?? [];
    const unscheduled = unscheduledByTask.get(task.id);
    const missed = task.missedBlockCount > 0;
    const dueState = deadlineState(task.dueAt, input.now);
    const proposedMinutes = blocks.reduce((sum, block) => sum + Math.max(0, Math.round((block.endsAt.getTime() - block.startsAt.getTime()) / 60_000)), 0);
    const unresolvedDependencies = task.dependencies.filter((dependency) => dependency.status !== "done");

    let action: RescheduleAction;
    let explanation: string;
    let alternatives: string[];
    if (blocks.length > 0) {
      action = "reschedule";
      explanation = missed
        ? `A new time was found for this task after ${task.missedBlockCount} missed schedule block(s). Existing deadlines and capacity limits were checked.`
        : "A new time was found within the current planning horizon and available capacity.";
      alternatives = ["Review the proposed time blocks before applying.", "If the new time is unsuitable, reject the proposal and adjust availability or priorities."];
    } else if (unresolvedDependencies.length > 0 || (unscheduled?.reason.toLowerCase().includes("prerequisite") ?? false)) {
      action = "resolve_dependency";
      explanation = unscheduled?.reason ?? "An unfinished prerequisite prevents safe scheduling.";
      alternatives = ["Complete or reschedule the prerequisite first.", "Review whether the dependency is still required; NEXORA will not remove it automatically."];
    } else if (unscheduled?.reason.toLowerCase().includes("uninterrupted block") || unscheduled?.reason.toLowerCase().includes("splitting")) {
      action = "shorten_or_split";
      explanation = unscheduled.reason;
      alternatives = task.splitAllowed
        ? ["Review the task estimate or available focus windows.", "Try a shorter focus-block setting in a new proposal."]
        : ["Consider allowing this task to be split, or revise its estimate manually.", "Keep the task unscheduled until the scope can fit a realistic focus block."];
    } else {
      action = "defer_for_capacity";
      explanation = unscheduled?.reason ?? "No safe slot was found within the requested planning horizon.";
      alternatives = ["Extend the planning horizon and generate a new proposal.", "Review priorities or available working hours; NEXORA will not drop the task from your plan."];
    }

    if (dueState === "overdue") {
      explanation += " Its original deadline has already passed; a new slot is a recovery plan, not a claim that the original deadline will be met.";
    } else if (dueState === "due_soon" && blocks.length === 0) {
      explanation += " Its deadline is within 48 hours, so the risk should be reviewed promptly.";
    }

    const confidence: RescheduleTaskAction["confidence"] = blocks.length > 0 && task.estimatedMinutes !== null
      ? "high"
      : missed || unresolvedDependencies.length > 0
        ? "medium"
        : "low";

    return {
      taskId: task.id,
      title: task.title,
      action,
      explanation,
      missedBlockCount: task.missedBlockCount,
      deadlineState: dueState,
      proposedBlockCount: blocks.length,
      proposedMinutes,
      unscheduledReason: unscheduled?.reason ?? null,
      alternatives,
      confidence,
    };
  });

  const tasksWithMissedBlocks = input.tasks.filter((task) => task.missedBlockCount > 0);
  return {
    generatedAt: input.now.toISOString(),
    horizonDays: input.horizonDays,
    reason: input.reason ?? null,
    notes: input.notes?.trim() ? input.notes.trim() : null,
    tasksReviewed: input.tasks.length,
    tasksWithMissedBlocks: tasksWithMissedBlocks.length,
    missedBlocks: tasksWithMissedBlocks.reduce((sum, task) => sum + task.missedBlockCount, 0),
    overdueTasks: input.tasks.filter((task) => deadlineState(task.dueAt, input.now) === "overdue").length,
    tasksRecoverableInHorizon: taskActions.filter((item) => item.action === "reschedule").length,
    tasksBlockedOrDeferred: taskActions.filter((item) => item.action !== "reschedule").length,
    noAutomaticBlockCreation: true,
    elapsedBlocksMarkedMissed: input.elapsedBlocksMarkedMissed ?? 0,
    noTaskDeletion: true,
    noAutomaticDelegation: true,
    taskActions,
  };
}

export function recoveryContextExplanation(reason?: RescheduleReason): string {
  return missedReason(reason ?? null);
}
