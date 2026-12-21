import { describe, expect, it } from "vitest";
import { extractScheduleStartScope, resolveScheduleStart } from "../../src/modules/ai/chat/schedule-start-window.js";

// Reference clock: 2027-02-20T12:00:00Z == Saturday 2027-02-20 15:30 Asia/Tehran.
const now = new Date("2027-02-20T12:00:00Z");
const resolve = (text: string, timezone = "Asia/Tehran") => resolveScheduleStart(text, now, timezone);
const scope = (text: string, timezone = "Asia/Tehran") => extractScheduleStartScope(text, now, timezone);

describe("schedule start role scope: boundaries", () => {
  it("accepts the whole documented 0..30 offset contract", () => {
    expect(resolve("از امروز شروع کن")).toBe(0);
    expect(resolve("از 0 روز دیگه شروع کن")).toBe(0);
    expect(resolve("از 30 روز دیگه شروع کن")).toBe(30);
    expect(resolve("start in 30 days")).toBe(30);
    expect(resolve("از 2027-03-22 شروع کن")).toBe(30);
  });

  it("rejects one day past the horizon in every notation", () => {
    expect(resolve("از 31 روز دیگه شروع کن")).toBe("clarify");
    expect(resolve("از ۳۱ روز دیگه شروع کن")).toBe("clarify");
    expect(resolve("start in 31 days")).toBe("clarify");
    expect(resolve("از 2027-03-23 شروع کن")).toBe("clarify");
    expect(scope("از 31 روز دیگه شروع کن")).toMatchObject({ kind: "clarification", reason: "beyond_horizon" });
  });

  it("reads multi-digit and Arabic-Indic numbers", () => {
    expect(resolve("از ۱۲ روز دیگه شروع کن")).toBe(12);
    expect(resolve("از ١٢ روز ديگه شروع کن")).toBe(12);
    expect(resolve("از 5 روز بعد شروع کن")).toBe(5);
    expect(resolve("schedule 9 days from now")).toBe(9);
  });

  it("keeps a leap day valid and an impossible date invalid", () => {
    const leapClock = new Date("2028-02-20T12:00:00Z");
    expect(resolveScheduleStart("از 2028-02-29 شروع کن", leapClock, "Asia/Tehran")).toBe(9);
    expect(resolveScheduleStart("از 2028-02-30 شروع کن", leapClock, "Asia/Tehran")).toBe("clarify");
    expect(resolveScheduleStart("از 2027-02-29 شروع کن", leapClock, "Asia/Tehran")).toBe("clarify");
    expect(resolveScheduleStart("از 2027-02-30 شروع کن", now, "Asia/Tehran")).toBe("clarify");
    expect(scope("از 2027-02-29 شروع کن")).toMatchObject({ kind: "clarification", reason: "invalid_date" });
    // A leap day outside the 30-day horizon is a horizon problem, not an invalid date.
    expect(scope("از 2028-02-29 شروع کن")).toMatchObject({ kind: "clarification", reason: "beyond_horizon" });
  });

  it("treats local midnight and DST edges as calendar days, not elapsed milliseconds", () => {
    const midnight = new Date("2027-02-20T20:30:00Z"); // 2027-02-21 00:00 Asia/Tehran
    expect(resolveScheduleStart("فردا بچین", midnight, "Asia/Tehran")).toBe(1);
    // 2027-03-21 is the Tehran DST-withdrawal day (00:00 -> 01:00 local).
    const dstEdge = new Date("2027-03-20T20:30:00Z"); // 2027-03-21 00:00 Tehran
    expect(resolveScheduleStart("پس فردا بچین", dstEdge, "Asia/Tehran")).toBe(2);
    expect(resolveScheduleStart("از 2027-03-22 بچین", dstEdge, "Asia/Tehran")).toBe(1);
  });
});

describe("schedule start role scope: clause roles", () => {
  it("separates a source filter from the start day and keeps the end bound", () => {
    const result = scope("کارهای دیروزمو از فردا تا جمعه بچین");
    expect(result.kind).toBe("resolved");
    // 2027-02-20 is a Saturday, so the next Friday is six local days away.
    expect(result).toMatchObject({ startAfterDays: 1, endAfterDays: 6, source: "offset_days" });
  });

  it("never reads a start out of an end bound alone", () => {
    expect(resolve("کارامو تا جمعه بچین")).toBeNull();
    expect(resolve("schedule my tasks until Friday")).toBeNull();
    expect(scope("کارامو تا جمعه بچین").kind).toBe("none");
  });

  it("never reads a start out of a read-only clause", () => {
    expect(resolve("برنامه امروز رو نشون بده")).toBeNull();
    expect(resolve("برای امروز فقط گزارش بده")).toBeNull();
    expect(resolve("show me tomorrow's schedule")).toBeNull();
  });

  it("ignores an unrelated negation and keeps the positive clause", () => {
    expect(resolve("فردا رو بچین ولی امروز رو تغییر نده")).toBe(1);
    expect(resolve("از امروز نچین ولی از فردا بچین")).toBe(1);
  });

  it("asks when the only date sits inside a denial", () => {
    const result = scope("از امروز نچین");
    expect(result).toMatchObject({ kind: "clarification", reason: "negated_date_scope" });
  });

  it("asks instead of guessing between competing start days", () => {
    expect(resolve("start tomorrow or start today")).toBe("clarify");
    expect(resolve("از فردا یا پس فردا شروع کن")).toBe("clarify");
    expect(scope("از فردا یا پس فردا شروع کن")).toMatchObject({ kind: "clarification", reason: "ambiguous_date_scope" });
  });

  it("does not let provider-supplied text or ordering change the resolved clause", () => {
    expect(resolve("از فردا بچین، امروز رو نشون بده")).toBe(1);
    expect(resolve("امروز رو نشون بده و از فردا بچین")).toBe(1);
  });
});

describe("schedule start role scope: duration versus offset", () => {
  it("keeps the offset and reports the stated duration", () => {
    const result = scope("از ۲۰ روز دیگه به مدت ۱۴ روز برنامه بچین");
    // 20 + 14 - 1 = 33 > 30, so the duration cannot fit the horizon.
    expect(result).toMatchObject({ kind: "clarification", reason: "beyond_horizon" });
    expect(scope("از ۱۰ روز دیگه به مدت ۱۴ روز برنامه بچین")).toMatchObject({ startAfterDays: 10, durationDays: 14 });
    expect(resolve("از ۱۰ روز دیگه به مدت ۱۴ روز برنامه بچین")).toBe(10);
  });

  it("keeps the offset at the exact horizon edge", () => {
    // 20 + 11 - 1 = 30, exactly the last allowed local day.
    expect(scope("از ۲۰ روز دیگه به مدت ۱۱ روز برنامه بچین")).toMatchObject({ startAfterDays: 20, durationDays: 11 });
    // 30 + 1 - 1 = 30 is allowed; asking for two days is not.
    expect(resolve("از ۳۰ روز دیگه به مدت ۱ روز برنامه بچین")).toBe(30);
    expect(resolve("از ۳۰ روز دیگه به مدت ۲ روز برنامه بچین")).toBe("clarify");
  });

  it("never mistakes an hour count for a day offset", () => {
    expect(resolve("فردا صبح یک ساعت برای پروژه وقت بذار")).toBe(1);
    expect(scope("فردا صبح یک ساعت برای پروژه وقت بذار").durationDays).toBeUndefined();
  });

  it("distinguishes a past source date from a past start date", () => {
    expect(resolve("کارهای دیروزمو از فردا بچین")).toBe(1);
    expect(resolve("از دیروز شروع کن")).toBe("clarify");
    expect(scope("از دیروز شروع کن")).toMatchObject({ kind: "clarification", reason: "date_in_past" });
  });
});
