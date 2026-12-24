import { describe, expect, it } from "vitest";
import { extractScheduleStartAfterDays, localScheduleDateAfter } from "../../src/modules/ai/chat/schedule-start-window.js";
import { proposeMyWorkScheduleSchema } from "../../src/modules/my-work/scheduling.schema.js";

describe("explicit schedule start window extraction", () => {
  const now = new Date("2026-11-02T03:00:00.000Z");

  it.each([
    ["Schedule the tasks starting tomorrow", 1],
    ["Start from the day after tomorrow", 2],
    ["Begin on 2026-11-05", 3],
    ["از فردا برنامه‌ریزی کن", 1],
    ["شروع از پس فردا", 2],
    ["از 2026-11-05 شروع کن", 3],
    ["Start today", 0],
  ])("extracts explicit start from %s", (text, expected) => {
    expect(extractScheduleStartAfterDays(text, now, "Asia/Tehran")).toBe(expected);
  });

  it("does not invent a start date when none was stated or accept past dates", () => {
    expect(extractScheduleStartAfterDays("Please schedule these tasks", now, "Asia/Tehran")).toBeNull();
    expect(extractScheduleStartAfterDays("Start on 2026-11-01", now, "Asia/Tehran")).toBeNull();
  });

  it("uses the user's local calendar date rather than UTC date boundaries", () => {
    expect(localScheduleDateAfter(now, "Asia/Tehran", 1)).toBe("2026-11-03");
  });

  it("validates the bounded start offset accepted by schedule proposals", () => {
    expect(proposeMyWorkScheduleSchema.parse({ horizonDays: 14, startAfterDays: 1, dailyCapacityMinutes: 120 })).toMatchObject({ startAfterDays: 1, dailyCapacityMinutes: 120 });
    expect(proposeMyWorkScheduleSchema.safeParse({ horizonDays: 14, startAfterDays: 31 }).success).toBe(false);
    expect(proposeMyWorkScheduleSchema.safeParse({ horizonDays: 14, dailyCapacityMinutes: 1441 }).success).toBe(false);
  });
});
