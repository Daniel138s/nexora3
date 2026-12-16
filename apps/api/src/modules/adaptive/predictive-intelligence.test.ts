import { describe, expect, it } from "vitest";
import { buildPredictiveIntelligence } from "./predictive-intelligence.js";

const now = new Date("2026-11-05T09:00:00.000Z");

describe("buildPredictiveIntelligence", () => {
  it("flags overdue tasks without claiming a probability", () => {
    const result = buildPredictiveIntelligence({ now, tasks: [{ id: "t1", title: "Submit report", priority: "high", status: "todo", dueAt: new Date("2026-11-04T12:00:00Z"), estimatedMinutes: 60 }], blocks: [] });
    expect(result.signals[0]?.code).toBe("overdue_task");
    expect(result.signals[0]?.severity).toBe("high");
    expect(result.safeguards.heuristicScoresAreNotProbabilities).toBe(true);
    expect(result.safeguards.noAutomaticChanges).toBe(true);
  });

  it("accepts urgent tasks and gives them the strongest overdue score", () => {
    const result = buildPredictiveIntelligence({ now, tasks: [{ id: "urgent-1", title: "Critical delivery", priority: "urgent", status: "todo", dueAt: new Date("2026-11-04T12:00:00Z"), estimatedMinutes: 45 }], blocks: [] });
    expect(result.signals[0]).toMatchObject({ code: "overdue_task", score: 100, severity: "high" });
  });

  it("flags a near deadline without a planned block", () => {
    const result = buildPredictiveIntelligence({ now, tasks: [{ id: "t2", title: "Prepare slides", priority: "medium", status: "in_progress", dueAt: new Date("2026-11-05T20:00:00Z"), estimatedMinutes: 90 }], blocks: [] });
    expect(result.signals.some((signal) => signal.code === "deadline_at_risk")).toBe(true);
  });

  it("does not flag a task already linked to a planned block", () => {
    const result = buildPredictiveIntelligence({ now, tasks: [{ id: "t3", title: "Study", priority: "low", status: "todo", dueAt: new Date("2026-11-05T20:00:00Z"), estimatedMinutes: 60 }], blocks: [{ id: "b1", taskId: "t3", title: "Study", startsAt: new Date("2026-11-05T10:00:00Z"), endsAt: new Date("2026-11-05T11:00:00Z"), status: "planned" }] });
    expect(result.signals.some((signal) => signal.code === "deadline_at_risk")).toBe(false);
  });

  it("detects dense days and ignores cancelled blocks", () => {
    const result = buildPredictiveIntelligence({ now, tasks: [], blocks: [
      { id: "b1", taskId: null, title: "Work 1", startsAt: new Date("2026-11-06T08:00:00Z"), endsAt: new Date("2026-11-06T13:00:00Z"), status: "planned" },
      { id: "b2", taskId: null, title: "Work 2", startsAt: new Date("2026-11-06T14:00:00Z"), endsAt: new Date("2026-11-06T18:00:00Z"), status: "planned" },
      { id: "b3", taskId: null, title: "Cancelled", startsAt: new Date("2026-11-06T19:00:00Z"), endsAt: new Date("2026-11-06T23:00:00Z"), status: "cancelled" },
    ] });
    expect(result.signals.some((signal) => signal.code === "daily_overload")).toBe(true);
    expect(result.summary.plannedBlocksAnalyzed).toBe(2);
  });

  it("reports insufficient evidence safely", () => {
    const result = buildPredictiveIntelligence({ now, tasks: [], blocks: [] });
    expect(result.confidence).toBe("low");
    expect(result.signals).toEqual([]);
  });
});
