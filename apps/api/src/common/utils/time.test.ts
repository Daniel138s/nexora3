import { describe, expect, it } from "vitest";
import { addLocalDaysToInstant, plannerHorizonOffsetForCalendarDayCount, planningHorizonEnd, startOfLocalDay } from "./time.js";

describe("planner horizon calendar-day conversion", () => {
  it.each([[1, 0], [2, 1], [7, 6]] as const)("converts %i included dates to offset %i", (calendarDays, offset) => {
    expect(plannerHorizonOffsetForCalendarDayCount(calendarDays)).toBe(offset);
  });

  it("rejects a zero-day inclusive window", () => {
    expect(() => plannerHorizonOffsetForCalendarDayCount(0)).toThrow(RangeError);
  });

  it("keeps a one-date local window exactly one calendar day over DST changes", () => {
    const springNow = new Date("2026-03-29T12:00:00.000Z");
    const fallNow = new Date("2026-10-25T12:00:00.000Z");
    const offset = plannerHorizonOffsetForCalendarDayCount(1);
    const springStart = startOfLocalDay("2026-03-29", "Europe/Berlin");
    const fallStart = startOfLocalDay("2026-10-25", "Europe/Berlin");
    expect(planningHorizonEnd(springNow, "Europe/Berlin", offset).getTime() - springStart.getTime()).toBe(23 * 60 * 60 * 1000);
    expect(planningHorizonEnd(fallNow, "Europe/Berlin", offset).getTime() - fallStart.getTime()).toBe(25 * 60 * 60 * 1000);
  });
});

describe("planningHorizonEnd", () => {
  it("uses local calendar days across the spring daylight-saving transition", () => {
    const now = new Date("2026-03-27T12:00:00.000Z"); // Friday, 13:00 in Paris
    expect(planningHorizonEnd(now, "Europe/Paris", 2).toISOString()).toBe("2026-03-29T22:00:00.000Z");
  });

  it("applies the review buffer after the exclusive local-day boundary", () => {
    const now = new Date("2026-12-04T17:00:00.000Z");
    expect(planningHorizonEnd(now, "Asia/Tehran", 7, 10).toISOString()).toBe("2026-12-11T20:40:00.000Z");
  });

  it("rejects invalid horizons rather than silently clamping them", () => {
    expect(() => planningHorizonEnd(new Date(), "UTC", -1)).toThrow(RangeError);
  });
});


describe("addLocalDaysToInstant", () => {
  it("preserves local wall-clock time across a daylight-saving transition", () => {
    const now = new Date("2026-03-27T12:00:00.000Z"); // 13:00 in Paris before DST
    expect(addLocalDaysToInstant(now, "Europe/Paris", 7).toISOString()).toBe("2026-04-03T11:00:00.000Z");
  });
});
