/**
 * Round 4 regressions for the temporal contract (added by the agent, separate from
 * the two independent files which are executed unmodified).
 */
import { describe, expect, it } from "vitest";
import { extractScheduleStartScope } from "../../src/modules/ai/chat/schedule-start-window.js";

const CLOCK = new Date("2027-02-20T08:00:00.000Z"); // 11:30 Asia/Tehran

function scope(text: string, timezone = "Asia/Tehran") {
  return extractScheduleStartScope(text, CLOCK, timezone);
}

describe("conflicting durations", () => {
  it("asks a specific question instead of picking the larger duration", () => {
    const result = scope("از فردا به مدت ۳ روز یا به مدت ۵ روز بچین");
    expect(result.kind).toBe("clarification");
    if (result.kind === "clarification") expect(result.reason).toMatch(/duration|ambiguous|conflict/);
  });

  it("accepts an explicit correction of the duration", () => {
    const result = scope("از فردا به مدت ۳ روز، نه، ۵ روز بچین");
    expect(result.kind).toBe("resolved");
    if (result.kind === "resolved") {
      expect(result.startAfterDays).toBe(1);
      expect(result.durationDays).toBe(5);
    }
  });
});

describe("end bound beyond the allowed horizon", () => {
  it("rejects an end date that is 70 days out before any proposal", () => {
    const result = scope("از فردا تا 2027-05-01 بچین");
    expect(result.kind).toBe("clarification");
    if (result.kind === "clarification") expect(result.reason).toMatch(/horizon|range|end|unsupported/);
  });
});

describe("zero values", () => {
  it("treats start in 0 days as today", () => {
    const result = scope("start in 0 days");
    expect(result.kind).toBe("resolved");
    if (result.kind === "resolved") expect(result.startAfterDays).toBe(0);
  });

  it("rejects a zero duration", () => {
    expect(scope("از فردا به مدت ۰ روز بچین").kind).toBe("clarification");
  });
});
