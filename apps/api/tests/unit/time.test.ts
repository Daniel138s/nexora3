import { describe, expect, it } from "vitest";
import {
  addDays,
  endOfLocalDay,
  isValidTimezone,
  localDate,
  moveLocalTimeRangeToDate,
  toLocalIsoDate,
  toLocalIsoDateTime,
  zonedTimeToUtc,
} from "../../src/common/utils/time.js";

describe("time utils", () => {
  it("validates IANA timezones", () => {
    expect(isValidTimezone("Asia/Tehran")).toBe(true);
    expect(isValidTimezone("Mars/Olympus")).toBe(false);
  });

  it("converts Tehran wall time (UTC+03:30) to UTC", () => {
    const utc = zonedTimeToUtc({ year: 2026, month: 11, day: 2, hour: 9, minute: 0 }, "Asia/Tehran");
    expect(utc.toISOString()).toBe("2026-11-02T05:30:00.000Z");
  });

  it("handles daylight saving time", () => {
    const summer = zonedTimeToUtc({ year: 2026, month: 7, day: 1, hour: 12 }, "America/New_York");
    const winter = zonedTimeToUtc({ year: 2026, month: 1, day: 15, hour: 12 }, "America/New_York");
    expect(summer.toISOString()).toBe("2026-07-01T16:00:00.000Z");
    expect(winter.toISOString()).toBe("2026-01-15T17:00:00.000Z");
  });

  it("finds the local calendar date across the UTC day boundary", () => {
    const instant = new Date("2026-11-02T22:00:00Z"); // 01:30 next day in Tehran
    expect(toLocalIsoDate(instant, "Asia/Tehran")).toBe("2026-11-03");
    expect(localDate(instant, "Asia/Tehran").weekday).toBe(2); // Tuesday
  });

  it("formats current local date and time in the user's IANA timezone", () => {
    const instant = new Date("2026-12-05T17:30:00.000Z");
    expect(toLocalIsoDateTime(instant, "Europe/Paris")).toBe("2026-12-05T18:30");
    expect(toLocalIsoDateTime(instant, "Asia/Tehran")).toBe("2026-12-05T21:00");
  });

  it("moves a local calendar time range to a new date without changing its wall-clock time", () => {
    const moved = moveLocalTimeRangeToDate(
      new Date("2026-12-06T17:30:00.000Z"),
      new Date("2026-12-06T18:30:00.000Z"),
      "2026-12-07",
      "Asia/Tehran",
    );
    expect(moved.startsAt.toISOString()).toBe("2026-12-07T17:30:00.000Z");
    expect(moved.endsAt.toISOString()).toBe("2026-12-07T18:30:00.000Z");
    expect(toLocalIsoDateTime(moved.startsAt, "Asia/Tehran")).toBe("2026-12-07T21:00");
    expect(toLocalIsoDateTime(moved.endsAt, "Asia/Tehran")).toBe("2026-12-07T22:00");
  });

  it("preserves the local end-day offset for a block crossing midnight", () => {
    const moved = moveLocalTimeRangeToDate(
      new Date("2026-12-06T20:00:00.000Z"),
      new Date("2026-12-06T21:00:00.000Z"),
      "2026-12-07",
      "Asia/Tehran",
    );
    expect(toLocalIsoDateTime(moved.startsAt, "Asia/Tehran")).toBe("2026-12-07T23:30");
    expect(toLocalIsoDateTime(moved.endsAt, "Asia/Tehran")).toBe("2026-12-08T00:30");
  });

  it("adds calendar days across month ends", () => {
    expect(addDays({ year: 2026, month: 12, day: 31 }, 1)).toMatchObject({ year: 2027, month: 1, day: 1 });
  });

  it("computes the end of a local day in UTC", () => {
    expect(endOfLocalDay("2026-11-02", "Asia/Tehran").toISOString()).toBe("2026-11-02T20:29:00.000Z");
  });
});
