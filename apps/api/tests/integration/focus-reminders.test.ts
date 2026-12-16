import request from "supertest";
import { describe, expect, it } from "vitest";
import { prisma } from "../../src/infrastructure/prisma.js";
import { API, app, bearer, signUp, useCleanDatabase } from "../helpers.js";

useCleanDatabase();

describe("reminders", () => {
  it("creates a reminder, exposes it when due, snoozes it and dismisses it", async () => {
    const { token } = await signUp();
    const create = await request(app).post(`${API}/reminders`).set(bearer(token)).send({
      title: "Submit assignment",
      message: "Check the PDF before sending",
      dueAt: new Date(Date.now() - 60_000).toISOString(),
    });
    expect(create.status).toBe(201);
    expect(create.body.data).toMatchObject({ title: "Submit assignment", status: "scheduled", sentAt: null });

    const due = await request(app).get(`${API}/reminders/due`).set(bearer(token));
    expect(due.status).toBe(200);
    expect(due.body.data).toEqual(expect.arrayContaining([expect.objectContaining({ id: create.body.data.id })]));

    const sent = await request(app).patch(`${API}/reminders/${create.body.data.id}`).set(bearer(token)).send({ action: "sent" });
    expect(sent.status).toBe(200);
    expect(sent.body.data.status).toBe("sent");
    const duplicateClaim = await request(app).patch(`${API}/reminders/${create.body.data.id}`).set(bearer(token)).send({ action: "sent" });
    expect(duplicateClaim.status).toBe(409);

    const snoozed = await request(app).patch(`${API}/reminders/${create.body.data.id}`).set(bearer(token)).send({ action: "snooze", minutes: 10 });
    expect(snoozed.status).toBe(200);
    expect(snoozed.body.data.status).toBe("scheduled");
    expect(new Date(snoozed.body.data.dueAt).getTime()).toBeGreaterThan(Date.now());

    const dismissed = await request(app).patch(`${API}/reminders/${create.body.data.id}`).set(bearer(token)).send({ action: "dismiss" });
    expect(dismissed.status).toBe(200);
    expect(dismissed.body.data.status).toBe("dismissed");
  });

  it("serializes reminder state changes without invalid transitions", async () => {
    const { token } = await signUp();
    const created = await request(app).post(`${API}/reminders`).set(bearer(token)).send({
      title: "Concurrent reminder",
      dueAt: new Date(Date.now() + 60_000).toISOString(),
    });
    expect(created.status).toBe(201);

    const [snoozed, dismissed] = await Promise.all([
      request(app).patch(`${API}/reminders/${created.body.data.id}`).set(bearer(token)).send({ action: "snooze", minutes: 15 }),
      request(app).patch(`${API}/reminders/${created.body.data.id}`).set(bearer(token)).send({ action: "dismiss" }),
    ]);

    expect([snoozed.status, dismissed.status].every((status) => status === 200 || status === 409)).toBe(true);
    expect([snoozed.status, dismissed.status].some((status) => status === 200)).toBe(true);
    const final = await prisma.reminder.findUniqueOrThrow({ where: { id: created.body.data.id } });
    expect(["scheduled", "dismissed"]).toContain(final.status);
    // One transition wins under overlap; two sequentially linearized transitions may both succeed.
    expect(final.version).toBeGreaterThanOrEqual(1);
    expect(final.version).toBeLessThanOrEqual(2);
  });

  it("does not allow a future reminder to be claimed as delivered", async () => {
    const { token } = await signUp();
    const create = await request(app).post(`${API}/reminders`).set(bearer(token)).send({
      title: "Future reminder",
      dueAt: new Date(Date.now() + 60_000).toISOString(),
    });
    expect(create.status).toBe(201);
    const premature = await request(app).patch(`${API}/reminders/${create.body.data.id}`).set(bearer(token)).send({ action: "sent" });
    expect(premature.status).toBe(409);
    const stillScheduled = await request(app).get(`${API}/reminders`).set(bearer(token));
    expect(stillScheduled.body.data).toEqual(expect.arrayContaining([expect.objectContaining({ id: create.body.data.id, status: "scheduled" })]));
  });

  it("isolates reminders and validates linked task ownership", async () => {
    const owner = await signUp();
    const other = await signUp();
    const foreignTask = await request(app).post(`${API}/tasks`).set(bearer(other.token)).send({ title: "Other user's task" });
    expect(foreignTask.status).toBe(201);
    const invalidLink = await request(app).post(`${API}/reminders`).set(bearer(owner.token)).send({ title: "Invalid link", dueAt: new Date(Date.now() + 60_000).toISOString(), taskId: foreignTask.body.data.id });
    expect(invalidLink.status).toBe(400);

    const create = await request(app).post(`${API}/reminders`).set(bearer(owner.token)).send({ title: "Private", dueAt: new Date(Date.now() + 60_000).toISOString() });
    expect(create.status).toBe(201);
    expect((await request(app).patch(`${API}/reminders/${create.body.data.id}`).set(bearer(other.token)).send({ action: "dismiss" })).status).toBe(404);
    expect((await request(app).get(`${API}/reminders`).set(bearer(other.token))).body.data).toEqual([]);
  });
});

describe("focus sessions", () => {
  it("starts, pauses, resumes and completes a persisted focus session", async () => {
    const { token } = await signUp();
    const created = await request(app).post(`${API}/focus/sessions`).set(bearer(token)).send({ title: "Deep work", mode: "focus", plannedMinutes: 25 });
    expect(created.status).toBe(201);
    expect(created.body.data).toMatchObject({ title: "Deep work", mode: "focus", status: "running", plannedMinutes: 25 });

    const premature = await request(app).patch(`${API}/focus/sessions/${created.body.data.id}`).set(bearer(token)).send({ action: "timer_elapsed" });
    expect(premature.status).toBe(409);

    const competing = await request(app).post(`${API}/focus/sessions`).set(bearer(token)).send({ title: "Second timer", mode: "focus", plannedMinutes: 10 });
    expect(competing.status).toBe(409);

    const paused = await request(app).patch(`${API}/focus/sessions/${created.body.data.id}`).set(bearer(token)).send({ action: "pause" });
    expect(paused.status).toBe(200);
    expect(paused.body.data.status).toBe("paused");

    const resumed = await request(app).patch(`${API}/focus/sessions/${created.body.data.id}`).set(bearer(token)).send({ action: "resume" });
    expect(resumed.status).toBe(200);
    expect(resumed.body.data.status).toBe("running");

    const completed = await request(app).patch(`${API}/focus/sessions/${created.body.data.id}`).set(bearer(token)).send({ action: "complete" });
    expect(completed.status).toBe(200);
    expect(completed.body.data.status).toBe("completed");
    expect(completed.body.data.endedAt).toBeTruthy();
  });

  it("enforces one running session per user at the database boundary", async () => {
    const { token, user } = await signUp();
    const created = await request(app)
      .post(`${API}/focus/sessions`)
      .set(bearer(token))
      .send({ title: "Database invariant", mode: "focus", plannedMinutes: 25 });
    expect(created.status).toBe(201);

    const personalWorkspace = await prisma.workspace.findFirstOrThrow({ where: { ownerId: user.id, type: "personal" }, select: { id: true } });
    await expect(prisma.focusSession.create({
      data: {
        userId: user.id,
        workspaceId: personalWorkspace.id,
        title: "Bypass service layer",
        mode: "focus",
        status: "running",
        plannedMinutes: 10,
        lastResumedAt: new Date(),
      },
    })).rejects.toMatchObject({ code: "P2002" });
  });

  it("serializes competing focus transitions without invalid states", async () => {
    const { token } = await signUp();
    const created = await request(app)
      .post(`${API}/focus/sessions`)
      .set(bearer(token))
      .send({ title: "Concurrent focus", mode: "focus", plannedMinutes: 25 });
    expect(created.status).toBe(201);

    const [pause, complete] = await Promise.all([
      request(app).patch(`${API}/focus/sessions/${created.body.data.id}`).set(bearer(token)).send({ action: "pause" }),
      request(app).patch(`${API}/focus/sessions/${created.body.data.id}`).set(bearer(token)).send({ action: "complete" }),
    ]);

    expect([pause.status, complete.status].every((status) => status === 200 || status === 409)).toBe(true);
    expect([pause.status, complete.status].some((status) => status === 200)).toBe(true);
    const final = await prisma.focusSession.findUniqueOrThrow({ where: { id: created.body.data.id } });
    expect(["paused", "completed"]).toContain(final.status);
  });

  it("allows the background timer monitor to complete a session only after its duration", async () => {
    const { token, user } = await signUp();
    const created = await request(app).post(`${API}/focus/sessions`).set(bearer(token)).send({ title: "One minute focus", mode: "focus", plannedMinutes: 1 });
    expect(created.status).toBe(201);
    await prisma.focusSession.update({
      where: { id: created.body.data.id },
      data: { lastResumedAt: new Date(Date.now() - 61_000) },
    });
    const completed = await request(app).patch(`${API}/focus/sessions/${created.body.data.id}`).set(bearer(token)).send({ action: "timer_elapsed" });
    expect(completed.status).toBe(200);
    expect(completed.body.data).toMatchObject({ status: "completed", userId: user.id });
  });

  it("saves a focus-quality rating for adaptive planning", async () => {
    const { token } = await signUp();
    const session = await request(app).post(`${API}/focus/sessions`).set(bearer(token)).send({ title: "Rated focus", mode: "focus", plannedMinutes: 25 });
    expect(session.status).toBe(201);
    const completed = await request(app).patch(`${API}/focus/sessions/${session.body.data.id}`).set(bearer(token)).send({ action: "complete" });
    expect(completed.status).toBe(200);
    // The adaptive learner intentionally ignores trivial sessions under five minutes.
    await prisma.focusSession.update({ where: { id: session.body.data.id }, data: { elapsedSeconds: 25 * 60, startedAt: new Date(Date.now() - 25 * 60_000) } });

    const rated = await request(app).patch(`${API}/focus/sessions/${session.body.data.id}`).set(bearer(token)).send({ action: "rate", rating: 5, distractionCount: 0 });
    expect(rated.status).toBe(200);
    expect(rated.body.data).toMatchObject({ qualityRating: 5, distractionCount: 0 });

    const profile = await request(app).get(`${API}/schedule/adaptive-profile`).set(bearer(token));
    expect(profile.status).toBe(200);
    expect(profile.body.data.ratedFocusSessions).toBe(1);
  });

  it("does not allow another user to read or mutate a session", async () => {
    const owner = await signUp();
    const other = await signUp();
    const session = await request(app).post(`${API}/focus/sessions`).set(bearer(owner.token)).send({ title: "Private focus", mode: "focus", plannedMinutes: 20 });
    expect(session.status).toBe(201);
    expect((await request(app).patch(`${API}/focus/sessions/${session.body.data.id}`).set(bearer(other.token)).send({ action: "pause" })).status).toBe(404);
    expect((await request(app).get(`${API}/focus/sessions`).set(bearer(other.token))).body.data).toEqual([]);
  });
});
