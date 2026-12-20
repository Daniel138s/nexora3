import { AppError } from "../../common/errors/app-error.js";
// Calendar sync runs every 15 minutes. A 20-minute window allows one delayed
// worker tick but fails closed rather than scheduling against stale busy time.
export const CALENDAR_SYNC_MAX_AGE_MS = 20 * 60_000;

type CalendarSyncState = {
  status: "active" | "reauth_required" | "revoked";
  lastSyncedAt: Date | null;
  lastError: string | null;
  syncLockedAt: Date | null;
};

export function assertCalendarConnectionsFresh(connections: CalendarSyncState[], now = new Date()): void {
  const stale = connections.some((connection) => connection.status !== "active"
    || !connection.lastSyncedAt
    || now.getTime() - connection.lastSyncedAt.getTime() > CALENDAR_SYNC_MAX_AGE_MS
    || connection.lastSyncedAt.getTime() > now.getTime() + 2 * 60_000
    || connection.lastError !== null
    || (connection.syncLockedAt !== null && now.getTime() - connection.syncLockedAt.getTime() < 10 * 60_000));
  if (!stale) return;

  throw new AppError(
    "A connected calendar is out of date or needs reconnection. Sync or reconnect it before planning or saving schedule changes to avoid conflicts.",
    409,
    { code: "CALENDAR_SYNC_REQUIRED" },
  );
}
