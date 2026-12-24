import { describe, expect, it } from "vitest";
import { plannerHorizonOffsetForCalendarDayCount } from "../../src/common/utils/time.js";
import { planSchedule, type PlannerTask } from "../../src/modules/schedule/planner.js";

const TZ = "Asia/Tehran";
// Monday 2026-11-02 06:30 in Tehran.
const NOW = new Date("2026-11-02T03:00:00Z");
const monMorning = [{ weekday: 1, start: "09:00", end: "12:00" }]; // 05:30Z-08:30Z

const task = (id: string, over: Partial<PlannerTask> = {}): PlannerTask => ({
  id,
  title: `Task ${id}`,
  priority: "medium",
  dueAt: null,
  estimatedMinutes: 60,
  ...over,
});

const iso = (d: Date) => d.toISOString();

describe("planSchedule", () => {
  it("does not place work before an explicitly requested local start date", () => {
    const result = planSchedule({
      now: NOW,
      timezone: TZ,
      availability: [
        { weekday: 1, start: "09:00", end: "12:00" },
        { weekday: 2, start: "09:00", end: "12:00" },
      ],
      tasks: [task("tomorrow-task")],
      busy: [],
      horizonDays: 1,
      earliestStartAt: new Date("2026-11-02T20:30:00.000Z"),
      bufferMinutes: 0,
    });

    expect(result.blocks).toHaveLength(1);
    expect(result.blocks[0]?.startsAt.toISOString()).toBe("2026-11-03T05:30:00.000Z");
  });

  it("treats adjacent busy and available intervals as half-open", () => {
    const result = planSchedule({
      now: NOW,
      timezone: TZ,
      availability: [{ weekday: 1, start: "10:00", end: "12:00" }],
      tasks: [task("after-commitment", { estimatedMinutes: 60 })],
      busy: [{ start: new Date("2026-11-02T05:30:00.000Z"), end: new Date("2026-11-02T06:30:00.000Z") }],
      horizonDays: 0,
      bufferMinutes: 0,
    });

    expect(result.blocks).toHaveLength(1);
    expect(result.blocks[0]?.startsAt.toISOString()).toBe("2026-11-02T06:30:00.000Z");
    expect(result.days[0]?.committedMinutes).toBe(60);
  });

  it("splits a cross-midnight commitment over local days and keeps the overlapping tail busy", () => {
    const result = planSchedule({
      now: NOW,
      timezone: TZ,
      availability: [{ weekday: 2, start: "00:00", end: "02:00" }],
      tasks: [task("after-midnight", { estimatedMinutes: 60 })],
      // Monday 23:30 through Tuesday 00:30 in Tehran.
      busy: [{ start: new Date("2026-11-02T20:00:00.000Z"), end: new Date("2026-11-02T21:00:00.000Z") }],
      horizonDays: 1,
      bufferMinutes: 0,
    });

    expect(result.days.map((day) => [day.date, day.committedMinutes])).toEqual([
      ["2026-11-02", 30],
      ["2026-11-03", 30],
    ]);
    expect(result.blocks).toHaveLength(1);
    expect(result.blocks[0]?.startsAt.toISOString()).toBe("2026-11-02T21:00:00.000Z");
    expect(result.blocks[0]?.endsAt.toISOString()).toBe("2026-11-02T22:00:00.000Z");
  });

  it("keeps a one-calendar-day next-actions window today-only while allowing tomorrow-due work today", () => {
    const result = planSchedule({
      now: NOW,
      timezone: TZ,
      availability: [
        { weekday: 1, start: "09:00", end: "12:00" },
        { weekday: 2, start: "09:00", end: "12:00" },
      ],
      tasks: [task("due-tomorrow", { dueAt: new Date("2026-11-03T20:00:00.000Z") })],
      busy: [],
      horizonDays: plannerHorizonOffsetForCalendarDayCount(1),
    });

    expect(result.days.map((day) => day.date)).toEqual(["2026-11-02"]);
    expect(result.blocks).toHaveLength(1);
    expect(result.blocks[0]?.taskId).toBe("due-tomorrow");
    expect(result.blocks[0]?.startsAt.toISOString().slice(0, 10)).toBe("2026-11-02");
  });

  it("preserves pinned and frozen existing blocks in re-planning mode", () => {
    const pinned = {
      id: "pinned-block",
      taskId: "pinned-task",
      title: "Pinned task",
      startsAt: new Date("2026-11-02T05:30:00.000Z"),
      endsAt: new Date("2026-11-02T06:30:00.000Z"),
      lockedByUser: true,
      createdByAI: true,
    };
    const frozen = {
      ...pinned,
      id: "frozen-block",
      taskId: "frozen-task",
      title: "Frozen task",
      startsAt: new Date("2026-11-02T06:30:00.000Z"),
      endsAt: new Date("2026-11-02T07:30:00.000Z"),
      lockedByUser: false,
      createdByAI: true,
    };
    const result = planSchedule({
      now: NOW,
      timezone: TZ,
      availability: monMorning,
      tasks: [task("pinned-task"), task("frozen-task")],
      busy: [],
      horizonDays: 0,
      bufferMinutes: 0,
      replanning: { existingBlocks: [pinned, frozen], frozenWindowMinutes: 180, useSlack: true },
    });

    expect(result.blocks.some((block) => block.taskId === pinned.taskId && block.startsAt.getTime() === pinned.startsAt.getTime() && block.endsAt.getTime() === pinned.endsAt.getTime())).toBe(true);
    expect(result.blocks.some((block) => block.taskId === frozen.taskId && block.startsAt.getTime() === frozen.startsAt.getTime() && block.endsAt.getTime() === frozen.endsAt.getTime())).toBe(true);
    expect(result.changeSet?.moved).toHaveLength(0);
    expect(result.changeSet?.removed).toHaveLength(0);
  });

  it("prefers existing AI block times and reports a bilingual move when a real conflict forces movement", () => {
    const existing = {
      id: "ai-block",
      taskId: "task-a",
      title: "Task task-a",
      startsAt: new Date("2026-11-02T05:30:00.000Z"),
      endsAt: new Date("2026-11-02T06:30:00.000Z"),
      lockedByUser: false,
      createdByAI: true,
    };
    const result = planSchedule({
      now: NOW,
      timezone: TZ,
      availability: monMorning,
      tasks: [task("task-a")],
      busy: [{ start: existing.startsAt, end: existing.endsAt }],
      horizonDays: 0,
      bufferMinutes: 0,
      replanning: { existingBlocks: [existing], useSlack: true, reason: { fa: "جلسهٔ جدید", en: "New meeting" } },
    });

    expect(result.changeSet?.moved).toHaveLength(1);
    expect(result.changeSet?.moved[0]).toMatchObject({ blockId: "ai-block", reason: { fa: "جلسهٔ جدید", en: "New meeting" } });
    expect(result.changeSet?.moved[0]?.toStart.toISOString()).toBe("2026-11-02T06:30:00.000Z");
  });

  it("allows soft deadlines to overflow while hard deadlines stay strict", () => {
    const dueAt = new Date("2026-11-02T06:00:00.000Z");
    const result = planSchedule({
      now: NOW,
      timezone: TZ,
      availability: monMorning,
      tasks: [
        task("soft", { dueAt, deadlineType: "soft", estimatedMinutes: 120 }),
        task("hard", { dueAt, deadlineType: "hard", estimatedMinutes: 60, priority: "urgent" }),
      ],
      busy: [],
      horizonDays: 0,
      bufferMinutes: 0,
      replanning: { existingBlocks: [], useSlack: true },
    });

    expect(result.blocks.some((block) => block.taskId === "soft" && block.endsAt > dueAt)).toBe(true);
    expect(result.unscheduled.some((item) => item.taskId === "hard")).toBe(true);
    expect(result.overflow[0]?.options.en).toContain("Move the deadline");
  });

  it("produces deterministic plans and never exceeds availability or the daily cap over generated scenarios", () => {
    for (let index = 1; index <= 12; index += 1) {
      const input = {
        now: NOW,
        timezone: TZ,
        availability: monMorning,
        tasks: Array.from({ length: index }, (_, taskIndex) => task(`p-${index}-${taskIndex}`, {
          estimatedMinutes: 30 + (taskIndex % 4) * 20,
          priority: taskIndex % 3 === 0 ? "urgent" as const : "medium" as const,
          dueAt: new Date(NOW.getTime() + (3 + taskIndex) * 60 * 60_000),
        })),
        busy: [],
        horizonDays: 0,
        maxDailyMinutes: 180,
        bufferMinutes: 0,
        replanning: { existingBlocks: [], useSlack: true },
      };
      const first = planSchedule(input);
      const second = planSchedule(input);
      expect(first.blocks.map((block) => [block.taskId, block.startsAt.getTime(), block.endsAt.getTime()])).toEqual(
        second.blocks.map((block) => [block.taskId, block.startsAt.getTime(), block.endsAt.getTime()]),
      );
      expect(first.blocks.every((block) => block.startsAt >= new Date("2026-11-02T05:30:00.000Z") && block.endsAt <= new Date("2026-11-02T08:30:00.000Z"))).toBe(true);
      expect(first.summary.committedMinutes + first.summary.scheduledMinutes).toBeLessThanOrEqual(first.summary.maxCapacityMinutes);
      expect(first.blocks.every((block) => {
        const taskInput = input.tasks.find((item) => item.id === block.taskId)!;
        return !taskInput.dueAt || taskInput.deadlineType === "soft" || block.endsAt <= taskInput.dueAt;
      })).toBe(true);
    }
  });

  it("places work inside availability converted from the user's timezone", () => {
    const result = planSchedule({ now: NOW, timezone: TZ, availability: monMorning, tasks: [task("a")], busy: [] });
    expect(result.blocks).toHaveLength(1);
    expect(iso(result.blocks[0]!.startsAt)).toBe("2026-11-02T05:30:00.000Z");
    expect(iso(result.blocks[0]!.endsAt)).toBe("2026-11-02T06:30:00.000Z");
  });

  it("orders by due date first, then priority", () => {
    const result = planSchedule({
      now: NOW,
      timezone: TZ,
      availability: monMorning,
      busy: [],
      tasks: [
        task("late-high", { priority: "high", dueAt: new Date("2026-11-09T00:00:00Z") }),
        task("early-low", { priority: "low", dueAt: new Date("2026-11-03T00:00:00Z") }),
      ],
    });
    expect(result.blocks.map((b) => b.taskId)).toEqual(["early-low", "late-high"]);
  });

  it("orders urgent work ahead of high-priority work with the same deadline", () => {
    const dueAt = new Date("2026-11-02T08:00:00Z");
    const result = planSchedule({
      now: NOW,
      timezone: TZ,
      availability: monMorning,
      busy: [],
      horizonDays: 0,
      tasks: [
        task("high", { priority: "high", dueAt, estimatedMinutes: 30 }),
        task("urgent", { priority: "urgent", dueAt, estimatedMinutes: 30 }),
      ],
    });
    expect(result.blocks.map((block) => block.taskId)).toEqual(["urgent", "high"]);
  });

  it("leaves a task unscheduled when it cannot finish before its due date", () => {
    const result = planSchedule({
      now: NOW,
      timezone: TZ,
      availability: monMorning,
      busy: [],
      tasks: [task("a", { dueAt: new Date("2026-11-02T05:45:00Z") })],
    });
    expect(result.blocks).toHaveLength(0);
    expect(result.unscheduled[0]?.reason).toMatch(/before the due date/);
  });

  it("avoids time that is already busy", () => {
    const result = planSchedule({
      now: NOW,
      timezone: TZ,
      availability: monMorning,
      tasks: [task("a")],
      busy: [{ start: new Date("2026-11-02T05:30:00Z"), end: new Date("2026-11-02T06:30:00Z") }],
    });
    expect(iso(result.blocks[0]!.startsAt)).toBe("2026-11-02T06:40:00.000Z");
  });

  it("splits a long task across days", () => {
    const result = planSchedule({
      now: NOW,
      timezone: TZ,
      availability: [
        { weekday: 1, start: "09:00", end: "10:00" },
        { weekday: 2, start: "09:00", end: "10:00" },
      ],
      tasks: [task("a", { estimatedMinutes: 90 })],
      busy: [],
    });
    const minutes = result.blocks.map((b) => (b.endsAt.getTime() - b.startsAt.getTime()) / 60000);
    expect(minutes).toEqual([60, 30]);
    expect(iso(result.blocks[1]!.startsAt)).toBe("2026-11-03T05:30:00.000Z");
  });

  it("starts at the next 5-minute mark when now is inside a window", () => {
    const result = planSchedule({
      now: new Date("2026-11-02T05:47:00Z"),
      timezone: TZ,
      availability: monMorning,
      tasks: [task("a", { estimatedMinutes: 30 })],
      busy: [],
    });
    expect(iso(result.blocks[0]!.startsAt)).toBe("2026-11-02T05:50:00.000Z");
  });

  it("warns and schedules nothing without availability", () => {
    const result = planSchedule({ now: NOW, timezone: TZ, availability: [], tasks: [task("a")], busy: [] });
    expect(result.blocks).toHaveLength(0);
    expect(result.unscheduled).toHaveLength(1);
    expect(result.warnings.join(" ")).toMatch(/availability/i);
  });

  it("assumes a default estimate and says so", () => {
    const result = planSchedule({
      now: NOW,
      timezone: TZ,
      availability: monMorning,
      tasks: [task("a", { estimatedMinutes: null })],
      busy: [],
    });
    expect(result.blocks).toHaveLength(1);
    expect(result.warnings.join(" ")).toMatch(/no estimate/);
    expect(result.taskDecisions[0]?.estimateEvidence).toEqual({
      source: "system_default",
      confidence: "low",
      sampleTasks: 0,
    });
  });

  it("marks an uncalibrated user estimate as low-confidence evidence", () => {
    const result = planSchedule({
      now: NOW,
      timezone: TZ,
      availability: monMorning,
      tasks: [task("user-estimate", { estimatedMinutes: 45 })],
      busy: [],
      horizonDays: 0,
    });

    expect(result.taskDecisions[0]?.estimateEvidence).toEqual({
      source: "user_estimate",
      confidence: "low",
      sampleTasks: 0,
    });
  });

  it.each([
    { samples: 3, confidence: "low" },
    { samples: 5, confidence: "medium" },
    { samples: 10, confidence: "high" },
  ] as const)("reports personal calibration evidence from $samples comparable tasks", ({ samples, confidence }) => {
    const result = planSchedule({
      now: NOW,
      timezone: TZ,
      availability: monMorning,
      tasks: [task("calibrated", { estimatedMinutes: 45, originalEstimatedMinutes: 45, estimateCalibrationSamples: samples })],
      busy: [],
      horizonDays: 0,
    });

    expect(result.taskDecisions[0]?.estimateEvidence).toEqual({
      source: "personal_calibration",
      confidence,
      sampleTasks: samples,
    });
  });

  it("keeps a buffer between planned blocks", () => {
    const result = planSchedule({
      now: NOW,
      timezone: TZ,
      availability: [{ weekday: 1, start: "09:00", end: "12:00" }],
      tasks: [task("a", { estimatedMinutes: 60 }), task("b", { estimatedMinutes: 60 })],
      busy: [],
    });
    expect(result.blocks).toHaveLength(2);
    expect(iso(result.blocks[0]!.endsAt)).toBe("2026-11-02T06:30:00.000Z");
    expect(iso(result.blocks[1]!.startsAt)).toBe("2026-11-02T06:40:00.000Z");
  });

  it("keeps a short early slot available for a smaller task when a longer task cannot fit there", () => {
    const result = planSchedule({
      now: NOW,
      timezone: TZ,
      availability: [
        { weekday: 1, start: "09:00", end: "09:20" },
        { weekday: 1, start: "10:00", end: "12:00" },
      ],
      tasks: [task("a", { estimatedMinutes: 60 }), task("b", { estimatedMinutes: 15 })],
      busy: [],
      horizonDays: 0,
    });
    expect(result.blocks).toHaveLength(2);
    expect(result.blocks[0]?.taskId).toBe("b");
    expect(iso(result.blocks[0]!.startsAt)).toBe("2026-11-02T05:30:00.000Z");
    expect(result.blocks[1]?.taskId).toBe("a");
    expect(iso(result.blocks[1]!.startsAt)).toBe("2026-11-02T06:30:00.000Z");
  });

  it("keeps chunks of the same task in chronological order", () => {
    const result = planSchedule({
      now: NOW,
      timezone: TZ,
      availability: [
        { weekday: 1, start: "09:00", end: "09:20" },
        { weekday: 1, start: "10:00", end: "13:00" },
      ],
      tasks: [task("a", { estimatedMinutes: 135 })],
      busy: [],
      horizonDays: 0,
    });
    expect(result.blocks).toHaveLength(2);
    expect(iso(result.blocks[0]!.startsAt)).toBe("2026-11-02T06:30:00.000Z");
    expect(iso(result.blocks[0]!.endsAt)).toBe("2026-11-02T08:30:00.000Z");
    expect(iso(result.blocks[1]!.startsAt)).toBe("2026-11-02T08:40:00.000Z");
  });

  it("does not overfill the daily work limit and keeps a task unscheduled atomically", () => {
    const result = planSchedule({
      now: NOW,
      timezone: TZ,
      availability: monMorning,
      tasks: [task("a", { estimatedMinutes: 90 })],
      busy: [],
      horizonDays: 0,
      maxDailyMinutes: 60,
    });
    expect(result.blocks).toHaveLength(0);
    expect(result.unscheduled[0]?.reason).toMatch(/daily work limit/i);
    expect(result.days[0]?.scheduledMinutes).toBe(0);
  });

  it("counts existing calendar commitments against daily capacity", () => {
    const result = planSchedule({
      now: NOW,
      timezone: TZ,
      availability: monMorning,
      tasks: [task("a", { estimatedMinutes: 90 })],
      busy: [{ start: new Date("2026-11-02T05:30:00Z"), end: new Date("2026-11-02T06:30:00Z") }],
      horizonDays: 0,
      maxDailyMinutes: 120,
    });
    expect(result.blocks).toHaveLength(0);
    expect(result.days[0]?.committedMinutes).toBe(60);
    expect(result.days[0]?.remainingCapacityMinutes).toBe(60);
    expect(result.unscheduled[0]?.reason).toMatch(/daily work limit/i);
  });

  it("reserves the buffer around existing calendar commitments", () => {
    const result = planSchedule({
      now: NOW,
      timezone: TZ,
      availability: [{ weekday: 1, start: "09:00", end: "12:00" }],
      tasks: [task("a", { estimatedMinutes: 45 })],
      busy: [{ start: new Date("2026-11-02T06:30:00Z"), end: new Date("2026-11-02T07:00:00Z") }],
      horizonDays: 0,
    });
    expect(result.blocks).toHaveLength(1);
    expect(iso(result.blocks[0]!.endsAt)).toBe("2026-11-02T06:15:00.000Z");
    expect(iso(result.blocks[0]!.startsAt)).toBe("2026-11-02T05:30:00.000Z");
  });

  it("returns an explainable capacity summary", () => {
    const result = planSchedule({
      now: NOW,
      timezone: TZ,
      availability: monMorning,
      tasks: [task("a", { estimatedMinutes: 60 })],
      busy: [],
      horizonDays: 0,
    });
    expect(result.summary).toMatchObject({
      tasksConsidered: 1,
      tasksScheduled: 1,
      blocksCreated: 1,
      unscheduledTasks: 0,
      scheduledMinutes: 60,
      maxCapacityMinutes: 360,
    });
    expect(result.days[0]).toMatchObject({
      date: "2026-11-02",
      freeWindowMinutes: 180,
      availableMinutes: 180,
      scheduledMinutes: 60,
      remainingCapacityMinutes: 110,
    });
  });

  it("moves high-demand work into a learned peak focus window", () => {
    const focusWindows = [
      { id: "morning" as const, label: "Morning", startHour: 6, endHour: 10, averageRating: 2, averageDistractions: 1, score: 35, sampleCount: 4 },
      { id: "midday" as const, label: "Late morning", startHour: 10, endHour: 14, averageRating: 4.8, averageDistractions: 0, score: 96, sampleCount: 5 },
      { id: "afternoon" as const, label: "Afternoon", startHour: 14, endHour: 18, averageRating: 3.5, averageDistractions: 1, score: 65, sampleCount: 3 },
      { id: "evening" as const, label: "Evening", startHour: 18, endHour: 22, averageRating: null, averageDistractions: null, score: null, sampleCount: 0 },
    ];
    const result = planSchedule({
      now: NOW,
      timezone: TZ,
      availability: [{ weekday: 1, start: "09:00", end: "18:00" }],
      tasks: [task("deep", { focusRequirement: "high", energyRequirement: "high" })],
      busy: [],
      horizonDays: 0,
      focusWindows,
    });
    expect(iso(result.blocks[0]!.startsAt)).toBe("2026-11-02T06:30:00.000Z");
  });

  it("treats unobserved time windows as neutral instead of penalizing them", () => {
    const focusWindows = [
      { id: "morning" as const, label: "Morning", startHour: 6, endHour: 10, averageRating: 2, averageDistractions: 1, score: 35, sampleCount: 4 },
      { id: "midday" as const, label: "Late morning", startHour: 10, endHour: 14, averageRating: null, averageDistractions: null, score: null, sampleCount: 0 },
      { id: "afternoon" as const, label: "Afternoon", startHour: 14, endHour: 18, averageRating: null, averageDistractions: null, score: null, sampleCount: 0 },
      { id: "evening" as const, label: "Evening", startHour: 18, endHour: 22, averageRating: null, averageDistractions: null, score: null, sampleCount: 0 },
    ];
    const result = planSchedule({
      now: NOW,
      timezone: TZ,
      availability: [{ weekday: 1, start: "09:00", end: "22:00" }],
      tasks: [task("deep", { focusRequirement: "high" })],
      busy: [],
      horizonDays: 0,
      focusWindows,
    });
    expect(iso(result.blocks[0]!.startsAt)).toBe("2026-11-02T06:30:00.000Z");
  });

  it("keeps low-demand work in a lower-scoring window when evidence is sufficient", () => {
    const focusWindows = [
      { id: "morning" as const, label: "Morning", startHour: 6, endHour: 10, averageRating: 2, averageDistractions: 1, score: 35, sampleCount: 4 },
      { id: "midday" as const, label: "Late morning", startHour: 10, endHour: 14, averageRating: 4.8, averageDistractions: 0, score: 96, sampleCount: 5 },
      { id: "afternoon" as const, label: "Afternoon", startHour: 14, endHour: 18, averageRating: 3.5, averageDistractions: 1, score: 65, sampleCount: 3 },
      { id: "evening" as const, label: "Evening", startHour: 18, endHour: 22, averageRating: null, averageDistractions: null, score: null, sampleCount: 0 },
    ];
    const result = planSchedule({
      now: NOW,
      timezone: TZ,
      availability: [{ weekday: 1, start: "09:00", end: "18:00" }],
      tasks: [task("light", { focusRequirement: "low", energyRequirement: "low" })],
      busy: [],
      horizonDays: 0,
      focusWindows,
    });
    expect(iso(result.blocks[0]!.startsAt)).toBe("2026-11-02T05:30:00.000Z");
  });

  it("does not schedule a task until its prerequisites are completed", () => {
    const result = planSchedule({
      now: NOW,
      timezone: TZ,
      availability: monMorning,
      tasks: [task("blocked", { blockedBy: ["Research", "Read docs"] })],
      busy: [],
      horizonDays: 0,
    });
    expect(result.blocks).toHaveLength(0);
    expect(result.unscheduled[0]?.reason).toContain("Research");
    expect(result.taskDecisions[0]?.blockedBy).toEqual(["Research", "Read docs"]);
  });

  it("keeps non-splittable work in one uninterrupted block", () => {
    const result = planSchedule({
      now: NOW,
      timezone: TZ,
      availability: [
        { weekday: 1, start: "09:00", end: "10:00" },
        { weekday: 1, start: "11:00", end: "12:00" },
      ],
      tasks: [task("single", { estimatedMinutes: 90, splitAllowed: false })],
      busy: [],
      horizonDays: 0,
    });
    expect(result.blocks).toHaveLength(0);
    expect(result.unscheduled[0]?.reason).toContain("one uninterrupted block");
  });

  it("does not schedule an overdue task", () => {
    const result = planSchedule({
      now: NOW,
      timezone: TZ,
      availability: monMorning,
      tasks: [task("a", { dueAt: new Date("2026-11-02T02:59:00Z") })],
      busy: [],
    });
    expect(result.blocks).toHaveLength(0);
    expect(result.unscheduled[0]?.reason).toMatch(/already passed/i);
  });

  it("does not schedule a task before its configured start date", () => {
    const result = planSchedule({
      now: NOW,
      timezone: TZ,
      availability: monMorning,
      tasks: [task("future-start", { startAt: new Date("2026-11-02T07:00:00Z"), dueAt: new Date("2026-11-02T08:00:00Z"), estimatedMinutes: 30 })],
      busy: [],
      horizonDays: 0,
    });
    expect(result.blocks).toHaveLength(1);
    expect(iso(result.blocks[0]!.startsAt)).toBe("2026-11-02T07:00:00.000Z");
  });

  it("schedules an unfinished prerequisite before its dependent task", () => {
    const result = planSchedule({
      now: NOW,
      timezone: TZ,
      availability: [{ weekday: 1, start: "09:00", end: "12:00" }],
      busy: [],
      horizonDays: 0,
      tasks: [
        task("report", {
          dueAt: new Date("2026-11-02T08:00:00Z"),
          dependencies: [{ id: "research", title: "Research", status: "todo" }],
        }),
        task("research", { estimatedMinutes: 60, dueAt: new Date("2026-11-02T10:00:00Z") }),
      ],
    });

    const research = result.blocks.filter((block) => block.taskId === "research");
    const report = result.blocks.filter((block) => block.taskId === "report");
    expect(research).toHaveLength(1);
    expect(report).toHaveLength(1);
    expect(report[0]!.startsAt.getTime()).toBeGreaterThanOrEqual(research[0]!.endsAt.getTime());
    expect(report[0]!.startsAt.toISOString()).toBe("2026-11-02T06:40:00.000Z");
    expect(result.unscheduled).toHaveLength(0);
  });

  it("does not schedule a dependent task when its unfinished prerequisite is outside the selected task set", () => {
    const result = planSchedule({
      now: NOW,
      timezone: TZ,
      availability: monMorning,
      busy: [],
      horizonDays: 0,
      tasks: [task("report", {
        dependencies: [{ id: "research", title: "Research", status: "in_progress" }],
      })],
    });

    expect(result.blocks).toHaveLength(0);
    expect(result.unscheduled[0]?.reason).toContain("Research");
  });

  it("leaves tasks with circular prerequisites unscheduled", () => {
    const result = planSchedule({
      now: NOW,
      timezone: TZ,
      availability: monMorning,
      busy: [],
      tasks: [
        task("a", { dependencies: [{ id: "b", title: "Task b", status: "todo" }] }),
        task("b", { dependencies: [{ id: "a", title: "Task a", status: "todo" }] }),
      ],
    });

    expect(result.blocks).toHaveLength(0);
    expect(result.unscheduled).toHaveLength(2);
    expect(result.unscheduled.every((item) => item.reason.includes("circular dependency"))).toBe(true);
  });

});
