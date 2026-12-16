export type GoalHealth = "completed" | "on_track" | "at_risk" | "overdue" | "no_deadline";

export type ProgressInput = {
  status: "active" | "paused" | "completed" | "abandoned";
  createdAt: Date;
  startDate?: Date | null;
  deadline: Date | null;
  tasksTotal: number;
  tasksDone: number;
  overdueTasks: number;
  milestonesTotal: number;
  milestonesDone: number;
  keyResultsTotal?: number;
  keyResultsAchieved?: number;
  keyResultsProgress?: number | null;
  now: Date;
};

export type GoalProgress = {
  percent: number;
  tasksTotal: number;
  tasksDone: number;
  overdueTasks: number;
  milestonesTotal: number;
  milestonesDone: number;
  keyResultsTotal: number;
  keyResultsAchieved: number;
  health: GoalHealth;
};

const AT_RISK_GAP = 25;

export function calculateKeyResultProgress(input: {
  startValue: number;
  currentValue: number;
  targetValue: number;
  direction: "increase" | "decrease" | "maintain";
}): number {
  const { startValue, currentValue, targetValue, direction } = input;
  let raw: number;
  if (direction === "increase") {
    const span = targetValue - startValue;
    raw = span === 0 ? (currentValue >= targetValue ? 100 : 0) : ((currentValue - startValue) / span) * 100;
  } else if (direction === "decrease") {
    const span = startValue - targetValue;
    raw = span === 0 ? (currentValue <= targetValue ? 100 : 0) : ((startValue - currentValue) / span) * 100;
  } else {
    const tolerance = Math.max(Math.abs(targetValue) * 0.05, 0.000001);
    raw = 100 - (Math.abs(currentValue - targetValue) / tolerance) * 100;
  }
  if (!Number.isFinite(raw)) return 0;
  return Math.round(Math.min(100, Math.max(0, raw)));
}

export function aggregateKeyResultProgress(
  results: Array<{ progressPercent: number; weight: number }>,
): { percent: number; achieved: number } | null {
  if (results.length === 0) return null;
  const totalWeight = results.reduce((sum, item) => sum + Math.max(0, item.weight), 0);
  if (totalWeight <= 0) return null;
  const weighted = results.reduce((sum, item) => sum + item.progressPercent * Math.max(0, item.weight), 0) / totalWeight;
  return {
    percent: Math.round(Math.min(100, Math.max(0, weighted))),
    achieved: results.filter((item) => item.progressPercent >= 100).length,
  };
}

export function computeProgress(input: ProgressInput): GoalProgress {
  const keyResultsTotal = input.keyResultsTotal ?? 0;
  const keyResultsAchieved = input.keyResultsAchieved ?? 0;
  const percent = keyResultsTotal > 0 && input.keyResultsProgress !== null && input.keyResultsProgress !== undefined
    ? Math.round(input.keyResultsProgress)
    : input.tasksTotal > 0
      ? Math.round((input.tasksDone / input.tasksTotal) * 100)
      : input.milestonesTotal > 0
        ? Math.round((input.milestonesDone / input.milestonesTotal) * 100)
        : 0;

  return {
    percent,
    tasksTotal: input.tasksTotal,
    tasksDone: input.tasksDone,
    overdueTasks: input.overdueTasks,
    milestonesTotal: input.milestonesTotal,
    milestonesDone: input.milestonesDone,
    keyResultsTotal,
    keyResultsAchieved,
    health: computeHealth(input, percent),
  };
}

function computeHealth(input: ProgressInput, percent: number): GoalHealth {
  if (input.status === "completed") return "completed";
  if (!input.deadline) return input.overdueTasks > 0 ? "at_risk" : "no_deadline";
  if (input.deadline.getTime() < input.now.getTime()) return "overdue";
  if (input.overdueTasks > 0) return "at_risk";
  const start = input.startDate ?? input.createdAt;
  const span = input.deadline.getTime() - start.getTime();
  if (span > 0) {
    const elapsed = Math.min(1, Math.max(0, (input.now.getTime() - start.getTime()) / span));
    if (elapsed * 100 - percent > AT_RISK_GAP) return "at_risk";
  }
  return "on_track";
}
