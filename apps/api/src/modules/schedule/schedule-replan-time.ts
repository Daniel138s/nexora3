import { localDate, planningHorizonEnd } from "../../common/utils/time.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_HORIZON_DAYS = 14;
const MAX_HORIZON_DAYS = 30;

/**
 * Resolve a trigger's requested local end date into the planner's inclusive
 * local-day offset and matching end-exclusive instant. Calendar dates, not
 * elapsed 24-hour durations, define the scope across DST transitions.
 */
export function scheduleReplanHorizon(
  now: Date,
  timezone: string,
  scopeEnds: readonly (Date | null | undefined)[],
): { horizonDays: number; horizonEnd: Date } {
  if (!Number.isFinite(now.getTime())) throw new RangeError("now must be a valid Date");
  const requestedEnd = scopeEnds.reduce((latest, end) => {
    const time = end?.getTime();
    return time !== undefined && Number.isFinite(time) ? Math.max(latest, time) : latest;
  }, 0);
  const requestedOffset = requestedEnd > now.getTime()
    ? (() => {
        const start = localDate(now, timezone);
        const end = localDate(new Date(requestedEnd), timezone);
        return Math.round((Date.UTC(end.year, end.month - 1, end.day) - Date.UTC(start.year, start.month - 1, start.day)) / DAY_MS);
      })()
    : 0;
  const horizonDays = requestedEnd > now.getTime()
    ? Math.max(1, Math.min(MAX_HORIZON_DAYS, requestedOffset))
    : DEFAULT_HORIZON_DAYS;
  return { horizonDays, horizonEnd: planningHorizonEnd(now, timezone, horizonDays) };
}
