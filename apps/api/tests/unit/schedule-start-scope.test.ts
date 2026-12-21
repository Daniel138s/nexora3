import { describe, expect, it } from "vitest";
import {
  extractScheduleStartAfterDays,
  extractScheduleStartScope,
} from "../../src/modules/ai/chat/schedule-start-window.js";

// 2026-11-02T03:00:00Z is Monday 2026-11-02 06:30 in Asia/Tehran.
const now = new Date("2026-11-02T03:00:00.000Z");
const timezone = "Asia/Tehran";

describe("Persian relative date normalization for schedule start", () => {
  it.each([
    "از پس فردا شروع کن",
    "از پسفردا شروع کن",
    "از پس‌فردا شروع کن",
    "از پس  فردا شروع کن",
    "پس‌فردا رو بچین",
    "برنامه رو پسفردا بچین",
    "از پس فردا، شروع کن",
  ])("resolves %s to two days after today", (text) => {
    expect(extractScheduleStartAfterDays(text, now, timezone)).toBe(2);
  });

  it.each([
    ["فردامو بچین", 1],
    ["برنامه فردای من رو تنظیم کن", 1],
    ["فردا رو بچین", 1],
    ["از امروز شروع کن", 0],
    ["امروز شروع کن", 0],
    ["بچین برای فردا", 1],
  ])("resolves %s to %i", (text, expected) => {
    expect(extractScheduleStartAfterDays(text, now, timezone)).toBe(expected);
  });

  it("folds Persian/Arabic digits and Arabic letter variants before matching", () => {
    expect(extractScheduleStartAfterDays("از ۲۰۲۶-۱۱-۰۵ شروع کن", now, timezone)).toBe(3);
    expect(extractScheduleStartAfterDays("از ٢٠٢٦-١١-٠٥ شروع كن", now, timezone)).toBe(3);
    expect(extractScheduleStartAfterDays("می‌خوام از فردا شروع کنم", now, timezone)).toBe(1);
  });

  it("resolves weekday names against the user's local calendar date", () => {
    // 2026-11-02 is a Monday, so the next Saturday is 2026-11-07.
    expect(extractScheduleStartAfterDays("از شنبه شروع کن", now, timezone)).toBe(5);
    expect(extractScheduleStartAfterDays("start on Saturday", now, timezone)).toBe(5);
  });
});

describe("positive clause scope for schedule start", () => {
  it.each([
    ["از امروز نچین ولی از فردا بچین", 1],
    ["امروز نچین، فردا بچین", 1],
    ["فردا نچین، امروز بچین", 0],
    ["برنامه امروز رو فقط نشون بده ولی فردا رو بچین", 1],
    ["Don't schedule anything today, schedule tomorrow", 1],
    ["Don't plan for tomorrow; plan for today instead", 0],
    ["امروز نچین، پس‌فردا بچین", 2],
  ])("ignores the negated date in %s", (text, expected) => {
    expect(extractScheduleStartAfterDays(text, now, timezone)).toBe(expected);
  });

  it("does not let a negated clause supply the date when no positive date exists", () => {
    // A denial is never authorization: the resolver exposes it as a clarification
    // (and the legacy extractor still refuses to invent a start).
    expect(extractScheduleStartScope("امروز نچین", now, timezone)).toMatchObject({
      kind: "clarification",
      reason: "negated_date_scope",
    });
    expect(extractScheduleStartAfterDays("امروز نچین", now, timezone)).toBeNull();
    expect(extractScheduleStartScope("امروز رو نچین ولی برنامه رو بچین", now, timezone)).toMatchObject({
      kind: "clarification",
      reason: "negated_date_scope",
    });
  });

  it("keeps an unconstrained request unconstrained", () => {
    expect(extractScheduleStartScope("برنامه هفته رو بچین", now, timezone).kind).toBe("none");
    expect(extractScheduleStartScope("Plan my week", now, timezone).kind).toBe("none");
  });
});

describe("explicit schedule start dates are validated, never rolled over", () => {
  const reference = new Date("2027-02-20T09:00:00.000Z");
  const tz = "UTC";

  it.each([
    ["از 2027-02-30 شروع کن", "invalid_date"],
    ["از 2027-02-29 شروع کن", "invalid_date"],
    ["از 2026-04-31 شروع کن", "invalid_date"],
    ["از 2026-13-01 شروع کن", "invalid_date"],
    ["از 2026-00-10 شروع کن", "invalid_date"],
    ["start on 2027-02-30", "invalid_date"],
  ])("rejects the impossible calendar date in %s", (text, reason) => {
    expect(extractScheduleStartScope(text, reference, tz)).toMatchObject({ kind: "clarification", reason });
    expect(extractScheduleStartAfterDays(text, reference, tz)).toBeNull();
  });

  it.each([
    ["از 2027-02-21 شروع کن", 1],
    ["از 2027-03-05 شروع کن", 13],
    ["start on 2027-02-21", 1],
  ])("accepts the real calendar date in %s", (text, expected) => {
    expect(extractScheduleStartScope(text, reference, tz)).toMatchObject({ kind: "resolved", startAfterDays: expected });
  });

  it("accepts a leap day that really exists", () => {
    expect(extractScheduleStartScope("از 2028-02-29 شروع کن", new Date("2028-02-20T09:00:00.000Z"), tz))
      .toMatchObject({ kind: "resolved", startAfterDays: 9 });
  });

  it("treats 2026-12-31 and 2027-01-01 against the reference day", () => {
    const december = new Date("2026-12-20T09:00:00.000Z");
    expect(extractScheduleStartScope("از 2026-12-31 شروع کن", december, tz)).toMatchObject({ kind: "resolved", startAfterDays: 11 });
    expect(extractScheduleStartScope("از 2027-01-01 شروع کن", december, tz)).toMatchObject({ kind: "resolved", startAfterDays: 12 });
  });

  it("distinguishes past, unsupported and out-of-horizon dates", () => {
    expect(extractScheduleStartScope("از 2027-02-10 شروع کن", reference, tz)).toMatchObject({ kind: "clarification", reason: "date_in_past" });
    expect(extractScheduleStartScope("از 1404/12/01 شروع کن", reference, tz)).toMatchObject({ kind: "clarification", reason: "unsupported_date" });
    expect(extractScheduleStartScope("از 2027-04-01 شروع کن", reference, tz)).toMatchObject({ kind: "clarification", reason: "beyond_horizon" });
  });

  it("never falls back to today or to a different date", () => {
    const scope = extractScheduleStartScope("از 2027-02-30 شروع کن", reference, tz);
    expect(scope.kind).toBe("clarification");
    expect(scope.kind === "clarification" ? scope.message : "").toContain("2027-02-30");
  });
});
