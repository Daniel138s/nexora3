import { describe, expect, it } from "vitest";
import { AppError } from "../../common/errors/app-error.js";
import { assertScheduleBlocksWithinPolicy, assertTaskDependenciesScheduledBefore, type SchedulePolicyContext } from "./schedule-policy.js";

const context: SchedulePolicyContext = {
  timezone: "Europe/Paris",
  availability: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, start: "09:00", end: "17:00" })),
  maxDailyWorkMinutes: 360,
  busy: [],
};
const now = new Date("2026-12-07T07:00:00.000Z"); // Monday, 08:00 in Paris

function expectAppError(action: () => void, code: string) {
  try {
    action();
    throw new Error("Expected AppError");
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe(code);
  }
}

describe("shared exact-time schedule policy", () => {
  it("rejects planned blocks that start in the past", () => {
    expectAppError(() => assertScheduleBlocksWithinPolicy([
      { startsAt: new Date("2026-12-07T06:00:00.000Z"), endsAt: new Date("2026-12-07T07:00:00.000Z") },
    ], context, now), "SCHEDULE_BLOCK_IN_PAST");
  });

  it("rejects overlaps between blocks in the same commit", () => {
    expectAppError(() => assertScheduleBlocksWithinPolicy([
      { startsAt: new Date("2026-12-07T08:00:00.000Z"), endsAt: new Date("2026-12-07T10:00:00.000Z") },
      { startsAt: new Date("2026-12-07T09:30:00.000Z"), endsAt: new Date("2026-12-07T11:00:00.000Z") },
    ], context, now), "SCHEDULE_CONFLICT");
  });

  it("rejects blocks outside the member's local availability", () => {
    expectAppError(() => assertScheduleBlocksWithinPolicy([
      { startsAt: new Date("2026-12-07T07:30:00.000Z"), endsAt: new Date("2026-12-07T08:30:00.000Z") },
    ], context, now), "SCHEDULE_OUTSIDE_AVAILABILITY");
  });

  it("allows an explicitly user-selected weekend block outside default availability", () => {
    expect(() => assertScheduleBlocksWithinPolicy([
      { startsAt: new Date("2026-12-13T11:00:00.000Z"), endsAt: new Date("2026-12-13T12:00:00.000Z") },
    ], context, now, { allowOutsideAvailability: true })).not.toThrow();
  });

  it("keeps the daily capacity limit when availability is explicitly overridden", () => {
    expectAppError(() => assertScheduleBlocksWithinPolicy([
      { startsAt: new Date("2026-12-13T08:00:00.000Z"), endsAt: new Date("2026-12-13T15:00:00.000Z") },
    ], context, now, { allowOutsideAvailability: true }), "DAILY_CAPACITY_EXCEEDED");
  });

  it("merges adjacent availability windows before validating a block", () => {
    const splitAvailability = {
      ...context,
      availability: [
        { weekday: 1, start: "09:00", end: "12:00" },
        { weekday: 1, start: "12:00", end: "17:00" },
      ],
    };
    expect(() => assertScheduleBlocksWithinPolicy([
      { startsAt: new Date("2026-12-07T10:00:00.000Z"), endsAt: new Date("2026-12-07T12:00:00.000Z") },
    ], splitAvailability, now)).not.toThrow();
  });

  it("counts calendar commitments and proposed work against one daily cap", () => {
    const withCommitment = {
      ...context,
      busy: [{ start: new Date("2026-12-07T08:00:00.000Z"), end: new Date("2026-12-07T10:00:00.000Z") }],
    };
    expectAppError(() => assertScheduleBlocksWithinPolicy([
      { startsAt: new Date("2026-12-07T10:00:00.000Z"), endsAt: new Date("2026-12-07T15:00:00.000Z") },
    ], withCommitment, now), "DAILY_CAPACITY_EXCEEDED");
  });

  it("unions overlapping busy intervals so a calendar duplicate is not double-counted", () => {
    const withDuplicateBusy = {
      ...context,
      busy: [
        { start: new Date("2026-12-07T08:00:00.000Z"), end: new Date("2026-12-07T10:00:00.000Z") },
        { start: new Date("2026-12-07T09:00:00.000Z"), end: new Date("2026-12-07T11:00:00.000Z") },
      ],
    };
    expect(() => assertScheduleBlocksWithinPolicy([
      { startsAt: new Date("2026-12-07T11:00:00.000Z"), endsAt: new Date("2026-12-07T14:00:00.000Z") },
    ], withDuplicateBusy, now)).not.toThrow();
  });

  it("does not treat midnight as earlier than a same-day availability end", () => {
    expectAppError(() => assertScheduleBlocksWithinPolicy([
      { startsAt: new Date("2026-12-07T22:00:00.000Z"), endsAt: new Date("2026-12-07T23:00:00.000Z") },
    ], { ...context, availability: [{ weekday: 1, start: "09:00", end: "23:59" }] }, now), "SCHEDULE_OUTSIDE_AVAILABILITY");
  });

  it("rejects an end time that exceeds the availability boundary by seconds", () => {
    expectAppError(() => assertScheduleBlocksWithinPolicy([
      { startsAt: new Date("2026-12-07T15:00:00.000Z"), endsAt: new Date("2026-12-07T16:00:30.000Z") },
    ], context, now), "SCHEDULE_OUTSIDE_AVAILABILITY");
  });

  it("rejects blocks that cross the user's local midnight", () => {
    expectAppError(() => assertScheduleBlocksWithinPolicy([
      { startsAt: new Date("2026-12-07T22:00:00.000Z"), endsAt: new Date("2026-12-07T23:30:00.000Z") },
    ], { ...context, availability: [{ weekday: 1, start: "23:00", end: "23:59" }] }, now), "BAD_REQUEST");
  });

  it("applies a stricter cap to lighter-load scenarios", () => {
    expectAppError(() => assertScheduleBlocksWithinPolicy([
      { startsAt: new Date("2026-12-07T08:00:00.000Z"), endsAt: new Date("2026-12-07T13:15:00.000Z") },
    ], context, now, { maxDailyMultiplier: 0.85 }), "DAILY_CAPACITY_EXCEEDED");
  });
});


describe("shared task dependency policy", () => {
  const tasks = [
    { id: "dependent", title: "Dependent", dependencies: [{ id: "prerequisite", title: "Prerequisite", status: "todo" }] },
    { id: "prerequisite", title: "Prerequisite", dependencies: [] },
  ];

  it("accepts a prerequisite already completed at the task level", () => {
    expect(() => assertTaskDependenciesScheduledBefore(
      [{ taskId: "dependent", startsAt: new Date("2026-12-07T10:00:00.000Z"), endsAt: new Date("2026-12-07T11:00:00.000Z") }],
      [{ id: "dependent", title: "Dependent", dependencies: [{ id: "prerequisite", title: "Prerequisite", status: "done" }] }],
      [],
    )).not.toThrow();
  });

  it("accepts a prerequisite block scheduled earlier in the same commit", () => {
    expect(() => assertTaskDependenciesScheduledBefore([
      { taskId: "prerequisite", startsAt: new Date("2026-12-07T08:00:00.000Z"), endsAt: new Date("2026-12-07T10:00:00.000Z") },
      { taskId: "dependent", startsAt: new Date("2026-12-07T10:00:00.000Z"), endsAt: new Date("2026-12-07T11:00:00.000Z") },
    ], tasks, [])).not.toThrow();
  });

  it("accepts an existing planned prerequisite that finishes first", () => {
    expect(() => assertTaskDependenciesScheduledBefore(
      [{ taskId: "dependent", startsAt: new Date("2026-12-07T10:00:00.000Z"), endsAt: new Date("2026-12-07T11:00:00.000Z") }],
      tasks,
      [{ taskId: "prerequisite", endsAt: new Date("2026-12-07T10:00:00.000Z") }],
    )).not.toThrow();
  });

  it("rejects an existing prerequisite block that finishes too late", () => {
    expectAppError(() => assertTaskDependenciesScheduledBefore(
      [{ taskId: "dependent", startsAt: new Date("2026-12-07T10:00:00.000Z"), endsAt: new Date("2026-12-07T11:00:00.000Z") }],
      tasks,
      [{ taskId: "prerequisite", endsAt: new Date("2026-12-07T10:30:00.000Z") }],
    ), "TASK_DEPENDENCY_BLOCKED");
  });

  it("rejects a dependent task without an earlier planned prerequisite", () => {
    expectAppError(() => assertTaskDependenciesScheduledBefore(
      [{ taskId: "dependent", startsAt: new Date("2026-12-07T10:00:00.000Z"), endsAt: new Date("2026-12-07T11:00:00.000Z") }],
      tasks,
      [],
    ), "TASK_DEPENDENCY_BLOCKED");
  });
});
