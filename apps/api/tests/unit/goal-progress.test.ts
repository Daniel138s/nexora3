import { describe, expect, it } from "vitest";
import { aggregateKeyResultProgress, calculateKeyResultProgress, computeProgress, type ProgressInput } from "../../src/modules/goals/goal-progress.js";

const NOW = new Date("2026-06-15T00:00:00Z");

const base: ProgressInput = {
  status: "active",
  createdAt: new Date("2026-06-01T00:00:00Z"),
  deadline: new Date("2026-07-01T00:00:00Z"),
  tasksTotal: 10,
  tasksDone: 5,
  overdueTasks: 0,
  milestonesTotal: 2,
  milestonesDone: 1,
  now: NOW,
};

describe("computeProgress", () => {
  it("computes percent from tasks", () => {
    expect(computeProgress(base).percent).toBe(50);
  });

  it("falls back to milestones when there are no tasks", () => {
    expect(computeProgress({ ...base, tasksTotal: 0, tasksDone: 0 }).percent).toBe(50);
  });

  it("is on track when progress matches elapsed time", () => {
    expect(computeProgress(base).health).toBe("on_track");
  });

  it("is at risk when there are overdue tasks", () => {
    expect(computeProgress({ ...base, overdueTasks: 1 }).health).toBe("at_risk");
  });

  it("is at risk when far behind the expected pace", () => {
    expect(computeProgress({ ...base, tasksDone: 1 }).health).toBe("at_risk");
  });

  it("is overdue after the deadline and completed when done", () => {
    expect(computeProgress({ ...base, now: new Date("2026-07-02T00:00:00Z") }).health).toBe("overdue");
    expect(computeProgress({ ...base, status: "completed" }).health).toBe("completed");
  });

  it("handles goals without a deadline", () => {
    expect(computeProgress({ ...base, deadline: null }).health).toBe("no_deadline");
  });
});


describe("Key Result progress", () => {
  it("calculates increase and decrease outcomes with bounded progress", () => {
    expect(calculateKeyResultProgress({ startValue: 0, currentValue: 25, targetValue: 100, direction: "increase" })).toBe(25);
    expect(calculateKeyResultProgress({ startValue: 100, currentValue: 25, targetValue: 0, direction: "decrease" })).toBe(75);
    expect(calculateKeyResultProgress({ startValue: 0, currentValue: 150, targetValue: 100, direction: "increase" })).toBe(100);
  });

  it("weights Key Results rather than counting completed tasks", () => {
    const aggregate = aggregateKeyResultProgress([
      { progressPercent: 100, weight: 1 },
      { progressPercent: 0, weight: 3 },
    ]);
    expect(aggregate).toEqual({ percent: 25, achieved: 1 });
    expect(computeProgress({ ...base, keyResultsTotal: 2, keyResultsAchieved: 1, keyResultsProgress: 25 }).percent).toBe(25);
  });

  it("treats maintain as distance from the target and clamps negative progress", () => {
    expect(calculateKeyResultProgress({ startValue: 10, currentValue: 100, targetValue: 100, direction: "maintain" })).toBe(100);
    expect(calculateKeyResultProgress({ startValue: 10, currentValue: 120, targetValue: 100, direction: "maintain" })).toBe(0);
  });
});
