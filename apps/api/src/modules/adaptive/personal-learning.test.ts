import { describe, expect, it } from "vitest";
import { buildPersonalLearningProfile, type LearningTaskObservation } from "./personal-learning.js";

const now = new Date("2026-11-05T12:00:00.000Z");
const sample = (id: string, ratio: number, daysAgo = 10): LearningTaskObservation => ({
  taskId: id,
  estimatedMinutes: 60,
  actualMinutes: 60 * ratio,
  completedAt: new Date(now.getTime() - daysAgo * 86_400_000),
  energyRequirement: "high",
  focusRequirement: "high",
});

describe("personal learning engine", () => {
  it("does not adjust a category before three comparable completed tasks", () => {
    const profile = buildPersonalLearningProfile([sample("a", 1.5), sample("b", 1.4)], now);
    expect(profile.durationModels).toHaveLength(0);
    expect(profile.confidence).toBe("low");
  });

  it("learns a conservative increase from comparable tasks", () => {
    const profile = buildPersonalLearningProfile([sample("a", 1.5), sample("b", 1.4), sample("c", 1.6)], now);
    expect(profile.durationModels).toHaveLength(1);
    expect(profile.durationModels[0]!.correctionFactor).toBeGreaterThan(1);
    expect(profile.durationModels[0]!.correctionFactor).toBeLessThanOrEqual(1.6);
  });

  it("weights recent observations more strongly than old observations", () => {
    const observations = [sample("old-1", 2, 150), sample("old-2", 2, 140), sample("recent-1", 1, 2), sample("recent-2", 1, 1)];
    const profile = buildPersonalLearningProfile(observations, now);
    expect(profile.durationModels[0]!.recentWeightedRatio).toBeLessThan(1.5);
  });

  it("ignores invalid, future, and insufficiently tracked observations", () => {
    const profile = buildPersonalLearningProfile([
      sample("future", 2, -2),
      { ...sample("short", 2), actualMinutes: 2 },
      { ...sample("invalid", 2), estimatedMinutes: 0 },
    ], now);
    expect(profile.trackedCompletedTasks).toBe(0);
    expect(profile.durationModels).toHaveLength(0);
  });

  it("detects improving estimate accuracy from older to recent tasks", () => {
    const observations = [
      sample("old-1", 1.8, 150), sample("old-2", 1.7, 140),
      sample("recent-1", 1.1, 2), sample("recent-2", 1.05, 1),
    ];
    const profile = buildPersonalLearningProfile(observations, now);
    expect(profile.durationModels[0]!.trend).toBe("improving");
  });

  it("does not mix different energy and focus categories", () => {
    const profile = buildPersonalLearningProfile([
      sample("a", 1.5), sample("b", 1.4), sample("c", 1.6),
      { ...sample("d", 0.7), energyRequirement: "low" },
    ], now);
    expect(profile.durationModels).toHaveLength(1);
    expect(profile.durationModels[0]!.energyRequirement).toBe("high");
  });
});
