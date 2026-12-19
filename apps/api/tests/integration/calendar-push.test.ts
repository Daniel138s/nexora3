import { afterEach, describe, expect, it, vi } from "vitest";
import { env } from "../../src/config/env.js";
import { prisma } from "../../src/infrastructure/prisma.js";
import { encryptIntegrationSecret } from "../../src/modules/calendar/calendar-crypto.js";
import { hashCalendarPushSecret } from "../../src/modules/calendar/calendar-push.js";
import { receiveGoogleCalendarPush } from "../../src/modules/calendar/calendar.service.js";
import { signUp, useCleanDatabase } from "../helpers.js";

useCleanDatabase();
afterEach(() => {
  vi.unstubAllGlobals();
  env.CALENDAR_PUSH_ENABLED = false;
  env.CALENDAR_WEBHOOK_PUBLIC_URL = undefined;
});

describe("calendar provider push integration", () => {
  it("authenticates the webhook and coalesces duplicate deliveries into one dirty job", async () => {
    env.CALENDAR_PUSH_ENABLED = true;
    env.CALENDAR_WEBHOOK_PUBLIC_URL = "https://calendar.test.example";
    const { user } = await signUp({ timezone: "Europe/Berlin" });
    const workspace = await prisma.workspace.findFirstOrThrow({ where: { ownerId: user.id, type: "personal" } });
    const connection = await prisma.calendarConnection.create({
      data: {
        userId: user.id,
        workspaceId: workspace.id,
        provider: "google",
        providerAccountId: "push-integration-account",
        accountEmail: user.email,
        accessTokenCiphertext: encryptIntegrationSecret("push-integration-access-token"),
        refreshTokenCiphertext: encryptIntegrationSecret("push-integration-refresh-token"),
        tokenExpiresAt: new Date(Date.now() + 60 * 60_000),
        scopes: ["calendar"],
      },
    });
    const secret = "integration-google-channel-secret";
    await prisma.calendarWatch.create({
      data: {
        connectionId: connection.id,
        channelId: "integration-google-channel",
        resourceId: "integration-google-resource",
        expiresAt: new Date(Date.now() + 60 * 60_000),
        tokenHash: hashCalendarPushSecret(secret),
      },
    });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const headers = {
      "x-goog-channel-id": "integration-google-channel",
      "x-goog-resource-id": "integration-google-resource",
      "x-goog-channel-token": secret,
    };

    expect(await receiveGoogleCalendarPush(headers)).toBe(true);
    expect(await receiveGoogleCalendarPush(headers)).toBe(true);
    const jobs = await prisma.calendarSyncJob.findMany({ where: { connectionId: connection.id } });
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ status: "pending", revision: 2, attempts: 0 });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
