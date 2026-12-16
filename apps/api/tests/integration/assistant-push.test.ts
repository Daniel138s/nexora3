import { createECDH, randomUUID } from "node:crypto";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { API, app, bearer, prisma, signUp, useCleanDatabase } from "../helpers.js";

useCleanDatabase();

describe("daily assistant", () => {
  it("builds a private overview from the user's task data", async () => {
    const owner = await signUp({ timezone: "Europe/Berlin" });
    const other = await signUp({ timezone: "Europe/Berlin" });
    const task = await request(app).post(`${API}/tasks`).set(bearer(owner.token)).send({
      title: "Finish database assignment",
      priority: "high",
      dueAt: new Date(Date.now() - 60_000).toISOString(),
    });
    expect(task.status).toBe(201);

    const response = await request(app).get(`${API}/assistant/today`).set(bearer(owner.token));
    expect(response.status).toBe(200);
    expect(response.body.data.stats).toMatchObject({ openTasks: 1, overdueTasks: 1 });
    expect(response.body.data.priorities[0]).toMatchObject({ id: task.body.data.id, title: "Finish database assignment" });
    expect(response.body.data.insights).toEqual(expect.arrayContaining([expect.objectContaining({ id: "overdue", tone: "warning" })]));

    const otherOverview = await request(app).get(`${API}/assistant/today`).set(bearer(other.token));
    expect(otherOverview.body.data.stats.openTasks).toBe(0);
  });

  it("stores timezone-aware morning and evening briefing preferences", async () => {
    const { token } = await signUp();
    const update = await request(app).patch(`${API}/users/me/preferences`).set(bearer(token)).send({
      morningBriefingEnabled: true,
      morningBriefingTime: "07:45",
      eveningReviewEnabled: true,
      eveningReviewTime: "21:10",
    });
    expect(update.status).toBe(200);
    expect(update.body.data).toMatchObject({
      morningBriefingEnabled: true,
      morningBriefingTime: "07:45",
      eveningReviewEnabled: true,
      eveningReviewTime: "21:10",
    });

    const read = await request(app).get(`${API}/users/me/preferences`).set(bearer(token));
    expect(read.body.data.morningBriefingTime).toBe("07:45");
    expect(read.body.data.eveningReviewTime).toBe("21:10");
  });

  it("creates and marks a briefing as read without exposing another account's records", async () => {
    const owner = await signUp();
    const other = await signUp();
    await request(app).patch(`${API}/users/me/preferences`).set(bearer(owner.token)).send({ morningBriefingEnabled: true, morningBriefingTime: "00:00" });
    const { createScheduledBriefing } = await import("../../src/modules/assistant/assistant.service.js");
    const id = await createScheduledBriefing(owner.user.id, "morning", new Date());
    expect(id).toBeTruthy();

    const list = await request(app).get(`${API}/assistant/briefings`).set(bearer(owner.token));
    expect(list.status).toBe(200);
    expect(list.body.data).toEqual(expect.arrayContaining([expect.objectContaining({ id, kind: "morning" })]));

    const marked = await request(app).patch(`${API}/assistant/briefings/${id}/read`).set(bearer(owner.token)).send({});
    expect(marked.status).toBe(200);
    expect(marked.body.data.read).toBe(true);
    expect((await request(app).patch(`${API}/assistant/briefings/${id}/read`).set(bearer(other.token)).send({})).status).toBe(404);
  });
});

describe("push subscriptions", () => {
  it("stores subscriptions scoped to an account and supports disconnect", async () => {
    const { token } = await signUp();
    const endpoint = "https://fcm.googleapis.com/fcm/send/subscription-1";
    const keyPair = createECDH("prime256v1");
    keyPair.generateKeys();
    const p256dh = keyPair.getPublicKey().toString("base64url");
    const auth = Buffer.alloc(16, 9).toString("base64url");
    const saved = await request(app).post(`${API}/push/subscriptions`).set(bearer(token)).send({ endpoint, keys: { p256dh, auth } });
    expect(saved.status).toBe(200);
    expect(saved.body.data.subscriptionCount).toBe(1);

    const disconnected = await request(app).post(`${API}/push/unsubscribe`).set(bearer(token)).send({ endpoint });
    expect(disconnected.status).toBe(200);
    expect(disconnected.body.data.subscriptionCount).toBe(0);
  });


  it("rejects arbitrary HTTPS endpoints to prevent server-side request forgery", async () => {
    const { token } = await signUp();
    const response = await request(app).post(`${API}/push/subscriptions`).set(bearer(token)).send({
      endpoint: "https://127.0.0.1/private/metadata",
      keys: { p256dh: "A".repeat(90), auth: Buffer.alloc(16, 9).toString("base64url") },
    });
    expect(response.status).toBe(400);
  });

  it("rejects insecure push endpoints", async () => {
    const { token } = await signUp();
    const response = await request(app).post(`${API}/push/subscriptions`).set(bearer(token)).send({
      endpoint: "http://fcm.googleapis.com/fcm/send",
      keys: { p256dh: "A".repeat(90), auth: "B".repeat(22) },
    });
    expect(response.status).toBe(400);
  });
});


describe("reminder delivery consistency", () => {
  it("removes an obsolete queued push when a reminder is snoozed", async () => {
    const { token, user } = await signUp();
    const created = await request(app).post(`${API}/reminders`).set(bearer(token)).send({
      title: "Review the daily plan",
      dueAt: new Date(Date.now() - 60_000).toISOString(),
    });
    expect(created.status).toBe(201);

    const deliveryId = randomUUID();
    await prisma.$executeRaw`
      INSERT INTO "PushDelivery" ("id", "userId", "reminderId", "dedupeKey", "payload", "status", "attempts", "availableAt", "createdAt", "updatedAt")
      VALUES (
        ${deliveryId}::uuid,
        ${user.id}::uuid,
        ${created.body.data.id}::uuid,
        ${`reminder:${created.body.data.id}:old`} ,
        '{"title":"Review the daily plan","body":"Due"}'::jsonb,
        'pending'::"PushDeliveryStatus",
        0,
        NOW(), NOW(), NOW()
      )
    `;

    const snoozed = await request(app).patch(`${API}/reminders/${created.body.data.id}`).set(bearer(token)).send({ action: "snooze", minutes: 15 });
    expect(snoozed.status).toBe(200);
    expect(new Date(snoozed.body.data.dueAt).getTime()).toBeGreaterThan(Date.now());
    const remaining = await prisma.$queryRaw<Array<{ count: bigint }>>`
      SELECT COUNT(*)::bigint AS count FROM "PushDelivery" WHERE "reminderId" = ${created.body.data.id}::uuid
    `;
    expect(Number(remaining[0]?.count ?? 0n)).toBe(0);
  });
});


describe("background focus completion", () => {
  it("completes an expired running session from the server clock", async () => {
    const { token } = await signUp();
    const created = await request(app).post(`${API}/focus/sessions`).set(bearer(token)).send({
      title: "Deep work",
      mode: "focus",
      plannedMinutes: 1,
    });
    expect(created.status).toBe(201);
    const now = new Date();
    const started = new Date(now.getTime() - 2 * 60_000);
    await prisma.focusSession.update({
      where: { id: created.body.data.id },
      data: { startedAt: started, lastResumedAt: started },
    });

    const { completeExpiredFocusSessions } = await import("../../src/modules/push/push-scheduler.js");
    const updated = await completeExpiredFocusSessions(now);
    expect(updated).toBe(1);
    const session = await prisma.focusSession.findUnique({ where: { id: created.body.data.id } });
    expect(session).toMatchObject({ status: "completed", lastResumedAt: null });
    expect(session?.elapsedSeconds).toBeGreaterThanOrEqual(60);
  });
});
