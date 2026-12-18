import request from "supertest";
import { describe, expect, it } from "vitest";
import { prisma } from "../../src/infrastructure/prisma.js";
import { API, app, bearer, signUp, useCleanDatabase } from "../helpers.js";

useCleanDatabase();

describe("external calendar busy-time protection", () => {
  it("rejects a manual schedule block that overlaps a connected provider event", async () => {
    const owner = await signUp();
    const workspace = await request(app).post(`${API}/workspaces`).set(bearer(owner.token)).send({ name: "Calendar Team" });
    const workspaceId = workspace.body.data.id as string;
    const startAt = new Date(Date.now() + 2 * 60 * 60 * 1000);
    const endAt = new Date(startAt.getTime() + 60 * 60 * 1000);
    const connection = await prisma.calendarConnection.create({
      data: {
        userId: owner.user.id,
        workspaceId,
        provider: "google",
        providerAccountId: "google-test-account",
        accountEmail: owner.user.email,
        accessTokenCiphertext: "test-ciphertext",
        refreshTokenCiphertext: "test-refresh-ciphertext",
        tokenExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
        lastSyncedAt: new Date(),
        scopes: ["calendar"],
      },
    });
    await prisma.calendarExternalEvent.create({
      data: {
        connectionId: connection.id,
        providerEventId: "provider-event-1",
        calendarId: "primary",
        title: "Customer meeting",
        startAt,
        endAt,
        status: "confirmed",
      },
    });

    const response = await request(app).post(`${API}/schedule/blocks`).set(bearer(owner.token)).set("x-workspace-id", workspaceId).send({
      title: "Focus work",
      startsAt: startAt.toISOString(),
      endsAt: endAt.toISOString(),
    });
    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("SCHEDULE_CONFLICT");
  });
  it("fails closed when a connected provider calendar is stale or needs reauthorization", async () => {
    const owner = await signUp();
    const workspace = await request(app).post(`${API}/workspaces`).set(bearer(owner.token)).send({ name: "Stale Calendar" });
    const workspaceId = workspace.body.data.id as string;
    const connection = await prisma.calendarConnection.create({
      data: {
        userId: owner.user.id,
        workspaceId,
        provider: "google",
        providerAccountId: "stale-google-account",
        accountEmail: owner.user.email,
        accessTokenCiphertext: "test-ciphertext",
        refreshTokenCiphertext: "test-refresh-ciphertext",
        tokenExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
        status: "active",
        lastSyncedAt: new Date(Date.now() - 30 * 60 * 1000),
        scopes: ["calendar"],
      },
    });
    const startsAt = new Date(Date.now() + 2 * 60 * 60 * 1000);
    const endsAt = new Date(startsAt.getTime() + 60 * 60 * 1000);

    const response = await request(app).post(`${API}/schedule/blocks`).set(bearer(owner.token)).set("x-workspace-id", workspaceId).send({
      title: "Focus work",
      startsAt: startsAt.toISOString(),
      endsAt: endsAt.toISOString(),
    });
    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("CALENDAR_SYNC_REQUIRED");
    expect(await prisma.scheduleBlock.count({ where: { userId: owner.user.id } })).toBe(0);
    expect(await prisma.calendarConnection.findUniqueOrThrow({ where: { id: connection.id } })).toMatchObject({ status: "active" });
  });

  it("keeps provider event details private to the member who connected the account", async () => {
    const owner = await signUp();
    const member = await signUp();
    await prisma.user.update({ where: { id: member.user.id }, data: { emailVerifiedAt: new Date() } });
    const workspace = await request(app).post(`${API}/workspaces`).set(bearer(owner.token)).send({ name: "Private Calendar" });
    const workspaceId = workspace.body.data.id as string;
    const invitation = await request(app).post(`${API}/workspaces/${workspaceId}/invitations`).set(bearer(owner.token)).send({ email: member.user.email, role: "member" });
    await request(app).post(`${API}/workspaces/invitations/accept`).set(bearer(member.token)).send({ token: invitation.body.data.token });
    const connection = await prisma.calendarConnection.create({
      data: {
        userId: owner.user.id, workspaceId, provider: "google", providerAccountId: "private-google-account",
        accountEmail: owner.user.email, accessTokenCiphertext: "test-ciphertext", refreshTokenCiphertext: "test-refresh-ciphertext",
        tokenExpiresAt: new Date(Date.now() + 60 * 60 * 1000), scopes: ["calendar"],
      },
    });
    await prisma.calendarExternalEvent.create({
      data: {
        connectionId: connection.id, providerEventId: "private-event", calendarId: "primary", title: "Private appointment",
        startAt: new Date(Date.now() + 60 * 60 * 1000), endAt: new Date(Date.now() + 90 * 60 * 1000), status: "confirmed",
      },
    });

    const list = await request(app).get(`${API}/integrations/calendars`).set(bearer(member.token)).set("x-workspace-id", workspaceId);
    expect(list.status).toBe(200);
    expect(list.body.data).toHaveLength(0);
    const events = await request(app).get(`${API}/integrations/calendars/${connection.id}/events`).set(bearer(member.token)).set("x-workspace-id", workspaceId);
    expect(events.status).toBe(404);
  });

});
