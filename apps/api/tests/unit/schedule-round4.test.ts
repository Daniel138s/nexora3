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

describe("round 5: inclusive window arithmetic", () => {
  it("maps start + duration to an inclusive end (start tomorrow, three days -> end offset 3)", () => {
    const result = scope("از فردا برای سه روز برنامه‌ام رو بچین");
    expect(result.kind).toBe("resolved");
    if (result.kind === "resolved") {
      expect(result.startAfterDays).toBe(1);
      expect(result.durationDays).toBe(3);
      expect(result.startAfterDays + result.durationDays! - 1).toBe(3);
    }
  });

  it("supports a zero start with a duration (today + three days -> end offset 2)", () => {
    const result = scope("از امروز برای سه روز برنامه‌ام رو بچین");
    expect(result.kind).toBe("resolved");
    if (result.kind === "resolved") {
      expect(result.startAfterDays).toBe(0);
      expect(result.durationDays).toBe(3);
      expect(result.startAfterDays + result.durationDays! - 1).toBe(2);
    }
  });

  it("keeps a five-day offset with a seven-day duration (end offset 11)", () => {
    const result = scope("از پنج روز دیگه برای هفت روز برنامه‌ام رو بچین");
    expect(result.kind).toBe("resolved");
    if (result.kind === "resolved") {
      expect(result.startAfterDays).toBe(5);
      expect(result.durationDays).toBe(7);
      expect(result.startAfterDays + result.durationDays! - 1).toBe(11);
    }
  });

  it("rejects a duration that would end past the 30-day offset even when the start is valid", () => {
    // start 2 + 30 days ends at offset 31 > 30, while start 1 + 30 days ends exactly at 30.
    expect(scope("از فردا به مدت 30 روز برنامه‌ام رو بچین").kind).toBe("resolved");
    expect(scope("start in 2 days for 30 days").kind).toBe("clarification");
  });

  it("keeps offset 30 with a one-day duration inside the horizon", () => {
    const result = scope("start in 30 days for 1 day");
    expect(result.kind).toBe("resolved");
    if (result.kind === "resolved") expect(result.startAfterDays).toBe(30);
  });
});
