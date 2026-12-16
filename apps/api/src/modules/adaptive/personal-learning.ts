export type LearningDemandLevel = "low" | "medium" | "high";
export type LearningTrend = "improving" | "worsening" | "stable" | "insufficient_data";

export type LearningTaskObservation = {
  taskId: string;
  estimatedMinutes: number;
  actualMinutes: number;
  completedAt: Date;
  energyRequirement: LearningDemandLevel;
  focusRequirement: LearningDemandLevel;
};

export type PersonalDurationModel = {
  energyRequirement: LearningDemandLevel;
  focusRequirement: LearningDemandLevel;
  sampleTasks: number;
  medianActualToEstimateRatio: number;
  recentWeightedRatio: number;
  correctionFactor: number;
  trend: LearningTrend;
  confidence: "low" | "learning" | "high";
};

export type PersonalLearningProfile = {
  version: 1;
  confidence: "low" | "learning" | "high";
  trackedCompletedTasks: number;
  eligibleDurationModels: number;
  durationModels: PersonalDurationModel[];
  recommendations: string[];
  safeguards: {
    minimumSamplesPerModel: number;
    recencyHalfLifeDays: number;
    maxCorrectionFactor: number;
    minCorrectionFactor: number;
  };
};

const MIN_SAMPLES = 3;
const HALF_LIFE_DAYS = 45;
const DAY_MS = 86_400_000;
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const round = (value: number, digits = 2) => Math.round(value * 10 ** digits) / 10 ** digits;

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

function weightedMean(items: Array<{ ratio: number; completedAt: Date }>, now: Date): number {
  let weighted = 0;
  let totalWeight = 0;
  for (const item of items) {
    const ageDays = Math.max(0, (now.getTime() - item.completedAt.getTime()) / DAY_MS);
    const weight = Math.pow(0.5, ageDays / HALF_LIFE_DAYS);
    weighted += item.ratio * weight;
    totalWeight += weight;
  }
  return totalWeight > 0 ? weighted / totalWeight : 1;
}

function trendFor(items: Array<{ ratio: number; completedAt: Date }>, now: Date): LearningTrend {
  const recentCutoff = now.getTime() - 45 * DAY_MS;
  const recent = items.filter((item) => item.completedAt.getTime() >= recentCutoff);
  const older = items.filter((item) => item.completedAt.getTime() < recentCutoff);
  if (recent.length < 2 || older.length < 2) return "insufficient_data";
  const recentMedian = median(recent.map((item) => item.ratio));
  const olderMedian = median(older.map((item) => item.ratio));
  // A ratio closer to 1 means estimates are becoming more accurate.
  const errorDelta = Math.abs(recentMedian - 1) - Math.abs(olderMedian - 1);
  if (Math.abs(errorDelta) < 0.08) return "stable";
  return errorDelta < 0 ? "improving" : "worsening";
}

/**
 * Learns conservative, explainable duration corrections from completed tasks
 * with tracked focus time. It never writes data and never treats estimates as facts.
 */
export function buildPersonalLearningProfile(
  observations: LearningTaskObservation[],
  now = new Date(),
): PersonalLearningProfile {
  const valid = observations.filter((item) =>
    Number.isFinite(item.estimatedMinutes) && item.estimatedMinutes > 0 &&
    Number.isFinite(item.actualMinutes) && item.actualMinutes >= 5 &&
    item.completedAt instanceof Date && Number.isFinite(item.completedAt.getTime()) &&
    item.completedAt.getTime() <= now.getTime() &&
    ["low", "medium", "high"].includes(item.energyRequirement) &&
    ["low", "medium", "high"].includes(item.focusRequirement),
  );
  const groups = new Map<string, Array<{ ratio: number; completedAt: Date }>>();
  for (const item of valid) {
    const key = `${item.energyRequirement}:${item.focusRequirement}`;
    const group = groups.get(key) ?? [];
    group.push({ ratio: clamp(item.actualMinutes / item.estimatedMinutes, 0.5, 2.5), completedAt: item.completedAt });
    groups.set(key, group);
  }

  const durationModels: PersonalDurationModel[] = [];
  for (const [key, items] of groups) {
    if (items.length < MIN_SAMPLES) continue;
    const [energyRequirement, focusRequirement] = key.split(":") as [LearningDemandLevel, LearningDemandLevel];
    const ratios = items.map((item) => item.ratio);
    const medianRatio = median(ratios);
    const weightedRatio = weightedMean(items, now);
    // Blend robust median with recency-weighted evidence, then shrink toward neutral.
    const observedRatio = medianRatio * 0.4 + weightedRatio * 0.6;
    const confidenceWeight = items.length / (items.length + 5);
    const correctionFactor = round(clamp(1 + (observedRatio - 1) * confidenceWeight, 0.75, 1.6));
    durationModels.push({
      energyRequirement,
      focusRequirement,
      sampleTasks: items.length,
      medianActualToEstimateRatio: round(medianRatio),
      recentWeightedRatio: round(weightedRatio),
      correctionFactor,
      trend: trendFor(items, now),
      confidence: items.length >= 10 ? "high" : items.length >= 5 ? "learning" : "low",
    });
  }

  const trackedCompletedTasks = valid.length;
  const confidence = trackedCompletedTasks >= 15 && durationModels.length > 0
    ? "high"
    : trackedCompletedTasks >= 5 || durationModels.length > 0
      ? "learning"
      : "low";
  const recommendations: string[] = [];
  if (trackedCompletedTasks < 5) recommendations.push("Track focus time for more completed tasks; NEXORA needs at least three comparable tasks before adjusting estimates.");
  if (durationModels.length === 0 && trackedCompletedTasks >= 3) recommendations.push("Your completed tasks are spread across different demand categories; more comparable samples will help NEXORA learn safely.");
  for (const model of durationModels) {
    if (model.correctionFactor >= 1.08) recommendations.push(`For ${model.energyRequirement}-energy / ${model.focusRequirement}-focus tasks, estimates tend to be short; NEXORA applies a conservative ${Math.round((model.correctionFactor - 1) * 100)}% increase.`);
    else if (model.correctionFactor <= 0.92) recommendations.push(`For ${model.energyRequirement}-energy / ${model.focusRequirement}-focus tasks, estimates tend to be long; NEXORA applies a conservative ${Math.round((1 - model.correctionFactor) * 100)}% reduction.`);
  }

  return {
    version: 1,
    confidence,
    trackedCompletedTasks,
    eligibleDurationModels: durationModels.length,
    durationModels,
    recommendations,
    safeguards: {
      minimumSamplesPerModel: MIN_SAMPLES,
      recencyHalfLifeDays: HALF_LIFE_DAYS,
      maxCorrectionFactor: 1.6,
      minCorrectionFactor: 0.75,
    },
  };
}
