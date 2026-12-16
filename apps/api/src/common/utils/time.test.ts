import { describe, expect, it } from "vitest";
import { addLocalDaysToInstant, planningHorizonEnd } from "./time.js";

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
