import { describe, expect, it } from "vitest";
import { assertCalendarConnectionsFresh, CALENDAR_SYNC_MAX_AGE_MS } from "../../src/modules/calendar/calendar-freshness.js";

const now = new Date("2026-12-16T12:00:00.000Z");
const healthy = {
  status: "active" as const,
  lastSyncedAt: new Date(now.getTime() - 5 * 60_000),
  lastError: null,
  syncLockedAt: null,
};

describe("calendar sync freshness guard", () => {
  it("allows scheduling when there are no connected calendars or all are recently synced", () => {
    expect(() => assertCalendarConnectionsFresh([], now)).not.toThrow();
    expect(() => assertCalendarConnectionsFresh([healthy], now)).not.toThrow();
    expect(() => assertCalendarConnectionsFresh([{ ...healthy, lastSyncedAt: new Date(now.getTime() - CALENDAR_SYNC_MAX_AGE_MS) }], now)).not.toThrow();
  });

  it.each([
    ["never synced", { ...healthy, lastSyncedAt: null }],
    ["older than the sync window", { ...healthy, lastSyncedAt: new Date(now.getTime() - CALENDAR_SYNC_MAX_AGE_MS - 1) }],
    ["with a failed latest sync", { ...healthy, lastError: "provider unavailable" }],
    ["requiring reauthorization", { ...healthy, status: "reauth_required" as const }],
    ["with a future-dated sync timestamp", { ...healthy, lastSyncedAt: new Date(now.getTime() + 3 * 60_000) }],
    ["while a provider sync is in progress", { ...healthy, syncLockedAt: new Date(now.getTime() - 30_000) }],
  ] as const)("blocks schedule writes for a calendar %s", (_label, connection) => {
    try {
      assertCalendarConnectionsFresh([connection], now);
      throw new Error("Expected stale calendar data to block scheduling");
    } catch (error) {
      expect(error).toMatchObject({ statusCode: 409, code: "CALENDAR_SYNC_REQUIRED" });
    }
  });
});
