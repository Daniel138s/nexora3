import { afterEach, describe, expect, it, vi } from "vitest";
import { prisma } from "../../src/infrastructure/prisma.js";
import { encryptIntegrationSecret } from "../../src/modules/calendar/calendar-crypto.js";
import { syncCalendarConnection } from "../../src/modules/calendar/calendar.service.js";
import { signUp, useCleanDatabase } from "../helpers.js";

useCleanDatabase();
afterEach(() => vi.unstubAllGlobals());

function googleEvent(id: string, title: string, startAt: Date) {
  return {
    id,
    summary: title,
    status: "confirmed",
    start: { dateTime: startAt.toISOString() },
    end: { dateTime: new Date(startAt.getTime() + 30 * 60_000).toISOString() },
    updated: new Date().toISOString(),
  };
}

describe("external calendar synchronization reconciliation", () => {
  it("upserts provider events idempotently and cancels cached events removed upstream", async () => {
    const { user } = await signUp({ timezone: "Europe/Berlin" });
    const workspace = await prisma.workspace.findFirstOrThrow({ where: { ownerId: user.id, type: "personal" } });
    const now = Date.now();
    const existingStart = new Date(now + 2 * 24 * 60 * 60_000);
    const deletedStart = new Date(now + 3 * 24 * 60 * 60_000);
    const outsideRangeStart = new Date(now + 200 * 24 * 60 * 60_000);
    const connection = await prisma.calendarConnection.create({
      data: {
        userId: user.id,
        workspaceId: workspace.id,
        provider: "google",
        providerAccountId: "sync-test-account",
        accountEmail: user.email,
        accessTokenCiphertext: encryptIntegrationSecret("sync-test-access-token"),
        refreshTokenCiphertext: encryptIntegrationSecret("sync-test-refresh-token"),
        tokenExpiresAt: new Date(now + 60 * 60_000),
        scopes: ["calendar"],
      },
    });
    await prisma.calendarExternalEvent.createMany({
      data: [
        {
          connectionId: connection.id,
          providerEventId: "provider-event-kept",
          calendarId: "primary",
          title: "Old title",
          startAt: existingStart,
          endAt: new Date(existingStart.getTime() + 30 * 60_000),
          status: "confirmed",
        },
        {
          connectionId: connection.id,
          providerEventId: "provider-event-deleted",
          calendarId: "primary",
          title: "Removed upstream",
          startAt: deletedStart,
          endAt: new Date(deletedStart.getTime() + 30 * 60_000),
          status: "confirmed",
        },
        {
          connectionId: connection.id,
          providerEventId: "provider-event-outside-range",
          calendarId: "primary",
          title: "Outside sync window",
          startAt: outsideRangeStart,
          endAt: new Date(outsideRangeStart.getTime() + 30 * 60_000),
          status: "confirmed",
        },
      ],
    });

    const payload = {
      items: [
        googleEvent("provider-event-kept", "Updated title", existingStart),
        googleEvent("provider-event-added", "New provider event", new Date(now + 4 * 24 * 60 * 60_000)),
      ],
    };
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(payload), {
      status: 200,
      headers: { "content-type": "application/json" },
    }));
    vi.stubGlobal("fetch", fetchMock);

    const firstSync = await syncCalendarConnection(user.id, workspace.id, connection.id);
    expect(firstSync).toMatchObject({ fetched: 2, upserted: 2, cancelled: 1 });
    expect(await prisma.calendarExternalEvent.count({ where: { connectionId: connection.id } })).toBe(4);
    expect(await prisma.calendarExternalEvent.findUniqueOrThrow({
      where: { connectionId_providerEventId: { connectionId: connection.id, providerEventId: "provider-event-kept" } },
    })).toMatchObject({ title: "Updated title", status: "confirmed" });
    expect(await prisma.calendarExternalEvent.findUniqueOrThrow({
      where: { connectionId_providerEventId: { connectionId: connection.id, providerEventId: "provider-event-deleted" } },
    })).toMatchObject({ title: "Removed upstream", status: "cancelled" });
    expect(await prisma.calendarExternalEvent.findUniqueOrThrow({
      where: { connectionId_providerEventId: { connectionId: connection.id, providerEventId: "provider-event-outside-range" } },
    })).toMatchObject({ status: "confirmed" });

    const secondSync = await syncCalendarConnection(user.id, workspace.id, connection.id);
    expect(secondSync).toMatchObject({ fetched: 2, upserted: 2, cancelled: 0 });
    expect(await prisma.calendarExternalEvent.count({ where: { connectionId: connection.id } })).toBe(4);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
