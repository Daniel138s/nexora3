import { describe, expect, it } from "vitest";
import { layoutOverlappingIntervals, minutesToClock, snapMinutesToInterval, unionDurationMinutes } from "@/components/calendar/calendar-layout";

describe("calendar interval layout", () => {
  it("places overlapping events in separate columns and reclaims width after the overlap", () => {
    const result = layoutOverlappingIntervals([
      { id: "a", startMinutes: 9 * 60, endMinutes: 11 * 60 },
      { id: "b", startMinutes: 10 * 60, endMinutes: 12 * 60 },
      { id: "c", startMinutes: 12 * 60, endMinutes: 13 * 60 },
    ]);

    expect(result).toEqual([
      { id: "a", startMinutes: 540, endMinutes: 660, column: 0, columnCount: 2 },
      { id: "b", startMinutes: 600, endMinutes: 720, column: 1, columnCount: 2 },
      { id: "c", startMinutes: 720, endMinutes: 780, column: 0, columnCount: 1 },
    ]);
  });

  it("reuses a column when an earlier interval has ended", () => {
    const result = layoutOverlappingIntervals([
      { id: "long", startMinutes: 540, endMinutes: 780 },
      { id: "short-a", startMinutes: 600, endMinutes: 660 },
      { id: "short-b", startMinutes: 660, endMinutes: 720 },
    ]);

    expect(result.find((item) => item.id === "short-a")?.column).toBe(1);
    expect(result.find((item) => item.id === "short-b")?.column).toBe(1);
    expect(result.every((item) => item.columnCount === 2)).toBe(true);
  });

  it("snaps drop times to 15-minute increments and clamps to the visible day", () => {
    expect(snapMinutesToInterval(10 * 60 + 8)).toBe(10 * 60 + 15);
    expect(snapMinutesToInterval(10 * 60 + 7)).toBe(10 * 60);
    expect(snapMinutesToInterval(2, 15, 0, 23 * 60 + 45)).toBe(0);
    expect(snapMinutesToInterval(24 * 60, 15, 0, 23 * 60 + 45)).toBe(23 * 60 + 45);
    expect(minutesToClock(23 * 60 + 45)).toBe("23:45");
  });
});


describe("calendar duration summaries", () => {
  it("counts overlapping scheduled time only once", () => {
    expect(unionDurationMinutes([
      { id: "a", startMinutes: 9 * 60, endMinutes: 11 * 60 },
      { id: "b", startMinutes: 10 * 60, endMinutes: 12 * 60 },
      { id: "c", startMinutes: 13 * 60, endMinutes: 14 * 60 },
    ])).toBe(240);
  });

  it("returns zero for an empty or invalid interval set", () => {
    expect(unionDurationMinutes([])).toBe(0);
    expect(unionDurationMinutes([{ id: "invalid", startMinutes: 10, endMinutes: 10 }])).toBe(0);
  });
});
