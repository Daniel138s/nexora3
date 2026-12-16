import type { GoalPlan, Replan } from "./ai.schema.js";

export type PlanCheck = { errors: string[]; warnings: string[] };

function daysBetween(from: string, to: string): number {
  return (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
}

/** Share of nominal free time we assume is really usable (life happens). */
const USABLE_CAPACITY = 0.8;

/**
 * Checks a model-generated (or user-edited) plan against hard rules and
 * realism heuristics. `errors` block the plan; `warnings` are shown to the
 * user, who decides whether to accept it.
 */
export function validateGoalPlan(
  plan: GoalPlan,
  context: { today: string; weeklyCapacityMinutes: number },
): PlanCheck {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (plan.deadline < context.today) {
    errors.push("The deadline is in the past.");
  }
  if (plan.keyResults.length === 0) {
    warnings.push("This plan has no measurable Key Results. Goal progress will fall back to task and milestone completion until Key Results are added.");
  }

  let previousDue = context.today;
  plan.milestones.forEach((milestone, index) => {
    const label = `Milestone ${index + 1} ("${milestone.title}")`;

    if (milestone.dueDate < context.today) errors.push(`${label} is due in the past.`);
    if (milestone.dueDate > plan.deadline) errors.push(`${label} is due after the goal deadline.`);
    if (milestone.dueDate < previousDue) errors.push(`${label} is due before the previous milestone.`);
    previousDue = milestone.dueDate;

    for (const task of milestone.tasks) {
      if (!task.dueDate) continue;
      if (task.dueDate < context.today) errors.push(`Task "${task.title}" is due in the past.`);
      if (task.dueDate > milestone.dueDate) {
        errors.push(`Task "${task.title}" is due after its milestone.`);
      }
    }
  });

  const totalMinutes = plan.milestones.reduce(
    (sum, m) => sum + m.tasks.reduce((s, t) => s + t.estimatedMinutes, 0),
    0,
  );
  const daysLeft = Math.max(1, daysBetween(context.today, plan.deadline));
  const availableMinutes = (context.weeklyCapacityMinutes * daysLeft * USABLE_CAPACITY) / 7;

  if (context.weeklyCapacityMinutes <= 0) {
    warnings.push("You have no available time configured, so feasibility could not be checked.");
  } else if (totalMinutes > availableMinutes) {
    warnings.push(
      `This plan needs about ${Math.round(totalMinutes / 60)} hours, but you have roughly ` +
        `${Math.round(availableMinutes / 60)} usable hours before the deadline. ` +
        `Consider extending the deadline or reducing the scope.`,
    );
  }

  return { errors, warnings };
}

export function validateReplan(
  replan: Replan,
  context: { today: string; deadline: string; openTaskIds: Set<string> },
): PlanCheck {
  const errors: string[] = [];
  const seen = new Set<string>();

  for (const adjustment of replan.adjustments) {
    if (!context.openTaskIds.has(adjustment.taskId)) {
      errors.push(`Task ${adjustment.taskId} is not an open task of this goal.`);
    }
    if (seen.has(adjustment.taskId)) errors.push(`Task ${adjustment.taskId} is adjusted twice.`);
    seen.add(adjustment.taskId);

    if (adjustment.newDueDate < context.today) errors.push("A new due date is in the past.");
    if (adjustment.newDueDate > context.deadline) errors.push("A new due date is after the goal deadline.");
  }

  return { errors, warnings: [] };
}
