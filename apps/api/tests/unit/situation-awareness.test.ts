import { describe, expect, it } from "vitest";
import { deriveSituationSignals } from "../../src/modules/ai/situation-rules.js";

const now = new Date("2026-11-05T10:00:00.000Z");

describe("NEXORA situational awareness", () => {
  it("creates evidence-backed signals without guessing personal emotions", () => {
    const result = deriveSituationSignals({
      now,
      timezone: "Europe/Berlin",
      overdueTasks: 3,
      completedTasksLast7Days: 5,
      completedTasksPrevious7Days: 2,
      dueTodayTasks: 2,
      plannedMinutesToday: 420,
      dailyCapacityMinutes: 360,
      routineStatuses: ["completed", "completed", "missed", "skipped", "completed", "planned", "completed"],
      focusSessions: [
        ...Array.from({ length: 3 }, (_, index) => ({
          startedAt: new Date(`2026-11-0${index + 1}T08:00:00.000Z`),
          elapsedSeconds: 1500,
          qualityRating: 5,
        })),
        ...Array.from({ length: 3 }, (_, index) => ({
          startedAt: new Date(`2026-11-0${index + 1}T15:00:00.000Z`),
          elapsedSeconds: 1500,
          qualityRating: 3,
        })),
      ],
    });

    expect(result.signals.map((signal) => signal.id)).toEqual(expect.arrayContaining([
      "overdue_work",
      "daily_capacity_pressure",
      "routine_consistency_mixed",
      "focus_window_pattern",
      "completion_activity_up",
    ]));
    expect(result.metrics.routineCompletionRatePercent).toBe(67);
    // The guard rules legitimately name the things NEXORA must NOT infer, so only the
    // data we derive (metrics + signals) is checked for emotional/diagnostic language.
    expect(JSON.stringify({ metrics: result.metrics, signals: result.signals })).not.toMatch(/mood|motivation|depress|anxiety|stress|lazy/i);
    expect(result.interpretationRules.join(" ")).toMatch(/do not infer mood, motivation, health/i);
  });

  it("does not infer routine or focus patterns from insufficient samples", () => {
    const result = deriveSituationSignals({
      now,
      timezone: "Europe/Berlin",
      overdueTasks: 0,
      completedTasksLast7Days: 1,
      completedTasksPrevious7Days: 1,
      dueTodayTasks: 0,
      plannedMinutesToday: 60,
      dailyCapacityMinutes: 360,
      routineStatuses: ["completed", "missed"],
      focusSessions: [{ startedAt: now, elapsedSeconds: 900, qualityRating: 5 }],
    });

    expect(result.metrics.routineCompletionRatePercent).toBeNull();
    expect(result.signals).toHaveLength(0);
  });
});
