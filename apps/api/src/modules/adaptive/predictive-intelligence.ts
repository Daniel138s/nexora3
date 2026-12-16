export type PredictiveTaskObservation = {
  id: string;
  title: string;
  priority: "low" | "medium" | "high" | "urgent";
  status: "todo" | "in_progress";
  dueAt: Date | null;
  estimatedMinutes: number | null;
};

export type PredictiveBlockObservation = {
  id: string;
  taskId: string | null;
  title: string;
  startsAt: Date;
  endsAt: Date;
  status: "planned" | "completed" | "missed" | "cancelled";
};

export type PredictiveSignal = {
  code: "overdue_task" | "deadline_at_risk" | "unscheduled_deadline" | "daily_overload" | "stale_planned_block";
  severity: "low" | "medium" | "high";
  score: number;
  title: string;
  explanation: string;
  relatedTaskIds: string[];
  relatedBlockIds: string[];
  suggestedAction: string;
};

export type PredictiveIntelligenceResult = {
  version: 1;
  generatedAt: string;
  horizonDays: number;
  confidence: "low" | "learning" | "high";
  summary: { tasksAnalyzed: number; plannedBlocksAnalyzed: number; highRiskSignals: number; mediumRiskSignals: number; lowRiskSignals: number };
  signals: PredictiveSignal[];
  safeguards: { heuristicScoresAreNotProbabilities: true; noAutomaticChanges: true; cancelledBlocksExcluded: true };
  limitations: string[];
};

const DAY_MS = 86_400_000;
const validDate = (value: Date) => value instanceof Date && Number.isFinite(value.getTime());
const severityFor = (score: number): PredictiveSignal["severity"] => score >= 75 ? "high" : score >= 50 ? "medium" : "low";

function localDayKey(date: Date, timezone: string): string {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
    const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
    return `${get("year")}-${get("month")}-${get("day")}`;
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

/** Explainable, conservative risk heuristics. Scores rank attention; they are not probabilities. */
export function buildPredictiveIntelligence(input: {
  now?: Date;
  timezone?: string;
  horizonDays?: number;
  tasks: PredictiveTaskObservation[];
  blocks: PredictiveBlockObservation[];
}): PredictiveIntelligenceResult {
  const now = input.now ?? new Date();
  const horizonDays = Math.min(30, Math.max(1, Math.floor(input.horizonDays ?? 14)));
  const horizonEnd = now.getTime() + horizonDays * DAY_MS;
  const timezone = input.timezone ?? "UTC";
  const tasks = input.tasks.filter((task) => task.id && task.title && ["todo", "in_progress"].includes(task.status) && (task.dueAt === null || validDate(task.dueAt)) && (task.estimatedMinutes === null || (Number.isFinite(task.estimatedMinutes) && task.estimatedMinutes > 0)));
  const blocks = input.blocks.filter((block) => block.id && validDate(block.startsAt) && validDate(block.endsAt) && block.endsAt > block.startsAt && block.status === "planned" && block.startsAt.getTime() <= horizonEnd);
  const signals: PredictiveSignal[] = [];
  const add = (signal: Omit<PredictiveSignal, "severity">) => signals.push({ ...signal, severity: severityFor(signal.score) });
  const plannedTaskIds = new Set(blocks.flatMap((block) => block.taskId ? [block.taskId] : []));

  for (const task of tasks) {
    if (!task.dueAt) continue;
    const delta = task.dueAt.getTime() - now.getTime();
    const priorityBoost = task.priority === "urgent" ? 15 : task.priority === "high" ? 10 : task.priority === "medium" ? 5 : 0;
    if (delta < 0) {
      add({ code: "overdue_task", score: Math.min(100, 85 + priorityBoost), title: `Overdue task: ${task.title}`, explanation: `The task deadline passed ${Math.max(1, Math.ceil(Math.abs(delta) / 3_600_000))} hour(s) ago and the task is not marked done.`, relatedTaskIds: [task.id], relatedBlockIds: [], suggestedAction: "Review the deadline and either reschedule the task or update its status." });
    } else if (!plannedTaskIds.has(task.id) && delta <= 24 * 3_600_000) {
      add({ code: "deadline_at_risk", score: Math.min(95, 75 + priorityBoost), title: `Deadline approaching: ${task.title}`, explanation: "The deadline is within 24 hours and no planned schedule block is linked to this task.", relatedTaskIds: [task.id], relatedBlockIds: [], suggestedAction: "Reserve a realistic time slot or revise the deadline." });
    } else if (!plannedTaskIds.has(task.id) && delta <= 72 * 3_600_000) {
      add({ code: "unscheduled_deadline", score: Math.min(80, 55 + priorityBoost), title: `Unscheduled task due soon: ${task.title}`, explanation: "The deadline is within 72 hours and no planned schedule block is linked to this task.", relatedTaskIds: [task.id], relatedBlockIds: [], suggestedAction: "Consider scheduling this task before lower-priority work." });
    }
  }

  const byDay = new Map<string, { minutes: number; blockIds: string[]; taskIds: string[] }>();
  for (const block of blocks) {
    if (block.endsAt <= now) {
      add({ code: "stale_planned_block", score: 70, title: `Past block still marked planned: ${block.title}`, explanation: "This schedule block has ended but still has planned status, so its outcome is unknown.", relatedTaskIds: block.taskId ? [block.taskId] : [], relatedBlockIds: [block.id], suggestedAction: "Confirm whether the block was completed, missed, or cancelled." });
      continue;
    }
    const key = localDayKey(block.startsAt, timezone);
    const current = byDay.get(key) ?? { minutes: 0, blockIds: [], taskIds: [] };
    current.minutes += (block.endsAt.getTime() - block.startsAt.getTime()) / 60_000;
    current.blockIds.push(block.id);
    if (block.taskId) current.taskIds.push(block.taskId);
    byDay.set(key, current);
  }
  for (const [day, value] of byDay) {
    if (value.minutes > 8 * 60) {
      add({ code: "daily_overload", score: Math.min(95, 75 + Math.round((value.minutes - 8 * 60) / 30) * 3), title: `Heavy planned workload on ${day}`, explanation: `The planned blocks total ${Math.round(value.minutes)} minutes on this local day, exceeding the conservative eight-hour workload threshold.`, relatedTaskIds: [...new Set(value.taskIds)], relatedBlockIds: value.blockIds, suggestedAction: "Review priorities and consider moving or shortening some blocks." });
    } else if (value.minutes > 6 * 60) {
      add({ code: "daily_overload", score: 55, title: `Dense planned workload on ${day}`, explanation: `The planned blocks total ${Math.round(value.minutes)} minutes on this local day; breaks and transition time may be limited.`, relatedTaskIds: [...new Set(value.taskIds)], relatedBlockIds: value.blockIds, suggestedAction: "Check that breaks and transition buffers are included." });
    }
  }

  signals.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));
  const highRiskSignals = signals.filter((signal) => signal.severity === "high").length;
  const mediumRiskSignals = signals.filter((signal) => signal.severity === "medium").length;
  const lowRiskSignals = signals.filter((signal) => signal.severity === "low").length;
  const evidence = tasks.length + blocks.length;
  return {
    version: 1,
    generatedAt: now.toISOString(),
    horizonDays,
    confidence: evidence >= 30 ? "high" : evidence >= 10 ? "learning" : "low",
    summary: { tasksAnalyzed: tasks.length, plannedBlocksAnalyzed: blocks.length, highRiskSignals, mediumRiskSignals, lowRiskSignals },
    signals,
    safeguards: { heuristicScoresAreNotProbabilities: true, noAutomaticChanges: true, cancelledBlocksExcluded: true },
    limitations: [
      "Risk scores are deterministic heuristic rankings, not calibrated probabilities or guarantees.",
      "A task linked to any planned block is treated as scheduled; this version does not verify whether the block duration is sufficient.",
      "Daily workload uses the local start date of each block and does not yet split blocks crossing midnight.",
      "A past block still marked planned has an unknown outcome; NEXORA does not assume it was missed.",
      "Signals are advisory only and never change tasks, deadlines, or calendar blocks automatically.",
    ],
  };
}
