import { describe, expect, it } from "vitest";
import { buildBehavioralLearningProfile } from "./behavior-learning.js";

const date = (value: string) => new Date(value);

describe("buildBehavioralLearningProfile", () => {
  it("does not infer patterns from too little evidence", () => {
    const profile = buildBehavioralLearningProfile({
      blocks: [{ status: "completed", startsAt: date("2026-11-01T09:00:00Z"), endsAt: date("2026-11-01T10:00:00Z") }],
      tasks: [],
      focusSessions: [],
    });
    expect(profile.scheduleAdherence.completionRate).toBeNull();
    expect(profile.focusPatterns.preferredHours).toEqual([]);
    expect(profile.scheduleAdherence.interpretation).toBe("insufficient_data");
  });

  it("excludes cancelled blocks and calculates adherence after five observations", () => {
    const blocks = ["completed", "completed", "completed", "missed", "missed", "cancelled"].map((status, index) => ({
      status: status as "completed" | "missed" | "cancelled",
      startsAt: date(`2026-11-0${index + 1}T09:00:00Z`),
      endsAt: date(`2026-11-0${index + 1}T10:00:00Z`),
    }));
    const profile = buildBehavioralLearningProfile({ blocks, tasks: [], focusSessions: [] });
    expect(profile.evidence.observedScheduleBlocks).toBe(5);
    expect(profile.evidence.completedBlocks).toBe(3);
    expect(profile.evidence.missedBlocks).toBe(2);
    expect(profile.scheduleAdherence.completionRate).toBe(0.6);
    expect(profile.scheduleAdherence.interpretation).toBe("mixed");
  });

  it("finds common focus-start hours only after five valid sessions", () => {
    const focusSessions = [9, 9, 9, 14, 14].map((hour, index) => ({
      startedAt: date(`2026-11-0${index + 1}T${String(hour).padStart(2, "0")}:00:00Z`),
      elapsedSeconds: 1500,
      qualityRating: 4,
      status: "completed" as const,
    }));
    const profile = buildBehavioralLearningProfile({ blocks: [], tasks: [], focusSessions });
    expect(profile.focusPatterns.bestObservedHour).toBe(9);
    expect(profile.focusPatterns.preferredHours[0]?.sessions).toBe(3);
  });

  it("measures deadline outcomes without assigning motives", () => {
    const profile = buildBehavioralLearningProfile({
      blocks: [],
      focusSessions: [],
      tasks: [
        { dueAt: date("2026-11-01T10:00:00Z"), completedAt: date("2026-11-01T09:00:00Z") },
        { dueAt: date("2026-11-02T10:00:00Z"), completedAt: date("2026-11-03T10:00:00Z") },
        { dueAt: date("2026-11-04T10:00:00Z"), completedAt: date("2026-11-05T10:00:00Z") },
      ],
    });
    expect(profile.deadlinePatterns.completedOnTime).toBe(1);
    expect(profile.deadlinePatterns.completedLate).toBe(2);
    expect(profile.deadlinePatterns.onTimeRate).toBe(0.33);
    expect(profile.deadlinePatterns.averageLatenessHours).toBe(24);
  });
});
