import { describe, expect, it } from "vitest";
import { applyDurationCalibration, buildAdaptiveProfile, focusWindowScoreAt, type CompletedTaskObservation, type FocusObservation } from "./adaptive-learning.js";
import { createsDependencyCycle } from "./dependency-graph.js";

const baseSession = (over: Partial<FocusObservation> = {}): FocusObservation => ({
  taskId: null,
  mode: "focus",
  status: "completed",
  elapsedSeconds: 25 * 60,
  startedAt: new Date("2026-10-01T07:00:00Z"),
  qualityRating: 4,
  distractionCount: 0,
  ...over,
});

const baseTask = (id: string, over: Partial<CompletedTaskObservation> = {}): CompletedTaskObservation => ({
  id,
  status: "done",
  estimatedMinutes: 60,
  completedAt: new Date("2026-10-10T12:00:00Z"),
  energyRequirement: "high",
  focusRequirement: "high",
  ...over,
});

describe("adaptive learning", () => {
  it("uses the user's timezone when grouping focus sessions", () => {
    const profile = buildAdaptiveProfile({
      timezone: "Asia/Tehran",
      sessions: [
        baseSession({ startedAt: new Date("2026-10-01T06:00:00Z") }),
        baseSession({ startedAt: new Date("2026-10-02T06:00:00Z"), qualityRating: 5 }),
        baseSession({ startedAt: new Date("2026-10-03T06:00:00Z"), qualityRating: 5 }),
      ],
      tasks: [],
      now: new Date("2026-10-30T00:00:00Z"),
    });
    const morning = profile.focusWindows.find((window) => window.id === "morning");
    expect(morning?.sampleCount).toBe(3);
    expect(profile.bestFocusWindow).toBe("morning");
  });

  it("does not use a time window score until three rated sessions support it", () => {
    const profile = buildAdaptiveProfile({
      timezone: "UTC",
      sessions: [baseSession(), baseSession({ startedAt: new Date("2026-10-02T07:00:00Z") })],
      tasks: [],
      now: new Date("2026-10-30T00:00:00Z"),
    });
    expect(focusWindowScoreAt(new Date("2026-10-30T08:00:00Z"), "UTC", profile.focusWindows, "high")).toBeNull();
  });

  it("does not infer a preferred focus window from insufficient samples", () => {
    const profile = buildAdaptiveProfile({
      timezone: "UTC",
      sessions: [baseSession(), baseSession({ startedAt: new Date("2026-10-02T07:00:00Z") })],
      tasks: [],
      now: new Date("2026-10-30T00:00:00Z"),
    });
    expect(profile.bestFocusWindow).toBeNull();
    expect(profile.confidence).toBe("low");
  });

  it("calibrates duration only after three completed tasks in the same demand group", () => {
    const sessions = ["a", "b", "c"].map((taskId) => baseSession({ taskId, elapsedSeconds: 90 * 60 }));
    const tasks = [baseTask("a"), baseTask("b"), baseTask("c")];
    const profile = buildAdaptiveProfile({ timezone: "UTC", sessions, tasks, now: new Date("2026-10-30T00:00:00Z") });
    expect(profile.durationCalibrations).toHaveLength(1);
    const adjusted = applyDurationCalibration({ minutes: 60, energyRequirement: "high", focusRequirement: "high", profile });
    expect(adjusted.adjusted).toBe(true);
    expect(adjusted.minutes).toBeGreaterThan(60);
  });

  it("does not count focus sessions that started after a task was completed", () => {
    const sessions = ["a", "b", "c"].map((taskId) => baseSession({
      taskId,
      elapsedSeconds: 90 * 60,
      startedAt: new Date("2026-10-20T07:00:00Z"),
    }));
    const tasks = [baseTask("a"), baseTask("b"), baseTask("c")];
    const profile = buildAdaptiveProfile({ timezone: "UTC", sessions, tasks, now: new Date("2026-10-30T00:00:00Z") });
    expect(profile.durationCalibrations).toHaveLength(0);
    expect(profile.completedTasksWithTimeData).toBe(0);
  });

  it("does not learn from tasks without enough time tracking", () => {
    const profile = buildAdaptiveProfile({
      timezone: "UTC",
      sessions: [baseSession({ taskId: "a", elapsedSeconds: 120 })],
      tasks: [baseTask("a")],
      now: new Date("2026-10-30T00:00:00Z"),
    });
    expect(profile.durationCalibrations).toHaveLength(0);
  });
});

describe("task dependency graph", () => {
  it("allows a valid prerequisite chain", () => {
    expect(createsDependencyCycle("c", ["b"], [{ taskId: "b", dependsOnId: "a" }])).toBe(false);
  });
  it("rejects direct and indirect cycles", () => {
    expect(createsDependencyCycle("a", ["a"], [])).toBe(true);
    expect(createsDependencyCycle("a", ["c"], [
      { taskId: "b", dependsOnId: "a" },
      { taskId: "c", dependsOnId: "b" },
    ])).toBe(true);
  });
});
