/**
 * Deterministic, provider-independent decision signals for NEXORA.
 * This module is intentionally read-only: it ranks a bounded workspace sample
 * and explains the rules used, but never schedules or mutates user data.
 */
import type { PlannerResult } from "../schedule/planner.js";
import type { WorkspaceSummary } from "./workspace-context.js";

export type DecisionReason =
  | "overdue"
  | "due_today"
  | "due_soon"
  | "high_priority"
  | "urgent_priority"
  | "short_task"
  | "no_due_date";

export type RankedTask = {
  id: string;
  title: string;
  score: number;
  reasons: DecisionReason[];
  dueInDays: number | null;
  estimatedMinutes: number | null;
};

export type DecisionBriefing = {
  version: 1;
  generatedAt: string;
  workload: {
    openTasks: number;
    overdueTasks: number;
    sampledTasks: number;
    sampleIsPartial: boolean;
    activeGoals: number;
  };
  attention: Array<{ code: "overdue_work" | "high_backlog" | "near_deadline"; severity: "info" | "warning"; message: string }>;
  nextBestTasks: RankedTask[];
  limitations: string[];
  policy: { writesPerformed: false; ranking: "due-date-priority-v1" };
};

function utcDay(value: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const timestamp = Date.parse(`${value}T00:00:00.000Z`);
  return Number.isFinite(timestamp) ? timestamp : null;
}

function rankTask(
  task: WorkspaceSummary["topOpenTasks"][number],
  today: string,
): RankedTask {
  const todayMs = utcDay(today);
  const dueMs = task.due ? utcDay(task.due) : null;
  const dueInDays = todayMs !== null && dueMs !== null
    ? Math.round((dueMs - todayMs) / 86_400_000)
    : null;
  const reasons: DecisionReason[] = [];
  let score = 0;

  if (dueInDays !== null) {
    if (dueInDays < 0) { score += 60; reasons.push("overdue"); }
    else if (dueInDays === 0) { score += 50; reasons.push("due_today"); }
    else if (dueInDays <= 2) { score += 35; reasons.push("due_soon"); }
    else if (dueInDays <= 7) { score += 20; reasons.push("due_soon"); }
  } else {
    reasons.push("no_due_date");
  }

  const priority = task.priority.toLowerCase();
  if (priority === "urgent") { score += 40; reasons.push("urgent_priority"); }
  else if (priority === "high") { score += 30; reasons.push("high_priority"); }
  else if (priority === "medium") score += 20;
  else if (priority === "low") score += 10;

  if (task.minutes !== null && task.minutes > 0 && task.minutes <= 30) {
    score += 5;
    reasons.push("short_task");
  }

  return {
    id: task.id,
    title: task.title,
    score,
    reasons,
    dueInDays,
    estimatedMinutes: task.minutes,
  };
}

/**
 * Build an explainable decision briefing from the compact workspace snapshot.
 * Scores are relative ranking hints, not probabilities or guaranteed outcomes.
 */
export function buildDecisionBriefing(
  workspace: WorkspaceSummary,
  now = new Date(),
): DecisionBriefing {
  const attention: DecisionBriefing["attention"] = [];
  const counts = workspace.counts;

  if (counts.overdueTasks > 0) {
    attention.push({
      code: "overdue_work",
      severity: "warning",
      message: `${counts.overdueTasks} open task(s) are past their due date.`,
    });
  }
  if (counts.openTasks >= 15) {
    attention.push({
      code: "high_backlog",
      severity: "warning",
      message: `The open-task backlog is ${counts.openTasks}; avoid assuming everything fits into one day.`,
    });
  }

  const ranked = workspace.topOpenTasks
    .map((task) => rankTask(task, workspace.today))
    .sort((a, b) => b.score - a.score || (a.dueInDays ?? Number.MAX_SAFE_INTEGER) - (b.dueInDays ?? Number.MAX_SAFE_INTEGER) || a.title.localeCompare(b.title));

  if (ranked.some((task) => task.dueInDays !== null && task.dueInDays >= 0 && task.dueInDays <= 2)) {
    attention.push({
      code: "near_deadline",
      severity: "info",
      message: "At least one sampled task has a deadline within the next two days.",
    });
  }

  const limitations: string[] = [
    "Task ranking uses only the small task sample included in the workspace summary.",
    "Scores are rule-based priorities, not learned probabilities.",
    "No calendar capacity or task dependency conclusion is inferred from this summary.",
  ];
  if (counts.openTasks > workspace.topOpenTasks.length) {
    limitations.push(`Only ${workspace.topOpenTasks.length} of ${counts.openTasks} open tasks were available for ranking.`);
  }
  if (workspace.topOpenTasks.some((task) => task.due === null)) {
    limitations.push("Tasks without due dates receive no deadline urgency score.");
  }

  return {
    version: 1,
    generatedAt: now.toISOString(),
    workload: {
      openTasks: counts.openTasks,
      overdueTasks: counts.overdueTasks,
      sampledTasks: workspace.topOpenTasks.length,
      sampleIsPartial: counts.openTasks > workspace.topOpenTasks.length,
      activeGoals: counts.activeGoals,
    },
    attention,
    nextBestTasks: ranked.slice(0, 3),
    limitations,
    policy: { writesPerformed: false, ranking: "due-date-priority-v1" },
  };
}

export type NextActionBriefing = {
  version: 1;
  generatedAt: string;
  horizonDays: number;
  summary: PlannerResult["summary"];
  nextActions: Array<{
    taskId: string;
    title: string;
    startsAt: string;
    endsAt: string;
    minutes: number;
    estimateEvidence: PlannerResult["taskDecisions"][number]["estimateEvidence"] | null;
    estimateAdjusted: boolean;
    estimateReason: string | null;
    blockedBy: string[];
  }>;
  unscheduled: PlannerResult["unscheduled"];
  dailyCapacity: PlannerResult["days"];
  limitations: string[];
  policy: { writesPerformed: false; proposalPersisted: false; ranking: "planner-first-feasible-block-v1" };
};

/**
 * Shape the deterministic planner result into a concise, explainable read-only
 * recommendation. Repeated chunks for one task are collapsed to its next block.
 */
export function buildNextActionBriefing(input: {
  plan: PlannerResult;
  generatedAt?: Date;
  horizonDays: number;
  maxActions?: number;
}): NextActionBriefing {
  const generatedAt = input.generatedAt ?? new Date();
  const maxActions = Number.isInteger(input.maxActions) ? Math.max(1, Math.min(10, input.maxActions!)) : 3;
  const decisions = new Map(input.plan.taskDecisions.map((decision) => [decision.taskId, decision]));
  const actionByTask = new Map<string, NextActionBriefing["nextActions"][number]>();

  for (const block of [...input.plan.blocks].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime() || a.taskId.localeCompare(b.taskId))) {
    if (actionByTask.has(block.taskId)) continue;
    const decision = decisions.get(block.taskId);
    actionByTask.set(block.taskId, {
      taskId: block.taskId,
      title: block.title,
      startsAt: block.startsAt.toISOString(),
      endsAt: block.endsAt.toISOString(),
      minutes: Math.max(0, Math.round((block.endsAt.getTime() - block.startsAt.getTime()) / 60_000)),
      estimateEvidence: decision?.estimateEvidence ?? null,
      estimateAdjusted: decision?.estimateAdjusted ?? false,
      estimateReason: decision?.estimateReason ?? null,
      blockedBy: decision?.blockedBy ?? [],
    });
    if (actionByTask.size >= maxActions) break;
  }

  const limitations = [
    "The planner ranks and places currently schedulable work using deadlines, priority, dependencies, availability, calendar commitments and the configured daily capacity.",
    "This is a read-only suggestion, not an applied schedule or a promise that work will be completed.",
    "Tasks without a reliable duration estimate may use a conservative system default; review estimate evidence before relying on exact timing.",
  ];
  if (input.plan.summary.unscheduledTasks > 0) {
    limitations.push("Some tasks did not fit safely in the planning horizon; their reasons are listed instead of assuming the workload will fit.");
  }

  return {
    version: 1,
    generatedAt: generatedAt.toISOString(),
    horizonDays: input.horizonDays,
    summary: input.plan.summary,
    nextActions: [...actionByTask.values()],
    unscheduled: input.plan.unscheduled.slice(0, 8),
    dailyCapacity: input.plan.days.slice(0, Math.min(input.horizonDays, 7)),
    limitations,
    policy: { writesPerformed: false, proposalPersisted: false, ranking: "planner-first-feasible-block-v1" },
  };
}
