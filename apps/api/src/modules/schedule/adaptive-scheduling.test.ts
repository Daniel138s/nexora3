import { describe, expect, it } from "vitest";
import { buildAdaptiveSchedulingOptions } from "./adaptive-scheduling.js";
import type { PlannerInput } from "./planner.js";

const baseInput: PlannerInput = {
  now: new Date("2026-11-05T08:00:00.000Z"),
  timezone: "UTC",
  availability: [
    { weekday: 0, start: "08:00", end: "17:00" },
    { weekday: 1, start: "08:00", end: "17:00" },
    { weekday: 2, start: "08:00", end: "17:00" },
    { weekday: 3, start: "08:00", end: "17:00" },
    { weekday: 4, start: "08:00", end: "17:00" },
    { weekday: 5, start: "08:00", end: "17:00" },
    { weekday: 6, start: "08:00", end: "17:00" },
  ],
  tasks: [
    { id: "task-high", title: "Important report", priority: "high", dueAt: new Date("2026-11-06T15:00:00.000Z"), estimatedMinutes: 120, splitAllowed: true },
    { id: "task-medium", title: "Read chapter", priority: "medium", dueAt: new Date("2026-11-08T15:00:00.000Z"), estimatedMinutes: 90, splitAllowed: true },
    { id: "task-low", title: "Organize notes", priority: "low", dueAt: null, estimatedMinutes: 60, splitAllowed: true },
  ],
  busy: [],
  horizonDays: 7,
  maxDailyMinutes: 360,
  bufferMinutes: 10,
};

describe("buildAdaptiveSchedulingOptions", () => {
  it("builds three comparable scenarios from the same planning input", () => {
    const result = buildAdaptiveSchedulingOptions(baseInput);
    expect(result.scenarios.map((scenario) => scenario.id)).toEqual(["balanced", "lighter_load", "longer_focus"]);
    expect(result.scenarios.every((scenario) => scenario.metrics.tasksConsidered === 3)).toBe(true);
    expect(result.safeguards.usesOneSharedPlanningSnapshot).toBe(true);
    expect(result.safeguards.noAutomaticWrites).toBe(true);
  });

  it("never increases the user's configured daily capacity", () => {
    const result = buildAdaptiveSchedulingOptions(baseInput);
    expect(result.scenarios.every((scenario) => scenario.proposal.days.every((day) => day.maxDailyMinutes <= 360))).toBe(true);
  });

  it("selects the highest scoring scenario and uses balanced as a stable tie-break", () => {
    const result = buildAdaptiveSchedulingOptions(baseInput);
    const maximum = Math.max(...result.scenarios.map((scenario) => scenario.score));
    expect(result.scenarios.find((scenario) => scenario.id === result.recommendedScenarioId)?.score).toBe(maximum);
    expect(result.safeguards.scoresAreComparativeHeuristics).toBe(true);
  });

  it("handles an empty task set without inventing work", () => {
    const result = buildAdaptiveSchedulingOptions({ ...baseInput, tasks: [] });
    expect(result.scenarios.every((scenario) => scenario.proposal.blocks.length === 0)).toBe(true);
    expect(result.scenarios.every((scenario) => scenario.metrics.tasksConsidered === 0)).toBe(true);
  });


  it("gives a cautious preference to lighter load when tracked schedules are frequently missed", () => {
    const baseline = buildAdaptiveSchedulingOptions(baseInput);
    const behavior = {
      confidence: "learning" as const,
      scheduleAdherence: {
        completionRate: 0.3,
        missedRate: 0.7,
        interpretation: "frequently_missed" as const,
      },
      feedbackPatterns: {
        proposalAccepted: 1,
        proposalRejected: 4,
        proposalEdited: 0,
        acceptanceRate: 0.2,
        scheduleReschedules: 0,
        taskReschedules: 0,
        priorityChanges: 0,
        totalEvents: 5,
      },
    };
    const personalized = buildAdaptiveSchedulingOptions(baseInput, behavior);
    const baselineLight = baseline.scenarios.find((scenario) => scenario.id === "lighter_load")!;
    const personalizedLight = personalized.scenarios.find((scenario) => scenario.id === "lighter_load")!;
    expect(personalizedLight.score).toBeGreaterThan(baselineLight.score);
    expect(personalized.personalization.usedBehaviorData).toBe(true);
  });

  it("does not mutate the input planning configuration", () => {
    const original = { ...baseInput, tasks: [...baseInput.tasks], busy: [...baseInput.busy] };
    buildAdaptiveSchedulingOptions(baseInput);
    expect(baseInput.maxDailyMinutes).toBe(original.maxDailyMinutes);
    expect(baseInput.bufferMinutes).toBe(original.bufferMinutes);
    expect(baseInput.tasks).toEqual(original.tasks);
  });
});
