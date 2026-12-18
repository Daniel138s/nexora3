import { AppError } from "../../common/errors/app-error.js";
import type { CalendarProviderName } from "./calendar.schema.js";

/**
 * A bounded provider sync must fail closed when the provider still advertises
 * another page. Treating a truncated result as a successful sync can make busy
 * periods invisible and allow a conflicting schedule write.
 */
export function assertCalendarSyncPaginationComplete(provider: CalendarProviderName, hasMore: boolean): void {
  if (!hasMore) return;
  const providerName = provider === "google" ? "Google Calendar" : "Microsoft Outlook";
  throw new AppError(
    `${providerName} returned more events than could be synchronized in one pass; retry the sync before scheduling against this calendar.`,
    502,
    { code: "CALENDAR_SYNC_INCOMPLETE" },
  );
}
