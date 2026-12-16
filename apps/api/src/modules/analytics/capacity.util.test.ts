import { describe, expect, it } from "vitest";
import { calculateAvailableMinutes, clipIntervalsToAvailability, mergeIntervalMinutes, summarizeTaskEffort } from "./capacity.util.js";

const WEEKDAY_AVAILABILITY = [1, 2, 3, 4, 5].map((weekday) => ({ weekday, start: "09:00", end: "17:00" }));

describe("team capacity calculations", () => {
  it("merges overlapping calendar commitments without double-counting", () => {
    const base = Date.parse("2026-12-07T09:00:00.000Z");
    expect(mergeIntervalMinutes([
      { start: base, end: base + 60 * 60_000 },
      { start: base + 30 * 60_000, end: base + 2 * 60 * 60_000 },
      { start: base + 3 * 60 * 60_000, end: base + 4 * 60 * 60_000 },
    ])).toBe(180);
  });

  it("respects a member's local availability and daily work cap", () => {
    const now = new Date("2026-12-07T08:00:00.000Z"); // Monday, 09:00 in Paris
    const weekEnd = new Date("2026-12-14T08:00:00.000Z");
    expect(calculateAvailableMinutes(now, weekEnd, "Europe/Paris", WEEKDAY_AVAILABILITY, 360)).toBe(1800);
  });

  it("returns zero when no availability windows are configured", () => {
    expect(calculateAvailableMinutes(new Date("2026-12-07T00:00:00Z"), new Date("2026-12-14T00:00:00Z"), "UTC", [], 360)).toBe(0);
  });
});


describe("calendar busy-time clipping", () => {
  it("counts only the part of external events inside local work availability", () => {
    const now = new Date("2026-12-07T07:00:00.000Z");
    const weekEnd = new Date("2026-12-08T07:00:00.000Z");
    const clipped = clipIntervalsToAvailability([
      { start: new Date("2026-12-07T06:00:00.000Z").getTime(), end: new Date("2026-12-07T18:00:00.000Z").getTime() },
    ], now, weekEnd, "Europe/Paris", [{ weekday: 1, start: "09:00", end: "17:00" }]);
    expect(clipped).toEqual([
      { start: new Date("2026-12-07T08:00:00.000Z").getTime(), end: new Date("2026-12-07T16:00:00.000Z").getTime() },
    ]);
    expect(mergeIntervalMinutes(clipped)).toBe(480);
  });

  it("does not count calendar events entirely outside configured work hours", () => {
    const now = new Date("2026-12-07T07:00:00.000Z");
    const weekEnd = new Date("2026-12-08T07:00:00.000Z");
    expect(clipIntervalsToAvailability([
      { start: new Date("2026-12-07T18:00:00.000Z").getTime(), end: new Date("2026-12-07T20:00:00.000Z").getTime() },
    ], now, weekEnd, "Europe/Paris", [{ weekday: 1, start: "09:00", end: "17:00" }])).toEqual([]);
  });
});

describe("team task effort accounting", () => {
  it("subtracts already planned task blocks from open task estimates", () => {
    const result = summarizeTaskEffort([
      { id: "task-a", assigneeId: "member-a", estimatedMinutes: 120 },
      { id: "task-b", assigneeId: "member-a", estimatedMinutes: 60 },
      { id: "task-c", assigneeId: "member-b", estimatedMinutes: null },
    ], new Map([["task-a", 90], ["task-b", 90]]));

    expect(result.get("member-a")).toEqual({ openTasks: 2, estimatedMinutes: 180, unplannedTaskMinutes: 30 });
    expect(result.get("member-b")).toEqual({ openTasks: 1, estimatedMinutes: 0, unplannedTaskMinutes: 0 });
  });

  it("does not produce negative remaining effort when planned time exceeds the estimate", () => {
    const result = summarizeTaskEffort([
      { id: "task-a", assigneeId: "member-a", estimatedMinutes: 45 },
    ], new Map([["task-a", 90]]));
    expect(result.get("member-a")?.unplannedTaskMinutes).toBe(0);
  });

  it("does not load tasks due beyond the member's next-seven-day horizon into this week's demand", () => {
    const horizon = new Date("2026-12-14T09:00:00.000Z");
    const result = summarizeTaskEffort([
      { id: "due-this-week", assigneeId: "member-a", estimatedMinutes: 90, dueAt: new Date("2026-12-10T12:00:00.000Z") },
      { id: "due-later", assigneeId: "member-a", estimatedMinutes: 180, dueAt: new Date("2026-12-20T12:00:00.000Z") },
    ], new Map(), new Map([["member-a", horizon]]), horizon);
    expect(result.get("member-a")).toEqual({ openTasks: 2, estimatedMinutes: 270, unplannedTaskMinutes: 90 });
  });

  it("keeps unassigned work separate from member capacity", () => {
    const result = summarizeTaskEffort([
      { id: "task-a", assigneeId: null, estimatedMinutes: 75 },
    ], new Map());
    expect(result.get(null)).toEqual({ openTasks: 1, estimatedMinutes: 75, unplannedTaskMinutes: 75 });
  });
});
