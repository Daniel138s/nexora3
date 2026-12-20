import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hashCalendarPushSecret, isSafeMicrosoftDeltaUrl, parseMicrosoftNotifications, verifyCalendarPushSecret } from "../../src/modules/calendar/calendar-push.js";

const mocks = vi.hoisted(() => ({
  findWatch: vi.fn(),
  findConnections: vi.fn(),
  createWatch: vi.fn(),
  findWatches: vi.fn(),
  deleteWatches: vi.fn(),
  updateConnection: vi.fn(),
  executeRaw: vi.fn(),
  uniqueJobs: new Set<string>(),
}));

vi.mock("../../src/modules/calendar/calendar-crypto.js", () => ({
  decryptIntegrationSecret: (value: string) => value,
  encryptIntegrationSecret: (value: string) => value,
}));

vi.mock("../../src/infrastructure/prisma.js", () => ({
  prisma: {
    calendarWatch: {
      findUnique: mocks.findWatch,
      create: mocks.createWatch,
      findMany: mocks.findWatches,
      deleteMany: mocks.deleteWatches,
    },
    calendarConnection: { findMany: mocks.findConnections, update: mocks.updateConnection },
    $executeRaw: mocks.executeRaw,
  },
}));

describe("calendar push authentication and dirty queue", () => {
  afterEach(() => vi.unstubAllEnvs());

  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("CALENDAR_PUSH_ENABLED", "true");
    vi.stubEnv("CALENDAR_WEBHOOK_PUBLIC_URL", "https://api.example.test");
    mocks.findWatch.mockReset();
    mocks.findConnections.mockReset();
    mocks.createWatch.mockReset();
    mocks.findWatches.mockReset();
    mocks.deleteWatches.mockReset();
    mocks.updateConnection.mockReset();
    mocks.executeRaw.mockReset();
    mocks.uniqueJobs.clear();
    mocks.executeRaw.mockImplementation(async (_strings: TemplateStringsArray, ...values: unknown[]) => {
      // The real statement is INSERT .. ON CONFLICT(connectionId), so duplicate
      // notifications update the singleton connection job rather than adding rows.
      mocks.uniqueJobs.add(String(values[1]));
      return 1;
    });
  });

  it("compares only hashed secrets and rejects malformed or incorrect tokens", () => {
    const hash = hashCalendarPushSecret("random-channel-secret");
    expect(verifyCalendarPushSecret(hash, "random-channel-secret")).toBe(true);
    expect(verifyCalendarPushSecret(hash, "wrong-secret")).toBe(false);
    expect(verifyCalendarPushSecret("not-a-hash", "random-channel-secret")).toBe(false);
  });

  it("accepts a valid Google notification and coalesces repeated deliveries into one connection job", async () => {
    const secret = "google-channel-secret";
    mocks.findWatch.mockResolvedValue({
      id: "watch-1",
      connectionId: "connection-1",
      channelId: "channel-1",
      resourceId: "resource-1",
      expiresAt: new Date(Date.now() + 60_000),
      tokenHash: hashCalendarPushSecret(secret),
      connection: { id: "connection-1", provider: "google", status: "active" },
    });
    const { receiveGoogleCalendarPush } = await import("../../src/modules/calendar/calendar.service.js");
    const headers = {
      "x-goog-channel-id": "channel-1",
      "x-goog-resource-id": "resource-1",
      "x-goog-channel-token": secret,
    };

    expect(await receiveGoogleCalendarPush(headers)).toBe(true);
    expect(await receiveGoogleCalendarPush(headers)).toBe(true);
    expect(mocks.executeRaw).toHaveBeenCalledTimes(2);
    expect(mocks.uniqueJobs.size).toBe(1);
    expect(String(mocks.executeRaw.mock.calls[0]?.[0])).toContain("ON CONFLICT (\"connectionId\")");
  });

  it("rejects an invalid Google notification without creating a dirty job", async () => {
    mocks.findWatch.mockResolvedValue({
      id: "watch-1",
      connectionId: "connection-1",
      channelId: "channel-1",
      resourceId: "resource-1",
      expiresAt: new Date(Date.now() + 60_000),
      tokenHash: hashCalendarPushSecret("valid-secret"),
      connection: { id: "connection-1", provider: "google", status: "active" },
    });
    const { receiveGoogleCalendarPush } = await import("../../src/modules/calendar/calendar.service.js");
    expect(await receiveGoogleCalendarPush({
      "x-goog-channel-id": "channel-1",
      "x-goog-resource-id": "wrong-resource",
      "x-goog-channel-token": "invalid-secret",
    })).toBe(false);
    expect(mocks.executeRaw).not.toHaveBeenCalled();
  });

  it("renews due push watches and replaces the stored secret with only its hash", async () => {
    const connection = {
      id: "connection-renew",
      provider: "microsoft",
      calendarId: "primary",
      status: "active",
      accessTokenCiphertext: "fresh-access",
      refreshTokenCiphertext: "refresh-ciphertext",
      tokenExpiresAt: new Date(Date.now() + 60 * 60_000),
      workspace: { timezone: "Europe/Berlin" },
      watches: [{ id: "old-watch", channelId: "old-subscription", resourceId: "me/events", expiresAt: new Date(Date.now() + 30_000), tokenHash: "old-hash" }],
    };
    mocks.findConnections.mockResolvedValue([connection]);
    mocks.findWatches.mockResolvedValue(connection.watches);
    mocks.createWatch.mockImplementation(async ({ data }: { data: { tokenHash: string; channelId: string } }) => ({ id: "new-watch", ...data }));
    const fetchMock = vi.fn((_input: RequestInfo | URL, _init?: RequestInit) => {
      if (fetchMock.mock.calls.length === 1) {
        return Promise.resolve(new Response(JSON.stringify({ id: "new-subscription", resource: "me/events", expirationDateTime: new Date(Date.now() + 24 * 60 * 60_000).toISOString() }), { status: 201 }));
      }
      return Promise.resolve(new Response(null, { status: 204 }));
    });
    vi.stubGlobal("fetch", fetchMock);
    const { renewCalendarWatches } = await import("../../src/modules/calendar/calendar.service.js");

    await expect(renewCalendarWatches()).resolves.toMatchObject({ checked: 1, renewed: 1, skipped: false });
    expect(mocks.createWatch).toHaveBeenCalledTimes(1);
    const stored = mocks.createWatch.mock.calls[0]?.[0].data;
    const requestBody = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as { clientState: string };
    expect(stored.tokenHash).toBe(hashCalendarPushSecret(requestBody.clientState));
    expect(stored.tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(stored.tokenHash).not.toBe(requestBody.clientState);
    expect(stored.channelId).toBe("new-subscription");
    expect(mocks.deleteWatches).toHaveBeenCalledWith({ where: { id: "old-watch", connectionId: "connection-renew" } });
  });

  it("accepts only trusted Microsoft Graph delta links and valid notification envelopes", () => {
    expect(isSafeMicrosoftDeltaUrl("https://graph.microsoft.com/v1.0/me/calendarView/delta?$deltatoken=x")).toBe(true);
    expect(isSafeMicrosoftDeltaUrl("https://attacker.example/v1.0/me/calendarView/delta")).toBe(false);
    expect(isSafeMicrosoftDeltaUrl("http://graph.microsoft.com/v1.0/me/calendarView/delta")).toBe(false);
    expect(isSafeMicrosoftDeltaUrl("https://graph.microsoft.com/v1.0/me/messages")).toBe(false);
    expect(parseMicrosoftNotifications({ value: [{ subscriptionId: "s1", clientState: "secret" }, null, "bad"] })).toHaveLength(1);
    expect(parseMicrosoftNotifications({ value: "not-an-array" })).toEqual([]);
  });
});
