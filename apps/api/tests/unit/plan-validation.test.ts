import { describe, expect, it } from "vitest";
import { validateGoalPlan, validateReplan } from "../../src/modules/ai/plan-validation.js";
import type { GoalPlan } from "../../src/modules/ai/ai.schema.js";

const plan = (over: Partial<GoalPlan> = {}): GoalPlan => ({
  title: "Goal",
  successCriteria: "Done",
  deadline: "2026-12-31",
  assumptions: [],
  uncertainties: [],
  keyResults: [{ title: "Outcome", unit: "%", direction: "increase", startValue: 0, currentValue: 0, targetValue: 100, weight: 1 }],
  milestones: [
    {
      title: "M1",
      dueDate: "2026-11-30",
      tasks: [{ title: "T1", estimatedMinutes: 60, priority: "medium" }],
    },
    {
      title: "M2",
      dueDate: "2026-12-31",
      tasks: [{ title: "T2", estimatedMinutes: 60, priority: "medium", dueDate: "2026-12-20" }],
    },
  ],
  ...over,
});

const ctx = { today: "2026-11-01", weeklyCapacityMinutes: 600 };

describe("validateGoalPlan", () => {
  it("accepts a coherent plan", () => {
    expect(validateGoalPlan(plan(), ctx)).toEqual({ errors: [], warnings: [] });
  });

  it("warns when no measurable Key Results are provided", () => {
    expect(validateGoalPlan(plan({ keyResults: [] }), ctx).warnings[0]).toMatch(/no measurable Key Results/);
  });

  it("rejects milestones after the deadline or out of order", () => {
    const bad = plan({
      milestones: [
        { title: "A", dueDate: "2027-02-01", tasks: [{ title: "t", estimatedMinutes: 10, priority: "low" }] },
        { title: "B", dueDate: "2026-11-15", tasks: [{ title: "t", estimatedMinutes: 10, priority: "low" }] },
      ],
    });
    const { errors } = validateGoalPlan(bad, ctx);
    expect(errors.some((e) => /after the goal deadline/.test(e))).toBe(true);
    expect(errors.some((e) => /before the previous milestone/.test(e))).toBe(true);
  });

  it("rejects dates in the past", () => {
    expect(validateGoalPlan(plan({ deadline: "2026-10-01" }), ctx).errors.length).toBeGreaterThan(0);
  });

  it("warns when the workload exceeds the available time", () => {
    const heavy = plan({
      milestones: [
        {
          title: "M",
          dueDate: "2026-11-10",
          tasks: Array.from({ length: 15 }, (_, i) => ({
            title: `T${i}`,
            estimatedMinutes: 600,
            priority: "medium" as const,
          })),
        },
      ],
      deadline: "2026-11-10",
    });
    expect(validateGoalPlan(heavy, ctx).warnings[0]).toMatch(/usable hours/);
  });
});

describe("validateReplan", () => {
  const replan = (taskId: string, date: string) => ({
    summary: "s",
    assumptions: [],
    adjustments: [{ taskId, newDueDate: date, reason: "r" }],
  });
  const context = { today: "2026-11-01", deadline: "2026-12-01", openTaskIds: new Set(["t1"]) };

  it("accepts valid adjustments", () => {
    expect(validateReplan(replan("t1", "2026-11-20"), context).errors).toEqual([]);
  });

  it("rejects unknown tasks and out-of-range dates", () => {
    expect(validateReplan(replan("zzz", "2026-11-20"), context).errors).toHaveLength(1);
    expect(validateReplan(replan("t1", "2027-01-01"), context).errors).toHaveLength(1);
    expect(validateReplan(replan("t1", "2026-10-01"), context).errors).toHaveLength(1);
  });
});
