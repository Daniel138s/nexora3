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
      nextSyncToken: "sync-token-v1",
    };
    const fetchMock = vi.fn(async (_input: RequestInfo | URL) => new Response(JSON.stringify(payload), {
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
    expect(secondSync).toMatchObject({ fetched: 2, upserted: 0, cancelled: 0, changedCount: 0, fullSync: false });
    expect(await prisma.calendarExternalEvent.count({ where: { connectionId: connection.id } })).toBe(4);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(new URL(String(fetchMock.mock.calls[1]?.[0])).searchParams.get("syncToken")).toBe("sync-token-v1");
    expect(new URL(String(fetchMock.mock.calls[1]?.[0])).searchParams.has("timeMin")).toBe(false);
    expect(new URL(String(fetchMock.mock.calls[1]?.[0])).searchParams.has("timeMax")).toBe(false);
  });

  it("falls back to a full Google sync when the provider returns 410 GONE", async () => {
    const { user } = await signUp({ timezone: "Europe/Berlin" });
    const workspace = await prisma.workspace.findFirstOrThrow({ where: { ownerId: user.id, type: "personal" } });
    const connection = await prisma.calendarConnection.create({
      data: {
        userId: user.id,
        workspaceId: workspace.id,
        provider: "google",
        providerAccountId: "sync-410-account",
        accountEmail: user.email,
        accessTokenCiphertext: encryptIntegrationSecret("sync-410-access-token"),
        refreshTokenCiphertext: encryptIntegrationSecret("sync-410-refresh-token"),
        tokenExpiresAt: new Date(Date.now() + 60 * 60_000),
        googleSyncToken: "expired-cursor",
        scopes: ["calendar"],
      },
    });
    const startAt = new Date(Date.now() + 2 * 60 * 60_000);
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: "syncTokenExpired" }), { status: 410 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ items: [googleEvent("event-after-410", "Recovered", startAt)], nextSyncToken: "fresh-cursor" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await syncCalendarConnection(user.id, workspace.id, connection.id);
    expect(result).toMatchObject({ fullSync: true, fetched: 1, changedCount: 1 });
    const firstUrl = new URL(String(fetchMock.mock.calls[0]?.[0]));
    const fullUrl = new URL(String(fetchMock.mock.calls[1]?.[0]));
    expect(firstUrl.searchParams.get("syncToken")).toBe("expired-cursor");
    expect(fullUrl.searchParams.has("syncToken")).toBe(false);
    expect(fullUrl.searchParams.has("timeMin")).toBe(true);
    expect(fullUrl.searchParams.has("timeMax")).toBe(true);
    expect(await prisma.calendarConnection.findUniqueOrThrow({ where: { id: connection.id } })).toMatchObject({ googleSyncToken: "fresh-cursor" });
  });

  it("uses Microsoft deltaLink after the initial delta sync", async () => {
    const { user } = await signUp({ timezone: "Europe/Berlin" });
    const workspace = await prisma.workspace.findFirstOrThrow({ where: { ownerId: user.id, type: "personal" } });
    const connection = await prisma.calendarConnection.create({
      data: {
        userId: user.id,
        workspaceId: workspace.id,
        provider: "microsoft",
        providerAccountId: "delta-account",
        accountEmail: user.email,
        accessTokenCiphertext: encryptIntegrationSecret("delta-access-token"),
        refreshTokenCiphertext: encryptIntegrationSecret("delta-refresh-token"),
        tokenExpiresAt: new Date(Date.now() + 60 * 60_000),
        scopes: ["Calendars.ReadWrite"],
      },
    });
    const startAt = new Date(Date.now() + 3 * 60 * 60_000);
    const microsoftEvent = (subject: string) => ({
      id: "graph-event-1",
      subject,
      start: { dateTime: startAt.toISOString(), timeZone: "UTC" },
      end: { dateTime: new Date(startAt.getTime() + 30 * 60_000).toISOString(), timeZone: "UTC" },
      isAllDay: false,
      isCancelled: false,
      "@odata.etag": `etag-${subject}`,
      lastModifiedDateTime: new Date().toISOString(),
    });
    const firstDelta = "https://graph.microsoft.com/v1.0/me/calendarView/delta?$deltatoken=first";
    const secondDelta = "https://graph.microsoft.com/v1.0/me/calendarView/delta?$deltatoken=second";
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ value: [microsoftEvent("Initial")], "@odata.deltaLink": firstDelta }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ value: [microsoftEvent("Changed")], "@odata.deltaLink": secondDelta }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const first = await syncCalendarConnection(user.id, workspace.id, connection.id);
    const second = await syncCalendarConnection(user.id, workspace.id, connection.id);
    expect(first.fullSync).toBe(true);
    expect(second).toMatchObject({ fullSync: false, changedCount: 1 });
    expect(String(fetchMock.mock.calls[1]?.[0])).toBe(firstDelta);
    expect(await prisma.calendarConnection.findUniqueOrThrow({ where: { id: connection.id } })).toMatchObject({ microsoftDeltaLink: secondDelta });
    expect(await prisma.calendarExternalEvent.findUniqueOrThrow({
      where: { connectionId_providerEventId: { connectionId: connection.id, providerEventId: "graph-event-1" } },
    })).toMatchObject({ title: "Changed" });
  });
});
