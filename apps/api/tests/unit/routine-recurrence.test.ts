import { describe, expect, it } from "vitest";
import { generateOccurrenceDates, occursOnDate } from "../../src/modules/routines/routine-recurrence.js";
import { calculateRoutineProgress } from "../../src/modules/routines/routine-progress.js";

const daily = {
  frequency: "daily" as const,
  interval: 2,
  weekdays: [],
  dayOfMonth: null,
  startDate: "2026-10-30",
  endDate: null,
};

describe("routine recurrence rules", () => {
  it("generates every N days from the configured start date", () => {
    expect(generateOccurrenceDates(daily, "2026-10-30", "2026-11-05")).toEqual([
      "2026-10-30",
      "2026-11-01",
      "2026-11-03",
      "2026-11-05",
    ]);
  });

  it("uses selected weekdays and repeats every N weeks", () => {
    const weekly = {
      ...daily,
      frequency: "weekly" as const,
      interval: 2,
      weekdays: [1, 3], // Monday and Wednesday
      startDate: "2026-10-30", // Friday
    };
    expect(generateOccurrenceDates(weekly, "2026-10-30", "2026-11-15")).toEqual([
      "2026-11-09",
      "2026-11-11",
    ]);
    expect(occursOnDate(weekly, "2026-11-02")).toBe(false);
  });

  it("clamps monthly dates to the final day of shorter months", () => {
    const monthly = {
      ...daily,
      frequency: "monthly" as const,
      interval: 1,
      startDate: "2026-01-31",
      dayOfMonth: 31,
    };
    expect(generateOccurrenceDates(monthly, "2026-01-01", "2026-04-30")).toEqual([
      "2026-01-31",
      "2026-02-28",
      "2026-03-31",
      "2026-04-30",
    ]);
  });

  it("respects the end date", () => {
    expect(generateOccurrenceDates({ ...daily, endDate: "2026-11-02" }, "2026-10-30", "2026-11-05")).toEqual([
      "2026-10-30",
      "2026-11-01",
    ]);
  });
});

describe("routine streak and completion analytics", () => {
  it("does not break a streak because today's occurrence is still pending", () => {
    const stats = calculateRoutineProgress([
      { occurrenceDate: "2026-10-28", status: "completed" },
      { occurrenceDate: "2026-10-29", status: "completed" },
      { occurrenceDate: "2026-10-30", status: "planned" },
    ], "2026-10-30");
    expect(stats.currentStreak).toBe(2);
  });

  it("breaks the current streak after a skipped or missed occurrence", () => {
    const stats = calculateRoutineProgress([
      { occurrenceDate: "2026-10-27", status: "completed" },
      { occurrenceDate: "2026-10-28", status: "completed" },
      { occurrenceDate: "2026-10-29", status: "missed" },
      { occurrenceDate: "2026-10-30", status: "planned" },
    ], "2026-10-30");
    expect(stats.currentStreak).toBe(0);
    expect(stats.longestStreak).toBe(2);
  });

  it("computes the last-30-days completion percentage", () => {
    const stats = calculateRoutineProgress([
      { occurrenceDate: "2026-10-01", status: "completed" },
      { occurrenceDate: "2026-10-15", status: "completed" },
      { occurrenceDate: "2026-10-20", status: "skipped" },
      { occurrenceDate: "2026-10-30", status: "planned" },
      { occurrenceDate: "2026-11-01", status: "planned" },
    ], "2026-10-30");
    expect(stats).toMatchObject({ completedLast30Days: 2, dueLast30Days: 4, completionRateLast30Days: 50 });
  });
});
