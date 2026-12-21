import request from "supertest";
import { describe, expect, it } from "vitest";
import { prisma } from "../../src/infrastructure/prisma.js";
import { getTool } from "../../src/modules/ai/ai.tools.js";
import { createTaskSchema } from "../../src/modules/tasks/task.schema.js";
import { planSchedule } from "../../src/modules/schedule/planner.js";
import { addDays, localDate } from "../../src/common/utils/time.js";
import { API, app, bearer, signUp, useCleanDatabase } from "../helpers.js";

useCleanDatabase();

const isoDay = (offset: number) => {
  const date = addDays(localDate(new Date(), "UTC"), offset);
  return `${date.year}-${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}`;
};

/**
 * Deadline contract audit.
 *
 * The omitted-`deadlineType` default of `createTaskSchema` is inherited
 * behaviour from the baseline commit and is deliberately NOT re-changed here:
 * the owner has not authorized a third flip of that default. These tests pin the
 * parts that must never regress regardless of the default: explicit hard/soft
 * values survive every adapter, and a hard deadline is never violated.
 */
describe("explicit deadline types are preserved by every adapter", () => {
  it.each([
    ["hard", "hard"],
    ["soft", "soft"],
  ])("keeps an explicit %s deadline through create and edit", async (value, expected) => {
    const { token } = await signUp();
    const created = await request(app).post(`${API}/tasks`).set(bearer(token))
      .send({ title: `Explicit ${value}`, dueAt: `${isoDay(3)}T16:00:00.000Z`, deadlineType: value })
      .expect(201);
    expect((await prisma.task.findUniqueOrThrow({ where: { id: created.body.data.id } })).deadlineType).toBe(expected);

    await request(app).patch(`${API}/tasks/${created.body.data.id}`).set(bearer(token))
      .send({ dueAt: `${isoDay(4)}T16:00:00.000Z` })
      .expect(200);
    expect((await prisma.task.findUniqueOrThrow({ where: { id: created.body.data.id } })).deadlineType).toBe(expected);
  });

  it("documents the inherited omitted-default contract instead of silently changing it", () => {
    const parsed = createTaskSchema.parse({ title: "Omitted default", dueAt: "2026-12-31T12:00:00.000Z" });
    // Inherited behaviour at the baseline: an omitted deadlineType is `soft`,
    // matching the `Task.deadlineType` column default in schema.prisma. Whether
    // an API caller that supplies `dueAt` should default to `hard` is an open
    // product decision (see docs/ai-quality/backend-phase-2.2-hotfix.md).
    expect(parsed.deadlineType).toBe("soft");
  });

  it("keeps an explicit hard deadline through AI creation and approval", async () => {
    const { user } = await signUp();
    const workspace = await prisma.workspace.findFirstOrThrow({ where: { ownerId: user.id, type: "personal" } });
    const tool = getTool("create_task");
    expect(tool).toBeDefined();

    await tool!.execute(user.id, {
      title: "AI hard deadline",
      dueAt: new Date(`${isoDay(3)}T16:00:00.000Z`),
      deadlineType: "hard",
    }, workspace.id);

    const stored = await prisma.task.findFirstOrThrow({ where: { userId: user.id } });
    expect(stored.deadlineType).toBe("hard");
  });

  it("keeps the stored deadline type through an automatic replan pass", async () => {
    const { user } = await signUp();
    const workspace = await prisma.workspace.findFirstOrThrow({ where: { ownerId: user.id, type: "personal" } });
    const task = await prisma.task.create({
      data: {
        userId: user.id,
        workspaceId: workspace.id,
        title: "Hard deadline task",
        estimatedMinutes: 60,
        dueAt: new Date(`${isoDay(4)}T16:00:00.000Z`),
        deadlineType: "hard",
      },
    });
    const { proposeMyWorkSchedule } = await import("../../src/modules/my-work/scheduling.service.js");
    await proposeMyWorkSchedule(user.id, { horizonDays: 7, taskIds: [task.id] });
    expect((await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).deadlineType).toBe("hard");
  });

  it("rejects an approved proposal that would end after a newly tightened hard deadline", async () => {
    const { token, user } = await signUp();
    await request(app).patch(`${API}/users/me/preferences`).set(bearer(token)).send({
      availability: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: "08:00", end: "18:00" })),
      maxDailyWorkMinutes: 600,
      bufferMinutes: 0,
    }).expect(200);

    const created = await request(app).post(`${API}/tasks`).set(bearer(token)).send({
      title: "Tightening deadline",
      estimatedMinutes: 60,
      dueAt: `${isoDay(5)}T16:00:00.000Z`,
      deadlineType: "soft",
    }).expect(201);
    const taskId = created.body.data.id as string;

    const proposal = await request(app).post(`${API}/my-work/plans/propose`).set(bearer(token))
      .send({ horizonDays: 7, taskIds: [taskId] }).expect(200);
    const scenario = (proposal.body.data.proposal.scenarios as Array<{ id: string; proposal: { blocks: unknown[] } }>)
      .find((item) => item.proposal.blocks.length > 0);
    expect(scenario).toBeDefined();

    // The user tightens the deadline into a hard one after the proposal exists.
    await request(app).patch(`${API}/tasks/${taskId}`).set(bearer(token)).send({
      dueAt: new Date(Date.now() + 30 * 60_000).toISOString(),
      deadlineType: "hard",
    }).expect(200);

    const committed = await request(app).post(`${API}/my-work/plans/${proposal.body.data.id}/commit`)
      .set(bearer(token)).send({ scenarioId: scenario!.id });
    expect(committed.status).toBe(409);
    expect(await prisma.scheduleBlock.count({ where: { userId: user.id } })).toBe(0);
  });

  it("records the inherited manual-block gap instead of silently widening it", async () => {
    // POST /schedule/blocks validates overlaps, workspace and dependencies, but
    // does not compare the block against the linked task's dueAt (the My Work
    // commit path does). This is inherited behaviour at the baseline commit, not
    // a regression of the deadline-type default, so it is reported rather than
    // changed inside this hotfix. The assertion documents today's behaviour so a
    // future fix cannot pass unnoticed.
    const { token, user } = await signUp();
    const workspace = await prisma.workspace.findFirstOrThrow({ where: { ownerId: user.id, type: "personal" } });
    const dueAt = new Date(`${isoDay(3)}T10:00:00.000Z`);
    const task = await prisma.task.create({
      data: { userId: user.id, workspaceId: workspace.id, title: "Manual block task", estimatedMinutes: 60, dueAt, deadlineType: "hard" },
    });
    const response = await request(app).post(`${API}/schedule/blocks`).set(bearer(token)).send({
      taskId: task.id,
      title: task.title,
      startsAt: new Date(dueAt.getTime() - 30 * 60_000).toISOString(),
      endsAt: new Date(dueAt.getTime() + 30 * 60_000).toISOString(),
    });
    expect(response.status).toBe(201);
  });
});

describe("hard deadlines stay hard in planning", () => {
  const now = new Date("2026-12-21T06:00:00.000Z");
  const dueAt = new Date("2026-12-21T09:00:00.000Z");

  it("leaves a hard task unscheduled when the remaining capacity cannot meet its deadline", () => {
    const result = planSchedule({
      now,
      timezone: "UTC",
      availability: [{ weekday: 1, start: "08:00", end: "16:00" }],
      tasks: [{ id: "hard", title: "Hard task", priority: "urgent", estimatedMinutes: 240, dueAt, deadlineType: "hard" }],
      busy: [],
      horizonDays: 1,
      maxDailyMinutes: 600,
      bufferMinutes: 0,
    });
    expect(result.blocks).toHaveLength(0);
    expect(result.unscheduled.map((item) => item.taskId)).toContain("hard");
  });

  it("never places a hard task beyond its deadline", () => {
    const deadline = new Date("2026-12-21T11:00:00.000Z");
    const result = planSchedule({
      now,
      timezone: "UTC",
      availability: [{ weekday: 1, start: "08:00", end: "16:00" }],
      tasks: [{ id: "hard", title: "Hard task", priority: "urgent", estimatedMinutes: 120, dueAt: deadline, deadlineType: "hard" }],
      busy: [],
      horizonDays: 2,
      maxDailyMinutes: 600,
      bufferMinutes: 0,
    });
    expect(result.blocks.length).toBeGreaterThan(0);
    expect(result.blocks.every((block) => block.endsAt <= deadline)).toBe(true);
  });

  it("treats a hard deadline that has already passed as unschedulable instead of moving it", () => {
    const reference = new Date("2026-12-22T06:00:00.000Z");
    const result = planSchedule({
      now: reference,
      timezone: "UTC",
      availability: [{ weekday: 2, start: "08:00", end: "16:00" }],
      tasks: [{ id: "overdue-hard", title: "Overdue hard", priority: "high", estimatedMinutes: 60, dueAt, deadlineType: "hard" }],
      busy: [],
      horizonDays: 2,
      maxDailyMinutes: 600,
      bufferMinutes: 0,
    });
    expect(result.blocks).toHaveLength(0);
    expect(result.unscheduled.map((item) => item.taskId)).toContain("overdue-hard");
  });
});
