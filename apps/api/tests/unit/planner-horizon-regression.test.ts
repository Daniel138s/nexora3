import { describe, expect, it } from "vitest";
import { localDate, planningHorizonEnd, toLocalIsoDate } from "../../src/common/utils/time.js";
import { planSchedule } from "../../src/modules/schedule/planner.js";
import { proposeScheduleSchema } from "../../src/modules/schedule/schedule.schema.js";

describe("scheduler local-calendar horizon boundaries", () => {
  it("uses the next local midnight for a today-only horizon in Tehran", () => {
    const now = new Date("2026-12-19T08:30:00.000Z");
    const end = planningHorizonEnd(now, "Asia/Tehran", 0);
    expect(end.toISOString()).toBe("2026-12-19T20:30:00.000Z");
    expect(localDate(end, "Asia/Tehran")).toMatchObject({ year: 2026, month: 12, day: 20 });
    expect(proposeScheduleSchema.safeParse({ horizonDays: 0 }).success).toBe(false);
  });

  it("places tomorrow-morning work on the correct local date without moving it into today", () => {
    const now = new Date("2026-12-19T08:30:00.000Z");
    const result = planSchedule({
      now,
      timezone: "Asia/Tehran",
      availability: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: "08:00", end: "10:00" })),
      tasks: [{ id: "tomorrow-task", title: "Tomorrow task", priority: "high", estimatedMinutes: 60, dueAt: new Date("2026-12-20T20:29:59.999Z") }],
      busy: [],
      horizonDays: 1,
      maxDailyMinutes: 60,
      bufferMinutes: 0,
    });
    expect(result.blocks).toHaveLength(1);
    expect(toLocalIsoDate(result.blocks[0]!.startsAt, "Asia/Tehran")).toBe("2026-12-20");
    expect(result.blocks[0]!.startsAt.toISOString()).toBe("2026-12-20T04:30:00.000Z");
  });

  it.each([
    { now: new Date("2026-01-31T12:00:00.000Z"), timezone: "UTC", expectedEndDate: "2026-02-01" },
    { now: new Date("2026-12-31T12:00:00.000Z"), timezone: "UTC", expectedEndDate: "2027-01-01" },
  ])("crosses month/year boundaries by local calendar date", ({ now, timezone, expectedEndDate }) => {
    const end = planningHorizonEnd(now, timezone, 0);
    expect(toLocalIsoDate(end, timezone)).toBe(expectedEndDate);
  });

  it.each([
    { now: new Date("2026-03-07T17:00:00.000Z"), expectedEnd: "2026-03-09T04:00:00.000Z", expectedDate: "2026-03-09" },
    { now: new Date("2026-10-31T16:00:00.000Z"), expectedEnd: "2026-11-02T05:00:00.000Z", expectedDate: "2026-11-02" },
  ])("ends at local midnight across DST changes without fixed-24-hour drift", ({ now, expectedEnd, expectedDate }) => {
    const end = planningHorizonEnd(now, "America/New_York", 1);
    expect(end.toISOString()).toBe(expectedEnd);
    expect(toLocalIsoDate(end, "America/New_York")).toBe(expectedDate);
  });

  it("keeps a cross-midnight busy interval out of every proposed local-day allocation", () => {
    const now = new Date("2026-12-19T12:00:00.000Z");
    const busy = { start: new Date("2026-12-20T23:30:00.000Z"), end: new Date("2026-12-21T00:30:00.000Z") };
    const result = planSchedule({
      now,
      timezone: "UTC",
      availability: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: "23:00", end: "23:59" })),
      tasks: [{ id: "cross-midnight", title: "Cross-midnight task", priority: "high", estimatedMinutes: 60, dueAt: new Date("2026-12-21T23:59:00.000Z") }],
      busy: [busy],
      horizonDays: 2,
      earliestStartAt: new Date("2026-12-20T00:00:00.000Z"),
      maxDailyMinutes: 180,
      bufferMinutes: 0,
    });
    expect(result.blocks.length).toBeGreaterThan(0);
    expect(result.blocks.every((block) => block.startsAt >= busy.end || block.endsAt <= busy.start)).toBe(true);
  });

  it("matches the public maximum horizon and refuses values beyond the current API contract", () => {
    expect(proposeScheduleSchema.safeParse({ horizonDays: 30 }).success).toBe(true);
    expect(proposeScheduleSchema.safeParse({ horizonDays: 31 }).success).toBe(false);
    expect(() => planningHorizonEnd(new Date("2026-12-19T08:30:00.000Z"), "Asia/Tehran", 366)).toThrow(RangeError);
  });
});
