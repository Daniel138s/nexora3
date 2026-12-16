import request from "supertest";
import { describe, expect, it } from "vitest";
import { prisma } from "../../src/infrastructure/prisma.js";
import { addDays, localDate, zonedTimeToUtc } from "../../src/common/utils/time.js";
import { API, app, bearer, signUp, useCleanDatabase } from "../helpers.js";

useCleanDatabase();

describe("unified calendar feed", () => {
  it("merges workspace schedule blocks and the current user's connected external events", async () => {
    const user = await signUp();
    await prisma.userPreference.update({
      where: { userId: user.user.id },
      data: { availability: Array.from({ length: 7 }, (_, weekday) => ({ weekday, start: "08:00", end: "20:00" })) },
    });
    const now = Date.now();
    const timezone = "Asia/Tehran";
    const tomorrow = addDays(localDate(new Date(now), timezone), 1);
    const blockStart = zonedTimeToUtc({ ...tomorrow, hour: 10, minute: 0 }, timezone);
    const eventStart = new Date(blockStart.getTime() + 2 * 60 * 60 * 1000);
    const block = await request(app).post(`${API}/schedule/blocks`).set(bearer(user.token)).send({
      title: "Focus block", startsAt: blockStart.toISOString(), endsAt: new Date(blockStart.getTime() + 60 * 60 * 1000).toISOString(),
    });
    expect(block.status).toBe(201);

    const workspace = await prisma.workspace.findFirstOrThrow({ where: { ownerId: user.user.id, type: "personal" }, select: { id: true } });
    const connection = await prisma.calendarConnection.create({
      data: {
        userId: user.user.id, workspaceId: workspace.id, provider: "google", providerAccountId: "feed-account",
        accountEmail: user.user.email, accessTokenCiphertext: "test-ciphertext", refreshTokenCiphertext: "test-refresh-ciphertext",
        tokenExpiresAt: new Date(now + 60 * 60 * 1000), scopes: ["calendar"],
      },
    });
    await prisma.calendarExternalEvent.create({
      data: {
        connectionId: connection.id, providerEventId: "feed-event", calendarId: "primary", title: "External meeting",
        startAt: eventStart, endAt: new Date(eventStart.getTime() + 30 * 60 * 1000), status: "confirmed",
      },
    });

    const response = await request(app).get(`${API}/schedule/calendar?from=${new Date(now).toISOString()}&to=${new Date(now + 48 * 60 * 60 * 1000).toISOString()}`).set(bearer(user.token));
    expect(response.status).toBe(200);
    expect(response.body.data.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "schedule_block", title: "Focus block" }),
      expect.objectContaining({ kind: "external_event", title: "External meeting", source: "google" }),
    ]));
    expect(response.body.data.meta).toMatchObject({ hasMore: false });
  });
});
