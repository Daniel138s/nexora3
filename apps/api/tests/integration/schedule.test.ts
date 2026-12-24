import request from "supertest";
import { describe, expect, it } from "vitest";
import { prisma } from "../../src/infrastructure/prisma.js";
import { addDays, localDate, zonedTimeToUtc } from "../../src/common/utils/time.js";
import { proposeSchedule } from "../../src/modules/schedule/schedule.service.js";
import { getPersonalWorkspaceId } from "../../src/modules/workspaces/workspace-access.js";
import { API, app, bearer, signUp, useCleanDatabase } from "../helpers.js";

useCleanDatabase();

const everyDay = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: "00:00", end: "23:59" }));

async function setup() {
  const me = await signUp();
  await request(app).patch(`${API}/users/me/preferences`).set(bearer(me.token)).send({ availability: everyDay });
  return { ...me, workspaceId: await getPersonalWorkspaceId(me.user.id) };
}

const block = (startsAt: string, endsAt: string, extra: Record<string, unknown> = {}) => ({
  title: "Focus",
  startsAt,
  endsAt,
  ...extra,
});

// Anchor time-sensitive schedule tests to a safe local daytime slot. Relative
// Date.now()+N days can cross midnight when the suite runs late in the evening,
// which correctly violates the production rule that one block cannot span days.
function futureLocalStart(daysAhead: number, timezone: string): Date {
  const date = addDays(localDate(new Date(), timezone), daysAhead);
  return zonedTimeToUtc({ year: date.year, month: date.month, day: date.day, hour: 10, minute: 0 }, timezone);
}

describe("schedule blocks", () => {
  it("keeps AI provenance server-owned and pins a block after a manual time change", async () => {
    const { token, user } = await setup();
    const start = futureLocalStart(2, user.timezone);
    const end = new Date(start.getTime() + 30 * 60_000);
    const created = await request(app).post(`${API}/schedule/blocks`).set(bearer(token)).send(block(start.toISOString(), end.toISOString()));
    expect(created.status).toBe(201);
    expect(created.body.data).toMatchObject({ createdByAI: false, lockedByUser: false });

    const attemptedClientPin = await request(app)
      .patch(`${API}/schedule/blocks/${created.body.data.id}`)
      .set(bearer(token))
      .send({ lockedByUser: false });
    expect(attemptedClientPin.status).toBe(400);

    const manuallyMoved = await request(app)
      .patch(`${API}/schedule/blocks/${created.body.data.id}`)
      .set(bearer(token))
      .send({ startsAt: new Date(start.getTime() + 60 * 60_000).toISOString() });
    expect(manuallyMoved.status).toBe(200);
    expect(manuallyMoved.body.data).toMatchObject({ createdByAI: false, lockedByUser: true });
  });

  it("creates, lists, updates and deletes a block", async () => {
    const { token, user } = await setup();
    const start = futureLocalStart(2, user.timezone);
    const end = new Date(start.getTime() + 3_600_000);

    const created = await request(app).post(`${API}/schedule/blocks`).set(bearer(token)).send(block(start.toISOString(), end.toISOString()));
    expect(created.status).toBe(201);

    const list = await request(app)
      .get(`${API}/schedule/blocks?from=${new Date(start.getTime() - 3600_000).toISOString()}&to=${new Date(end.getTime() + 3600_000).toISOString()}`)
      .set(bearer(token));
    expect(list.body.data).toHaveLength(1);

    const moved = await request(app)
      .patch(`${API}/schedule/blocks/${created.body.data.id}`)
      .set(bearer(token))
      .send({ title: "Deep work" });
    expect(moved.body.data.title).toBe("Deep work");

    expect((await request(app).delete(`${API}/schedule/blocks/${created.body.data.id}`).set(bearer(token))).status).toBe(204);
  });

  it("detects overlapping blocks (409)", async () => {
    const { token, user } = await setup();
    const s = futureLocalStart(2, user.timezone).getTime();
    const iso = (offsetMin: number) => new Date(s + offsetMin * 60_000).toISOString();

    await request(app).post(`${API}/schedule/blocks`).set(bearer(token)).send(block(iso(0), iso(60)));

    const overlap = await request(app).post(`${API}/schedule/blocks`).set(bearer(token)).send(block(iso(30), iso(90)));
    expect(overlap.status).toBe(409);
    expect(overlap.body.error.code).toBe("SCHEDULE_CONFLICT");

    // Touching edges are fine.
    const adjacent = await request(app).post(`${API}/schedule/blocks`).set(bearer(token)).send(block(iso(60), iso(120)));
    expect(adjacent.status).toBe(201);

    // Moving a block onto another is also refused.
    const move = await request(app)
      .patch(`${API}/schedule/blocks/${adjacent.body.data.id}`)
      .set(bearer(token))
      .send({ startsAt: iso(30) });
    expect(move.status).toBe(409);
  });

  it("rejects reactivating a cancelled block when its old time is now occupied", async () => {
    const { token, user } = await setup();
    const start = futureLocalStart(4, user.timezone).getTime();
    const iso = (minutes: number) => new Date(start + minutes * 60_000).toISOString();

    const original = await request(app)
      .post(`${API}/schedule/blocks`)
      .set(bearer(token))
      .send(block(iso(0), iso(60)));
    expect(original.status).toBe(201);

    const cancelled = await request(app)
      .patch(`${API}/schedule/blocks/${original.body.data.id}`)
      .set(bearer(token))
      .send({ status: "cancelled" });
    expect(cancelled.status).toBe(200);

    const replacement = await request(app)
      .post(`${API}/schedule/blocks`)
      .set(bearer(token))
      .send(block(iso(0), iso(60), { title: "Replacement" }));
    expect(replacement.status).toBe(201);

    const reactivated = await request(app)
      .patch(`${API}/schedule/blocks/${original.body.data.id}`)
      .set(bearer(token))
      .send({ status: "planned" });

    expect(reactivated.status).toBe(409);
    expect(reactivated.body.error.code).toBe("SCHEDULE_CONFLICT");

    const stillCancelled = await request(app)
      .get(`${API}/schedule/blocks/${original.body.data.id}`)
      .set(bearer(token));
    expect(stillCancelled.body.data.status).toBe("cancelled");
  });

  it("validates times", async () => {
    const { token } = await setup();
    const now = new Date();
    const backwards = await request(app)
      .post(`${API}/schedule/blocks`)
      .set(bearer(token))
      .send(block(new Date(now.getTime() + 3_600_000).toISOString(), now.toISOString()));
    expect(backwards.status).toBe(400);

    const noTitle = await request(app)
      .post(`${API}/schedule/blocks`)
      .set(bearer(token))
      .send({ startsAt: now.toISOString(), endsAt: new Date(now.getTime() + 1000).toISOString() });
    expect(noTitle.status).toBe(400);
  });

  it("serialises concurrent bookings so a slot cannot be double-booked", async () => {
    const { token, user } = await setup();
    const startAt = futureLocalStart(3, user.timezone);
    const start = startAt.toISOString();
    const end = new Date(startAt.getTime() + 3_600_000).toISOString();

    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        request(app).post(`${API}/schedule/blocks`).set(bearer(token)).send(block(start, end)),
      ),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(4);
  });

  it("does not schedule a task that has already been completed", async () => {
    const { token, user } = await setup();
    const task = (await request(app).post(`${API}/tasks`).set(bearer(token)).send({ title: "Already finished" })).body.data;
    const completed = await request(app).patch(`${API}/tasks/${task.id}`).set(bearer(token)).send({ status: "done" });
    expect(completed.status).toBe(200);

    const start = futureLocalStart(2, user.timezone);
    const response = await request(app)
      .post(`${API}/schedule/blocks`)
      .set(bearer(token))
      .send(block(start.toISOString(), new Date(start.getTime() + 60 * 60_000).toISOString(), { taskId: task.id }));

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("TASK_NOT_SCHEDULABLE");
    expect(await prisma.scheduleBlock.count({ where: { taskId: task.id } })).toBe(0);
  });

  it("isolates blocks between users and rejects foreign tasks", async () => {
    const alice = await setup();
    const bob = await setup();
    const task = (await request(app).post(`${API}/tasks`).set(bearer(alice.token)).send({ title: "A" })).body.data;
    const start = futureLocalStart(2, alice.user.timezone);
    const body = block(start.toISOString(), new Date(start.getTime() + 3_600_000).toISOString());

    const foreign = await request(app).post(`${API}/schedule/blocks`).set(bearer(bob.token)).send({ ...body, taskId: task.id });
    expect(foreign.status).toBe(400);

    const mine = await request(app).post(`${API}/schedule/blocks`).set(bearer(alice.token)).send(body);
    expect((await request(app).get(`${API}/schedule/blocks/${mine.body.data.id}`).set(bearer(bob.token))).status).toBe(404);
    expect((await request(app).delete(`${API}/schedule/blocks/${mine.body.data.id}`).set(bearer(bob.token))).status).toBe(404);
  });
});

describe("schedule proposal", () => {
  it("proposes blocks for open tasks without saving anything", async () => {
    const { token } = await setup();
    await request(app).post(`${API}/tasks`).set(bearer(token)).send({ title: "Read", estimatedMinutes: 60 });
    await request(app).post(`${API}/tasks`).set(bearer(token)).send({ title: "Write", estimatedMinutes: 90, priority: "high" });

    const res = await request(app).post(`${API}/schedule/propose`).set(bearer(token)).send({});
    expect(res.status).toBe(200);
    expect(res.body.data.blocks.length).toBeGreaterThanOrEqual(2);
    expect(res.body.data.unscheduled).toEqual([]);
    expect(await prisma.scheduleBlock.count()).toBe(0);
  });

  it("commits a reviewed proposal and then excludes scheduled tasks", async () => {
    const { token } = await setup();
    await request(app).post(`${API}/tasks`).set(bearer(token)).send({ title: "Read", estimatedMinutes: 60 });

    const proposal = (await request(app).post(`${API}/schedule/propose`).set(bearer(token)).send({})).body.data;
    const commit = await request(app).post(`${API}/schedule/commit`).set(bearer(token)).send({ blocks: proposal.blocks });
    expect(commit.status).toBe(201);

    const second = await request(app).post(`${API}/schedule/propose`).set(bearer(token)).send({});
    expect(second.body.data.blocks).toEqual([]);

    const again = await request(app).post(`${API}/schedule/commit`).set(bearer(token)).send({ blocks: proposal.blocks });
    expect(again.status).toBe(409);
  });

  it("respects task prerequisites and rejects circular dependencies", async () => {
    const { token } = await setup();
    const prerequisite = (await request(app).post(`${API}/tasks`).set(bearer(token)).send({ title: "Prepare source material", estimatedMinutes: 30 })).body.data;
    const dependentResponse = await request(app).post(`${API}/tasks`).set(bearer(token)).send({ title: "Write the report", estimatedMinutes: 45, dependencyIds: [prerequisite.id] });
    expect(dependentResponse.status).toBe(201);
    expect(dependentResponse.body.data.dependencies).toEqual(expect.arrayContaining([expect.objectContaining({ dependsOnId: prerequisite.id })]));

    const circular = await request(app).patch(`${API}/tasks/${prerequisite.id}`).set(bearer(token)).send({ dependencyIds: [dependentResponse.body.data.id] });
    expect(circular.status).toBe(422);

    const proposal = await request(app).post(`${API}/schedule/propose`).set(bearer(token)).send({ horizonDays: 2 });
    const proposalBlocks = proposal.body.data.blocks as Array<{ taskId: string; startsAt: string; endsAt: string }>;
    expect(proposalBlocks.map((item) => item.taskId)).toContain(prerequisite.id);
    // The dependent task is planned in the same proposal, but only after its
    // prerequisite has been placed and has finished according to the plan; the
    // planner never assumes an unfinished prerequisite.
    expect(proposalBlocks.map((item) => item.taskId)).toContain(dependentResponse.body.data.id);
    const prerequisiteBlock = proposalBlocks.find((item) => item.taskId === prerequisite.id)!;
    const dependentBlock = proposalBlocks.find((item) => item.taskId === dependentResponse.body.data.id)!;
    expect(new Date(dependentBlock.startsAt).getTime()).toBeGreaterThanOrEqual(new Date(prerequisiteBlock.endsAt).getTime());
    expect(proposal.body.data.unscheduled.map((item: { taskId: string }) => item.taskId)).not.toContain(dependentResponse.body.data.id);

    await request(app).patch(`${API}/tasks/${prerequisite.id}`).set(bearer(token)).send({ status: "done" });
    const unlocked = await request(app).post(`${API}/schedule/propose`).set(bearer(token)).send({ horizonDays: 2 });
    expect(unlocked.body.data.blocks.map((item: { taskId: string }) => item.taskId)).toContain(dependentResponse.body.data.id);
  });

  it("serializes concurrent dependency edits so a cycle cannot be introduced", async () => {
    const { token } = await setup();
    const first = (await request(app).post(`${API}/tasks`).set(bearer(token)).send({ title: "First" })).body.data;
    const second = (await request(app).post(`${API}/tasks`).set(bearer(token)).send({ title: "Second" })).body.data;

    const results = await Promise.all([
      request(app).patch(`${API}/tasks/${first.id}`).set(bearer(token)).send({ dependencyIds: [second.id] }),
      request(app).patch(`${API}/tasks/${second.id}`).set(bearer(token)).send({ dependencyIds: [first.id] }),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual([200, 422]);
    expect(await prisma.taskDependency.count()).toBe(1);
  });

  it("exposes the user's adaptive profile and applies learned time preferences", async () => {
    const { token } = await setup();
    const profile = await request(app).get(`${API}/schedule/adaptive-profile`).set(bearer(token));
    expect(profile.status).toBe(200);
    expect(profile.body.data).toMatchObject({ confidence: "low", ratedFocusSessions: 0, focusWindows: expect.any(Array) });

    const task = await request(app).post(`${API}/tasks`).set(bearer(token)).send({
      title: "Deep focus task", estimatedMinutes: 90, energyRequirement: "high", focusRequirement: "high", splitAllowed: false,
    });
    expect(task.status).toBe(201);
    expect(task.body.data).toMatchObject({ energyRequirement: "high", focusRequirement: "high", splitAllowed: false });
  });

  it("counts completed work earlier today against the daily capacity limit", async () => {
    const { token, user } = await setup();
    await request(app).post(`${API}/tasks`).set(bearer(token)).send({ title: "Long task", estimatedMinutes: 180 });
    await prisma.scheduleBlock.create({
      data: {
        workspaceId: await getPersonalWorkspaceId(user.id),
        userId: user.id,
        title: "Completed focus session",
        status: "completed",
        startsAt: new Date("2026-11-02T03:00:00Z"),
        endsAt: new Date("2026-11-02T07:00:00Z"),
      },
    });

    const result = await proposeSchedule(user.id, { horizonDays: 1, includeScheduled: false }, new Date("2026-11-02T15:00:00Z"));
    const today = result.days.find((day) => day.date === "2026-11-02");
    expect(today?.committedMinutes).toBe(240);
    expect(today?.scheduledMinutes).toBe(120);
    expect(result.summary.scheduledMinutes).toBe(180);
    // The account timezone is Asia/Tehran. A block on the next local day can
    // still have a UTC timestamp beginning with 2026-11-02, so compare local dates.
    const sameDayMinutes = result.blocks
      .filter((block) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tehran", year: "numeric", month: "2-digit", day: "2-digit" }).format(block.startsAt) === "2026-11-02")
      .reduce((total, block) => total + (block.endsAt.getTime() - block.startsAt.getTime()) / 60_000, 0);
    expect(sameDayMinutes).toBeLessThanOrEqual(120);
  });

  it("uses each user's saved daily capacity and buffer settings", async () => {
    const { token, user } = await setup();
    await request(app)
      .patch(`${API}/users/me/preferences`)
      .set(bearer(token))
      .send({ maxDailyWorkMinutes: 120, bufferMinutes: 20 });

    await request(app).post(`${API}/tasks`).set(bearer(token)).send({ title: "Focused work", estimatedMinutes: 60 });
    await prisma.scheduleBlock.create({
      data: {
        workspaceId: await getPersonalWorkspaceId(user.id),
        userId: user.id,
        title: "Existing commitment",
        startsAt: new Date("2026-11-02T03:00:00Z"),
        endsAt: new Date("2026-11-02T04:00:00Z"),
      },
    });

    const result = await proposeSchedule(user.id, { horizonDays: 1, includeScheduled: false }, new Date("2026-11-02T03:00:00Z"));
    const today = result.days.find((day) => day.date === "2026-11-02");
    expect(today?.maxDailyMinutes).toBe(120);
    expect(today?.committedMinutes).toBe(60);
    expect(today?.scheduledMinutes).toBe(60);
    expect(result.blocks[0]?.startsAt.toISOString()).toBe("2026-11-02T04:20:00.000Z");
  });

  it("avoids existing blocks and finished tasks", async () => {
    const { token, user } = await setup();
    const task = (await request(app).post(`${API}/tasks`).set(bearer(token)).send({ title: "Done soon", estimatedMinutes: 30 })).body.data;
    const now = new Date("2026-11-02T03:00:00Z");

    await prisma.scheduleBlock.create({
      data: { workspaceId: await getPersonalWorkspaceId(user.id), userId: user.id, title: "Busy", startsAt: new Date("2026-11-02T03:00:00Z"), endsAt: new Date("2026-11-02T05:00:00Z") },
    });

    const result = await proposeSchedule(user.id, { horizonDays: 3, includeScheduled: false }, now);
    expect(result.blocks[0]!.startsAt.toISOString()).toBe("2026-11-02T05:10:00.000Z");

    await request(app).patch(`${API}/tasks/${task.id}`).set(bearer(token)).send({ status: "done" });
    const afterDone = await proposeSchedule(user.id, { horizonDays: 3, includeScheduled: false }, now);
    expect(afterDone.blocks).toEqual([]);
  });
});

describe("missed blocks and cleanup", () => {
  it("sweeps past planned blocks into missed and reports their tasks", async () => {
    const { token, user } = await setup();
    const task = (await request(app).post(`${API}/tasks`).set(bearer(token)).send({ title: "T" })).body.data;
    await prisma.scheduleBlock.create({
      data: {
        workspaceId: await getPersonalWorkspaceId(user.id),
        userId: user.id,
        taskId: task.id,
        title: "T",
        startsAt: new Date(Date.now() - 7_200_000),
        endsAt: new Date(Date.now() - 3_600_000),
      },
    });

    const res = await request(app).post(`${API}/schedule/sweep-missed`).set(bearer(token));
    expect(res.body.data).toEqual({ missedCount: 1, taskIds: [task.id] });

    // The task has no future block now, so it is proposed again.
    const proposal = await request(app).post(`${API}/schedule/propose`).set(bearer(token)).send({});
    expect(proposal.body.data.blocks.some((b: { taskId: string }) => b.taskId === task.id)).toBe(true);
  });

  it("marks linked routine occurrences missed in the same sweep", async () => {
    const { token, user } = await setup();
    const now = new Date();
    const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const routine = await prisma.routine.create({
      data: {
        userId: user.id,
        title: "Past routine",
        frequency: "daily",
        interval: 1,
        weekdays: [],
        startDate: day,
        durationMinutes: 20,
      },
    });
    const startsAt = new Date(now.getTime() - 2 * 60 * 60_000);
    const endsAt = new Date(now.getTime() - 60 * 60_000);
    const occurrence = await prisma.routineOccurrence.create({
      data: {
        userId: user.id,
        routineId: routine.id,
        occurrenceDate: day,
        startsAt,
        endsAt,
        status: "planned",
      },
    });
    const block = await prisma.scheduleBlock.create({
      data: {
        workspaceId: await getPersonalWorkspaceId(user.id),
        userId: user.id,
        title: routine.title,
        startsAt,
        endsAt,
        routineOccurrenceId: occurrence.id,
      },
    });

    const response = await request(app).post(`${API}/schedule/sweep-missed`).set(bearer(token));
    expect(response.status).toBe(200);
    expect(response.body.data.missedCount).toBe(1);

    const [updatedOccurrence, updatedBlock] = await Promise.all([
      prisma.routineOccurrence.findUniqueOrThrow({ where: { id: occurrence.id } }),
      prisma.scheduleBlock.findUniqueOrThrow({ where: { id: block.id } }),
    ]);
    expect(updatedOccurrence.status).toBe("missed");
    expect(updatedBlock.status).toBe("missed");
  });

  it("records a completed focus block without implicitly completing its task", async () => {
    const { token, user } = await setup();
    const task = (await request(app).post(`${API}/tasks`).set(bearer(token)).send({ title: "Multi-block task" })).body.data;
    const startsAt = futureLocalStart(2, user.timezone);
    const first = await request(app)
      .post(`${API}/schedule/blocks`)
      .set(bearer(token))
      .send(block(startsAt.toISOString(), new Date(startsAt.getTime() + 30 * 60_000).toISOString(), { taskId: task.id }));
    const secondStart = new Date(startsAt.getTime() + 60 * 60_000);
    const second = await request(app)
      .post(`${API}/schedule/blocks`)
      .set(bearer(token))
      .send(block(secondStart.toISOString(), new Date(secondStart.getTime() + 30 * 60_000).toISOString(), { taskId: task.id }));
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);

    const completed = await request(app)
      .patch(`${API}/schedule/blocks/${first.body.data.id}`)
      .set(bearer(token))
      .send({ status: "completed" });
    expect(completed.status).toBe(200);
    expect(completed.body.data.status).toBe("completed");

    const persistedTask = await prisma.task.findUniqueOrThrow({ where: { id: task.id } });
    const persistedSecond = await prisma.scheduleBlock.findUniqueOrThrow({ where: { id: second.body.data.id } });
    expect(persistedTask.status).toBe("todo");
    expect(persistedSecond.status).toBe("planned");
  });

  it("cancels future blocks when a task is completed", async () => {
    const { token, user } = await setup();
    const task = (await request(app).post(`${API}/tasks`).set(bearer(token)).send({ title: "T" })).body.data;
    const created = await prisma.scheduleBlock.create({
      data: {
        workspaceId: await getPersonalWorkspaceId(user.id),
        userId: user.id,
        taskId: task.id,
        title: "T",
        startsAt: new Date(Date.now() + 86_400_000),
        endsAt: new Date(Date.now() + 86_400_000 + 3_600_000),
      },
    });

    await request(app).patch(`${API}/tasks/${task.id}`).set(bearer(token)).send({ status: "done" });
    expect((await prisma.scheduleBlock.findUniqueOrThrow({ where: { id: created.id } })).status).toBe("cancelled");
  });
});

describe("dashboard", () => {
  it("summarises tasks, goals and today's schedule", async () => {
    const { token } = await setup();
    await request(app).post(`${API}/goals`).set(bearer(token)).send({ title: "G" });
    await request(app).post(`${API}/tasks`).set(bearer(token)).send({ title: "late", dueAt: new Date(Date.now() - 3_600_000).toISOString() });
    const done = (await request(app).post(`${API}/tasks`).set(bearer(token)).send({ title: "ok" })).body.data;
    await request(app).patch(`${API}/tasks/${done.id}`).set(bearer(token)).send({ status: "done" });

    const res = await request(app).get(`${API}/dashboard`).set(bearer(token));
    expect(res.status).toBe(200);
    expect(res.body.data.tasks).toMatchObject({ todo: 1, done: 1, overdue: 1, doneThisWeek: 1 });
    expect(res.body.data.goals).toHaveLength(1);
    expect(res.body.data.timezone).toBe("Asia/Tehran");
  });
});
