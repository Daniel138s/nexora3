import { planSchedule, type PlannerInput, type PlannerResult } from "./planner.js";
import type { BehavioralLearningProfile } from "../adaptive/behavior-learning.js";

export type AdaptiveScheduleScenarioId = "balanced" | "lighter_load" | "longer_focus";

type ScenarioDefinition = {
  id: AdaptiveScheduleScenarioId;
  title: string;
  description: string;
  tradeoffs: string[];
  configure: (input: PlannerInput) => PlannerInput;
};

export type AdaptiveScheduleScenario = {
  id: AdaptiveScheduleScenarioId;
  title: string;
  description: string;
  tradeoffs: string[];
  score: number;
  metrics: {
    tasksScheduled: number;
    tasksConsidered: number;
    blocksCreated: number;
    unscheduledTasks: number;
    scheduledMinutes: number;
    remainingCapacityMinutes: number;
    utilizationPercent: number;
  };
  proposal: PlannerResult;
};

export type AdaptiveSchedulingResult = {
  version: 1;
  generatedAt: string;
  horizonDays: number;
  recommendedScenarioId: AdaptiveScheduleScenarioId;
  recommendationReason: string;
  scenarios: AdaptiveScheduleScenario[];
  safeguards: {
    scoresAreComparativeHeuristics: true;
    noAutomaticWrites: true;
    respectsConfiguredDailyLimit: true;
    usesOneSharedPlanningSnapshot: true;
  };
  personalization: {
    usedBehaviorData: boolean;
    confidence: BehavioralLearningProfile["confidence"] | "unavailable";
    explanation: string;
  };
  limitations: string[];
};

const SCENARIOS: ScenarioDefinition[] = [
  {
    id: "balanced",
    title: "Balanced",
    description: "Keeps your current daily work limit and configured buffer.",
    tradeoffs: ["Preserves the current planning settings.", "A practical baseline for comparing the alternatives."],
    configure: (input) => ({ ...input }),
  },
  {
    id: "lighter_load",
    title: "Lighter load",
    description: "Plans toward a lighter day and adds more transition time.",
    tradeoffs: ["Targets about 85% of the configured daily work limit, subject to the 60-minute minimum.", "Adds 10 minutes to the configured buffer, so some tasks may remain unscheduled."],
    configure: (input) => {
      const configuredLimit = input.maxDailyMinutes ?? 360;
      const configuredBuffer = input.bufferMinutes ?? 10;
      return {
        ...input,
        maxDailyMinutes: Math.max(60, Math.min(configuredLimit, Math.floor(configuredLimit * 0.85))),
        bufferMinutes: Math.min(120, configuredBuffer + 10),
        maxBlockMinutes: Math.min(input.maxBlockMinutes ?? 120, 90),
      };
    },
  },
  {
    id: "longer_focus",
    title: "Longer focus blocks",
    description: "Prefers fewer, longer uninterrupted work blocks while keeping the daily limit unchanged.",
    tradeoffs: ["Can reduce fragmentation for tasks that need sustained focus.", "May be less suitable for short tasks or users who prefer frequent breaks."],
    configure: (input) => ({
      ...input,
      maxBlockMinutes: Math.min(180, Math.max(input.maxBlockMinutes ?? 120, 150)),
      minChunkMinutes: Math.min(input.minChunkMinutes ?? 25, 30),
    }),
  },
];

const PRIORITY_WEIGHT = { urgent: 4, high: 3, medium: 2, low: 1 } as const;

function clampScore(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

/**
 * A transparent comparison score, not a probability or a promise of completion.
 * It rewards weighted task coverage, sustainable daily utilization and fewer
 * fragmented blocks. Existing user capacity settings remain the hard ceiling.
 */
function scoreProposal(input: PlannerInput, proposal: PlannerResult): number {
  if (input.tasks.length === 0) return 100;

  const scheduledIds = new Set(proposal.blocks.map((block) => block.taskId));
  const totalWeight = input.tasks.reduce((sum, task) => sum + PRIORITY_WEIGHT[task.priority], 0);
  const scheduledWeight = input.tasks.reduce(
    (sum, task) => sum + (scheduledIds.has(task.id) ? PRIORITY_WEIGHT[task.priority] : 0),
    0,
  );
  const coveragePoints = totalWeight > 0 ? (scheduledWeight / totalWeight) * 70 : 70;

  const consideredDays = proposal.days.filter((day) => day.committedMinutes > 0 || day.scheduledMinutes > 0);
  const sustainabilityPoints = consideredDays.length === 0
    ? 0
    : consideredDays.reduce((sum, day) => {
        const ratio = day.maxDailyMinutes > 0
          ? (day.committedMinutes + day.scheduledMinutes) / day.maxDailyMinutes
          : 1;
        if (ratio <= 0.75) return sum + 20;
        if (ratio <= 1) return sum + (20 - ((ratio - 0.75) / 0.25) * 12);
        return sum;
      }, 0) / consideredDays.length;

  const extraBlocks = Math.max(0, proposal.summary.blocksCreated - proposal.summary.tasksScheduled);
  const fragmentationPoints = Math.max(0, 10 - extraBlocks * 1.5);
  return clampScore(coveragePoints + sustainabilityPoints + fragmentationPoints);
}

export function buildAdaptiveSchedulingOptions(
  input: PlannerInput,
  behavior?: Pick<BehavioralLearningProfile, "confidence" | "scheduleAdherence" | "feedbackPatterns">,
): AdaptiveSchedulingResult {
  const scenarios = SCENARIOS.map((definition): AdaptiveScheduleScenario => {
    const configuredInput = definition.configure(input);
    const proposal = planSchedule(configuredInput);
    return {
      id: definition.id,
      title: definition.title,
      description: definition.description,
      tradeoffs: definition.tradeoffs,
      score: clampScore(scoreProposal(configuredInput, proposal) + behavioralAdjustment(definition.id, behavior)),
      metrics: {
        tasksScheduled: proposal.summary.tasksScheduled,
        tasksConsidered: proposal.summary.tasksConsidered,
        blocksCreated: proposal.summary.blocksCreated,
        unscheduledTasks: proposal.summary.unscheduledTasks,
        scheduledMinutes: proposal.summary.scheduledMinutes,
        remainingCapacityMinutes: proposal.summary.remainingCapacityMinutes,
        utilizationPercent: proposal.summary.utilizationPercent,
      },
      proposal,
    };
  });

  // Stable tie-break: keep the balanced plan when alternatives are equally scored.
  const recommended = [...scenarios].sort((a, b) => b.score - a.score || SCENARIOS.findIndex((item) => item.id === a.id) - SCENARIOS.findIndex((item) => item.id === b.id))[0]!;

  return {
    version: 1,
    generatedAt: input.now.toISOString(),
    horizonDays: input.horizonDays ?? 14,
    recommendedScenarioId: recommended.id,
    recommendationReason: `Selected ${recommended.title} using a deterministic comparison of weighted task coverage, daily workload and schedule fragmentation. The score is comparative only, not a probability.`,
    scenarios,
    personalization: {
      usedBehaviorData: Boolean(behavior && (behavior.feedbackPatterns.proposalAccepted + behavior.feedbackPatterns.proposalRejected >= 3 || behavior.scheduleAdherence.interpretation !== "insufficient_data")),
      confidence: behavior?.confidence ?? "unavailable",
      explanation: behaviorExplanation(behavior),
    },
    safeguards: {
      scoresAreComparativeHeuristics: true,
      noAutomaticWrites: true,
      respectsConfiguredDailyLimit: true,
      usesOneSharedPlanningSnapshot: true,
    },
    limitations: [
      "Scenario scores compare candidate plans using fixed heuristics; they are not calibrated probabilities or guarantees.",
      "The planner uses current task estimates and learned duration adjustments; unknown real-world interruptions are not predicted.",
      "The lighter-load scenario may leave more tasks unscheduled in exchange for more daily breathing room.",
      "A plan is only a proposal. The selected blocks are revalidated for ownership, task status and calendar conflicts when committed.",
    ],
  };
}


function behavioralAdjustment(
  scenarioId: AdaptiveScheduleScenarioId,
  behavior?: Pick<BehavioralLearningProfile, "scheduleAdherence" | "feedbackPatterns">,
): number {
  if (!behavior) return 0;
  const decisions = behavior.feedbackPatterns.proposalAccepted + behavior.feedbackPatterns.proposalRejected;
  const rejectionSignal = decisions >= 3 && behavior.feedbackPatterns.acceptanceRate !== null && behavior.feedbackPatterns.acceptanceRate < 0.4;
  const adherenceSignal = behavior.scheduleAdherence.interpretation === "frequently_missed";
  if (scenarioId === "lighter_load" && (rejectionSignal || adherenceSignal)) return 5;
  if (scenarioId === "balanced" && behavior.scheduleAdherence.interpretation === "mostly_followed" && decisions >= 5 && (behavior.feedbackPatterns.acceptanceRate ?? 0) >= 0.8) return 2;
  return 0;
}

function behaviorExplanation(
  behavior?: Pick<BehavioralLearningProfile, "confidence" | "scheduleAdherence" | "feedbackPatterns">,
): string {
  if (!behavior) return "No behavioral feedback profile was available; scenario selection uses planning metrics only.";
  const decisions = behavior.feedbackPatterns.proposalAccepted + behavior.feedbackPatterns.proposalRejected;
  if (decisions >= 3 && behavior.feedbackPatterns.acceptanceRate !== null && behavior.feedbackPatterns.acceptanceRate < 0.4) {
    return "Recent proposal acceptance is low enough to give the lighter-load option a small preference; this is a tentative signal, not an inferred user trait.";
  }
  if (behavior.scheduleAdherence.interpretation === "frequently_missed") {
    return "Recent tracked schedule blocks show frequent misses, so the lighter-load option receives a small preference.";
  }
  if (behavior.scheduleAdherence.interpretation === "mostly_followed" && decisions >= 5 && (behavior.feedbackPatterns.acceptanceRate ?? 0) >= 0.8) {
    return "Recent schedules are usually followed and proposals accepted, so the balanced option receives a small preference.";
  }
  return "Behavioral data is not yet strong enough to change scenario ranking; the recommendation is based on schedule metrics.";
}
