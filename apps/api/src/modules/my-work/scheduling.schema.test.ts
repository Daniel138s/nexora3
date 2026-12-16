import { describe, expect, it } from "vitest";
import { commitMyWorkScheduleSchema, proposeMyWorkRescheduleSchema, storedScheduleInputSchema } from "./scheduling.schema.js";

describe("commitMyWorkScheduleSchema", () => {
  it("accepts a unique subset of proposal block indexes", () => {
    expect(commitMyWorkScheduleSchema.safeParse({ scenarioId: "balanced", blockIndexes: [0, 2, 4] }).success).toBe(true);
  });

  it("rejects duplicate or empty block selections", () => {
    expect(commitMyWorkScheduleSchema.safeParse({ scenarioId: "balanced", blockIndexes: [1, 1] }).success).toBe(false);
    expect(commitMyWorkScheduleSchema.safeParse({ scenarioId: "balanced", blockIndexes: [] }).success).toBe(false);
  });

  it("rejects block indexes outside the supported plan size", () => {
    expect(commitMyWorkScheduleSchema.safeParse({ scenarioId: "balanced", blockIndexes: [200] }).success).toBe(false);
  });
});


describe("proposeMyWorkRescheduleSchema", () => {
  it("accepts bounded recovery context and a valid horizon", () => {
    expect(proposeMyWorkRescheduleSchema.safeParse({ horizonDays: 14, reason: "unexpected_work", notes: "Client escalation" }).success).toBe(true);
  });

  it("rejects duplicate task ids, unknown reasons and oversized notes", () => {
    expect(proposeMyWorkRescheduleSchema.safeParse({ horizonDays: 7, taskIds: ["00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000001"] }).success).toBe(false);
    expect(proposeMyWorkRescheduleSchema.safeParse({ horizonDays: 7, reason: "invented" }).success).toBe(false);
    expect(proposeMyWorkRescheduleSchema.safeParse({ horizonDays: 7, notes: "x".repeat(501) }).success).toBe(false);
  });
});

describe("storedScheduleInputSchema", () => {
  it("accepts a rescheduling proposal marker while remaining backward compatible", () => {
    const base = { horizonDays: 7, snapshotAt: "2026-12-04T09:00:00.000Z" };
    expect(storedScheduleInputSchema.safeParse(base).success).toBe(true);
    expect(storedScheduleInputSchema.safeParse({ ...base, mode: "reschedule", reason: "too_busy" }).success).toBe(true);
  });
});
