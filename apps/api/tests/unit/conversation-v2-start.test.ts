import { describe, expect, it } from "vitest";
import {
  extractScheduleStartAfterDays,
  extractScheduleStartScope,
  resolveScheduleStart,
} from "../../src/modules/ai/chat/schedule-start-window.js";

// Reference clock and timezone fixed by the Phase 2.2 acceptance contract:
// 2027-02-20T12:00:00Z is 2027-02-20 15:30 in Asia/Tehran (a Saturday).
const now = new Date("2027-02-20T12:00:00.000Z");
const timezone = "Asia/Tehran";

describe("resolveScheduleStart reference cases", () => {
  it.each([
    "از پسفردا شروع کن",
    "از پس‌فردا شروع کن",
    "از پس فردا شروع کن",
    "از ۲۰۲۷-۰۲-۲۲ شروع کن",
    "start the day after tomorrow",
  ])("resolves a two-day offset for %s", (text) => {
    expect(resolveScheduleStart(text, now, timezone)).toBe(2);
  });

  it.each([
    "از امروز نچین ولی از فردا بچین",
    "امروزمو نچین ولی فردامو بچین",
    "فردامو بچین اما امروزمو تغییر نده",
    "برنامه امروز رو فقط نشون بده ولی فردا رو بچین",
  ])("reads the positive clause of %s", (text) => {
    expect(resolveScheduleStart(text, now, timezone)).toBe(1);
  });

  it.each([
    "از 2027-02-30 شروع کن",
    "start 2027-02-29",
    "start 2027-04-01",
    "از امروز نچین",
    "start tomorrow or start today",
  ])("asks instead of guessing for %s", (text) => {
    expect(resolveScheduleStart(text, now, timezone)).toBe("clarify");
    expect(extractScheduleStartScope(text, now, timezone).kind).toBe("clarification");
    // The legacy extractor must keep its signature and must never invent a start.
    expect(extractScheduleStartAfterDays(text, now, timezone)).toBeNull();
  });

  it("returns null when no start was stated at all", () => {
    expect(resolveScheduleStart("کارامو بچین", now, timezone)).toBeNull();
    expect(resolveScheduleStart("Plan my week", now, timezone)).toBeNull();
  });
});

describe("resolveScheduleStart boundaries and contrasts", () => {
  it("accepts offset 0 and treats today as a real start", () => {
    expect(resolveScheduleStart("از امروز شروع کن", now, timezone)).toBe(0);
    expect(resolveScheduleStart("start today", now, timezone)).toBe(0);
  });

  it("accepts exactly the 30-day boundary and rejects 31", () => {
    expect(resolveScheduleStart("از 2027-03-22 شروع کن", now, timezone)).toBe(30);
    expect(resolveScheduleStart("از 2027-03-23 شروع کن", now, timezone)).toBe("clarify");
    expect(extractScheduleStartScope("از 2027-03-23 شروع کن", now, timezone))
      .toMatchObject({ kind: "clarification", reason: "beyond_horizon" });
  });

  it("accepts a real leap day and rejects a missing one", () => {
    expect(resolveScheduleStart("start 2028-02-29", new Date("2028-02-20T12:00:00.000Z"), timezone)).toBe(9);
    expect(resolveScheduleStart("start 2027-02-29", now, timezone)).toBe("clarify");
    expect(resolveScheduleStart("start 2026-04-31", now, timezone)).toBe("clarify");
    expect(resolveScheduleStart("start 2026-00-10", now, timezone)).toBe("clarify");
    expect(resolveScheduleStart("start 2026-13-01", now, timezone)).toBe("clarify");
  });

  it("keeps a valid start when the same turn also carries a separate deadline", () => {
    expect(resolveScheduleStart("از فردا شروع کن و تا 2027-02-25 تمامش کن", now, timezone)).toBe(1);
  });

  it("does not turn an unrelated negation into a date conflict", () => {
    expect(resolveScheduleStart("فردا شروع کن ولی تسک جدید نساز", now, timezone)).toBe(1);
  });

  it("resolves a weekday against the user's local calendar", () => {
    // 2027-02-20 is a Saturday, so the next Monday is two days away.
    expect(resolveScheduleStart("از دوشنبه شروع کن", now, timezone)).toBe(2);
  });

  it("ignores a date that only appears in a quoted example", () => {
    expect(resolveScheduleStart("برنامه رو بچین؛ «فردا» فقط یک مثال بود", now, timezone)).toBeNull();
  });

  it("reports unsupported calendars separately from impossible dates", () => {
    expect(extractScheduleStartScope("از 1404/12/01 شروع کن", now, timezone))
      .toMatchObject({ kind: "clarification", reason: "unsupported_date" });
    expect(extractScheduleStartScope("از 2027-02-30 شروع کن", now, timezone))
      .toMatchObject({ kind: "clarification", reason: "invalid_date" });
    expect(extractScheduleStartScope("از 2027-02-10 شروع کن", now, timezone))
      .toMatchObject({ kind: "clarification", reason: "date_in_past" });
    expect(extractScheduleStartScope("start tomorrow or start today", now, timezone))
      .toMatchObject({ kind: "clarification", reason: "ambiguous_date_scope" });
  });

  it("is stable across midnight and DST boundaries in the user's timezone", () => {
    const lateEvening = new Date("2027-02-20T20:20:00.000Z"); // 23:50 in Tehran
    expect(resolveScheduleStart("از فردا شروع کن", lateEvening, timezone)).toBe(1);
    const berlinDst = new Date("2027-03-27T22:30:00.000Z"); // 23:30 Berlin, DST starts next morning
    expect(resolveScheduleStart("از فردا شروع کن", berlinDst, "Europe/Berlin")).toBe(1);
    expect(resolveScheduleStart("از پس فردا شروع کن", berlinDst, "Europe/Berlin")).toBe(2);
  });
});
