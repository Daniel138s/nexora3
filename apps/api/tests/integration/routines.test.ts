import request from "supertest";
import { describe, expect, it } from "vitest";
import { prisma } from "../../src/infrastructure/prisma.js";
import { API, app, bearer, futureDate, signUp, useCleanDatabase } from "../helpers.js";

useCleanDatabase();

const addDays = (date: string, days: number) => {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
};

describe("routines and habit occurrences", () => {
  it("creates a recurring routine, generates calendar blocks and records completion", async () => {
    const { token, user } = await signUp({ timezone: "Asia/Tehran" });
    const startDate = futureDate(2);
    const create = await request(app)
      .post(`${API}/routines`)
      .set(bearer(token))
      .send({
        title: "Morning reading",
        frequency: "daily",
        interval: 1,
        weekdays: [],
        startDate,
        timeOfDay: "08:30",
        durationMinutes: 25,
      });

    expect(create.status).toBe(201);
    expect(create.body.data).toMatchObject({ title: "Morning reading", frequency: "daily", timeOfDay: "08:30", isActive: true });

    const routineId = create.body.data.id as string;
    const occurrences = await request(app)
      .get(`${API}/routines/occurrences?from=${startDate}&to=${addDays(startDate, 4)}`)
      .set(bearer(token));
    expect(occurrences.status).toBe(200);
    expect(occurrences.body.data.length).toBeGreaterThanOrEqual(3);
    const first = occurrences.body.data[0] as { id: string; routineId: string; scheduleBlock: { id: string; status: string } | null };
    expect(first.routineId).toBe(routineId);
    expect(first.scheduleBlock?.status).toBe("planned");

    const completed = await request(app)
      .patch(`${API}/routines/${routineId}/occurrences/${first.id}`)
      .set(bearer(token))
      .send({ status: "completed" });
    expect(completed.status).toBe(200);
    expect(completed.body.data.status).toBe("completed");
    const block = await prisma.scheduleBlock.findUniqueOrThrow({ where: { id: first.scheduleBlock!.id } });
    expect(block.status).toBe("completed");
    expect(block.userId).toBe(user.id);

    // Calendar edits must flow back to the routine check-in as well.
    const reopened = await request(app)
      .patch(`${API}/schedule/blocks/${block.id}`)
      .set(bearer(token))
      .send({ status: "planned" });
    expect(reopened.status).toBe(200);
    const occurrenceAfterCalendarEdit = await prisma.routineOccurrence.findUniqueOrThrow({ where: { id: first.id } });
    expect(occurrenceAfterCalendarEdit.status).toBe("planned");
    expect(occurrenceAfterCalendarEdit.completedAt).toBeNull();

    const deleted = await request(app)
      .delete(`${API}/schedule/blocks/${block.id}`)
      .set(bearer(token));
    expect(deleted.status).toBe(204);
    const occurrenceAfterCalendarDelete = await prisma.routineOccurrence.findUniqueOrThrow({
      where: { id: first.id },
      include: { scheduleBlock: true },
    });
    expect(occurrenceAfterCalendarDelete.status).toBe("skipped");
    expect(occurrenceAfterCalendarDelete.scheduleBlock).toBeNull();
  });

  it("does not create timed routine occurrences while external calendar data is stale", async () => {
    const { token, user } = await signUp({ timezone: "Asia/Tehran" });
    const workspace = await prisma.workspace.findFirstOrThrow({ where: { ownerId: user.id, type: "personal" } });
    await prisma.calendarConnection.create({
      data: {
        userId: user.id,
        workspaceId: workspace.id,
        provider: "google",
        providerAccountId: "routine-stale-account",
        accountEmail: user.email,
        accessTokenCiphertext: "test-ciphertext",
        refreshTokenCiphertext: "test-refresh-ciphertext",
        tokenExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
        lastSyncedAt: new Date(Date.now() - 30 * 60 * 1000),
        scopes: ["calendar"],
      },
    });

    const response = await request(app).post(`${API}/routines`).set(bearer(token)).send({
      title: "Deep work",
      frequency: "daily",
      interval: 1,
      weekdays: [],
      startDate: futureDate(2),
      timeOfDay: "09:00",
      durationMinutes: 60,
    });
    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("CALENDAR_SYNC_REQUIRED");
    expect(await prisma.routine.count({ where: { userId: user.id } })).toBe(0);
    expect(await prisma.routineOccurrence.count({ where: { userId: user.id } })).toBe(0);
    expect(await prisma.scheduleBlock.count({ where: { userId: user.id } })).toBe(0);
  });

  it("requires at least one selected weekday for a weekly routine", async () => {
    const { token } = await signUp();
    const response = await request(app)
      .post(`${API}/routines`)
      .set(bearer(token))
      .send({ title: "Workout", frequency: "weekly", interval: 1, weekdays: [], startDate: futureDate(1), durationMinutes: 45 });
    expect(response.status).toBe(400);
    expect(response.body.error.details).toEqual(expect.arrayContaining([expect.objectContaining({ field: "weekdays" })]));
  });

  it("isolates routines and their occurrences between users", async () => {
    const owner = await signUp();
    const other = await signUp();
    const startDate = futureDate(2);
    const routine = (await request(app)
      .post(`${API}/routines`)
      .set(bearer(owner.token))
      .send({ title: "Private habit", frequency: "daily", interval: 1, weekdays: [], startDate, durationMinutes: 10 })).body.data;
    const occurrence = (await request(app)
      .get(`${API}/routines/occurrences?from=${startDate}&to=${addDays(startDate, 2)}`)
      .set(bearer(owner.token))).body.data[0];

    expect((await request(app).patch(`${API}/routines/${routine.id}`).set(bearer(other.token)).send({ title: "Stolen" })).status).toBe(404);
    expect((await request(app)
      .patch(`${API}/routines/${routine.id}/occurrences/${occurrence.id}`)
      .set(bearer(other.token))
      .send({ status: "completed" })).status).toBe(404);
    expect((await request(app).get(`${API}/routines`).set(bearer(other.token))).body.data).toEqual([]);
  });

  it("archives a routine without deleting its historical check-ins", async () => {
    const { token } = await signUp();
    const startDate = futureDate(2);
    const routine = (await request(app)
      .post(`${API}/routines`)
      .set(bearer(token))
      .send({ title: "Review notes", frequency: "daily", interval: 1, weekdays: [], startDate, durationMinutes: 15 })).body.data;

    expect((await request(app).delete(`${API}/routines/${routine.id}`).set(bearer(token))).status).toBe(204);
    const list = await request(app).get(`${API}/routines`).set(bearer(token));
    expect(list.body.data[0]).toMatchObject({ id: routine.id, isActive: false, upcomingOccurrences: [] });
    expect(await prisma.routine.count({ where: { id: routine.id } })).toBe(1);
  });
});
