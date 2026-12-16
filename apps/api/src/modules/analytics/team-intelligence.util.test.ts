import { describe, expect, it } from "vitest";
import { calculateCapacityHeadroom, recommendUnassignedTaskCandidates, summarizeTeamCapacity, type TeamCapacityCandidate } from "./team-intelligence.util.js";

const member = (id: string, overrides: Partial<TeamCapacityCandidate> = {}): TeamCapacityCandidate => ({
  user: { id, name: id }, role: "member", availableMinutesNext7Days: 1800, busyMinutesNext7Days: 300,
  unplannedTaskMinutes: 300, workloadPercent: 33, availabilityStatus: "available", ...overrides,
});

describe("team intelligence capacity reasoning", () => {
  it("calculates headroom without counting private or unshared availability", () => {
    expect(calculateCapacityHeadroom(member("a"))).toBe(1200);
    expect(calculateCapacityHeadroom(member("b", { availabilityStatus: "not_shared" }))).toBeNull();
  });

  it("ranks candidates by declared remaining capacity and excludes guests", () => {
    const result = recommendUnassignedTaskCandidates([
      { id: "t1", title: "Task", priority: "high", estimatedMinutes: 180, dueAt: null, projectId: null },
    ], [
      member("less", { availableMinutesNext7Days: 1000, busyMinutesNext7Days: 400, unplannedTaskMinutes: 300 }),
      member("more", { availableMinutesNext7Days: 2000, busyMinutesNext7Days: 200, unplannedTaskMinutes: 200 }),
      member("guest", { role: "guest" }),
    ]);
    expect(result[0]?.status).toBe("candidates_found");
    expect(result[0]?.candidates.map((candidate) => candidate.userId)).toEqual(["more", "less"]);
  });

  it("does not invent recommendations when an estimate or capacity is missing", () => {
    const result = recommendUnassignedTaskCandidates([
      { id: "t1", title: "No estimate", priority: "medium", estimatedMinutes: null, dueAt: null, projectId: null },
      { id: "t2", title: "Too large", priority: "urgent", estimatedMinutes: 3000, dueAt: null, projectId: null },
    ], [member("private", { availabilityStatus: "not_shared" })]);
    expect(result.map((item) => item.status)).toEqual(["no_capacity", "needs_estimate"]);
  });

  it("reports forecast confidence and imbalance without ranking individual performance", () => {
    const summary = summarizeTeamCapacity([
      member("a", { workloadPercent: 50 }),
      member("b", { workloadPercent: 90 }),
      member("c", { workloadPercent: null, availabilityStatus: "not_shared" }),
    ], 2, 240);
    expect(summary.workloadSpreadPercent).toBe(40);
    expect(summary.confidence).toBe("partial");
    expect(summary.unassignedOpenTasks).toBe(2);
    expect(summary.unmeasuredMembers).toBe(1);
  });
});
