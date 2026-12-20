import { describe, expect, it } from "vitest";
import { localDate, planningHorizonEnd, toLocalIsoDate } from "../../src/common/utils/time.js";
import { planSchedule, type PlannerInput } from "../../src/modules/schedule/planner.js";
import { scheduleReplanHorizon } from "../../src/modules/schedule/schedule-replan-time.js";

const timezone = "Asia/Tehran";
const now = new Date("2026-12-19T12:00:00+03:30");
const availability = Array.from({ length: 7 }, (_, weekday) => ({ weekday, start: "09:00", end: "17:00" }));

function localInstant(value: string): Date {
  return new Date(`${value}+03:30`);
}

function occurrence(date: string) {
  const nextDate = new Date(`${date}T12:00:00Z`);
  nextDate.setUTCDate(nextDate.getUTCDate() + 1);
  const next = nextDate.toISOString().slice(0, 10);
  return {
    id: `occurrence:${date}`,
    title: `Occurrence ${date}`,
    priority: "medium" as const,
    startAt: localInstant(`${date}T00:00:00`),
    dueAt: localInstant(`${next}T00:00:00`),
    estimatedMinutes: 60,
    splitAllowed: false,
  };
}

function weeklyInput(): PlannerInput {
  const blockedDates = ["2026-12-21", "2026-12-22", "2026-12-23"];
  return {
    now,
    timezone,
    availability,
    tasks: Array.from({ length: 7 }, (_, index) => occurrence(`2026-12-${String(20 + index).padStart(2, "0")}`)),
    busy: blockedDates.map((date) => ({
      start: localInstant(`${date}T09:00:00`),
      end: localInstant(`${date}T17:00:00`),
    })),
    horizonDays: 7,
    maxDailyMinutes: 60,
    bufferMinutes: 0,
  };
}

describe("unified scheduling contract characterization", () => {
  it("plans seven independent local daily occurrences without collapsing demand into one splittable task", () => {
    const input = weeklyInput();
    const full = planSchedule({ ...input, busy: [] });
    const fullDates = [...new Set(full.blocks.map((block) => toLocalIsoDate(block.startsAt, timezone)))].sort();
    const fullMinutes = full.blocks.reduce((sum, block) => sum + (block.endsAt.getTime() - block.startsAt.getTime()) / 60_000, 0);
    expect(fullDates).toEqual(["2026-12-20", "2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26"]);
    expect(fullDates).toHaveLength(7);
    expect(fullMinutes).toBe(420);

    const result = planSchedule(input);
    const scheduledDates = [...new Set(result.blocks.map((block) => toLocalIsoDate(block.startsAt, timezone)))].sort();
    const scheduledMinutes = result.blocks.reduce((sum, block) => sum + (block.endsAt.getTime() - block.startsAt.getTime()) / 60_000, 0);
    expect(scheduledDates).toEqual(["2026-12-20", "2026-12-24", "2026-12-25", "2026-12-26"]);
    expect(scheduledDates).toHaveLength(4);
    expect(scheduledMinutes).toBe(240);
    expect(result.unscheduled).toHaveLength(3);
    expect(result.unscheduled.every((item) => item.reason.length > 0)).toBe(true);
    expect(result.blocks.every((block) => toLocalIsoDate(block.startsAt, timezone) <= "2026-12-26")).toBe(true);
  });

  it("keeps the end-exclusive horizon on a local calendar boundary across New York DST", () => {
    const beforeSpringForward = new Date("2026-03-07T12:00:00-05:00");
    const springHorizon = scheduleReplanHorizon(beforeSpringForward, "America/New_York", []);
    expect(springHorizon.horizonDays).toBe(14);
    expect(springHorizon.horizonEnd.toISOString()).toBe(planningHorizonEnd(beforeSpringForward, "America/New_York", 14).toISOString());
    expect(localDate(springHorizon.horizonEnd, "America/New_York")).toMatchObject({ year: 2026, month: 3, day: 22 });
    const springScoped = scheduleReplanHorizon(beforeSpringForward, "America/New_York", [new Date("2026-03-15T23:59:00-04:00")]);
    expect(springScoped.horizonDays).toBe(8);
    expect(localDate(springScoped.horizonEnd, "America/New_York")).toMatchObject({ year: 2026, month: 3, day: 16 });

    const beforeFallBack = new Date("2026-10-31T12:00:00-04:00");
    const fallHorizon = scheduleReplanHorizon(beforeFallBack, "America/New_York", []);
    expect(localDate(fallHorizon.horizonEnd, "America/New_York")).toMatchObject({ year: 2026, month: 11, day: 15 });
    const fallScoped = scheduleReplanHorizon(beforeFallBack, "America/New_York", [new Date("2026-11-08T23:59:00-05:00")]);
    expect(fallScoped.horizonDays).toBe(8);
    expect(localDate(fallScoped.horizonEnd, "America/New_York")).toMatchObject({ year: 2026, month: 11, day: 9 });
  });

  it("rejects duplicate task identities rather than silently collapsing workload", () => {
    const input = weeklyInput();
    input.tasks = [input.tasks[0]!, { ...input.tasks[1]!, id: input.tasks[0]!.id }];
    expect(() => planSchedule(input)).toThrow(/duplicate task id/iu);
  });

  it("rejects negative or non-finite estimates; null remains the unknown-estimate representation", () => {
    const input = weeklyInput();
    input.tasks = [{ ...input.tasks[0]!, estimatedMinutes: -1 }];
    expect(() => planSchedule(input)).toThrow(/invalid estimate/iu);
    input.tasks = [{ ...input.tasks[0]!, estimatedMinutes: Number.NaN }];
    expect(() => planSchedule(input)).toThrow(/invalid estimate/iu);
    input.tasks = [{ ...input.tasks[0]!, estimatedMinutes: null }];
    expect(() => planSchedule(input).taskDecisions[0]?.planningEstimateMinutes).not.toThrow();
  });

  it("rejects duplicate preserved-block IDs before change matching can become ambiguous", () => {
    const input = weeklyInput();
    const block = {
      id: "same-block",
      taskId: input.tasks[0]!.id,
      title: "Preserved block",
      startsAt: localInstant("2026-12-20T15:00:00"),
      endsAt: localInstant("2026-12-20T16:00:00"),
      lockedByUser: true,
      createdByAI: false,
    };
    input.replanning = { existingBlocks: [block, { ...block }], frozenWindowMinutes: 0 };
    expect(() => planSchedule(input)).toThrow(/duplicate block id/iu);
  });

  it("reconciles deterministic generated workloads and retains stable output (seed 421337)", () => {
    let state = 421337;
    const random = () => {
      state = (state * 48271) % 2_147_483_647;
      return state / 2_147_483_647;
    };
    const weekdays = [1, 2, 3, 4, 5].map((weekday) => ({ weekday, start: "09:00", end: "17:00" }));
    const priority = ["low", "medium", "high", "urgent"] as const;
    for (let caseIndex = 0; caseIndex < 30; caseIndex += 1) {
      const tasks = Array.from({ length: 12 }, (_, index) => ({
        id: `seed-421337-case-${caseIndex}-task-${index}`,
        title: `Generated ${index}`,
        priority: priority[Math.floor(random() * priority.length)]!,
        dueAt: null,
        estimatedMinutes: 30 + Math.floor(random() * 91),
        splitAllowed: random() > 0.15,
      }));
      const busy = Array.from({ length: 4 }, (_, index) => {
        const day = 2 + index;
        const startHour = 9 + Math.floor(random() * 5);
        const duration = 30 + Math.floor(random() * 61);
        const start = new Date(`2026-11-${String(day).padStart(2, "0")}T${String(startHour).padStart(2, "0")}:00:00Z`);
        return { start, end: new Date(start.getTime() + duration * 60_000) };
      });
      const input: PlannerInput = {
        now: new Date("2026-11-02T06:00:00.000Z"),
        timezone: "UTC",
        availability: weekdays,
        tasks,
        busy,
        horizonDays: 6,
        maxDailyMinutes: 360,
        bufferMinutes: 10,
        maxBlockMinutes: 120,
        minChunkMinutes: 25,
      };
      try {
        const result = planSchedule(input);
        const replay = planSchedule(input);
        expect(replay.blocks).toEqual(result.blocks);
        const unscheduled = new Set(result.unscheduled.map((item) => item.taskId));
        for (const task of tasks) {
          const allocated = result.blocks.filter((block) => block.taskId === task.id)
            .reduce((minutes, block) => minutes + (block.endsAt.getTime() - block.startsAt.getTime()) / 60_000, 0);
          expect(allocated).toBe(unscheduled.has(task.id) ? 0 : task.estimatedMinutes);
        }
        const ordered = [...result.blocks].sort((left, right) => left.startsAt.getTime() - right.startsAt.getTime());
        for (let index = 1; index < ordered.length; index += 1) {
          expect(ordered[index]!.startsAt.getTime()).toBeGreaterThanOrEqual(ordered[index - 1]!.endsAt.getTime() + 10 * 60_000);
        }
        expect(result.days.every((day) => day.committedMinutes + day.scheduledMinutes <= day.maxDailyMinutes)).toBe(true);
      } catch (error) {
        throw new Error(`Generated scheduling invariant failed with seed=421337 case=${caseIndex}`, { cause: error });
      }
    }
  });
});
