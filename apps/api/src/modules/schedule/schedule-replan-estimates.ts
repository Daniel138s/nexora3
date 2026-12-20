/**
 * Convert the task's total estimate to the remaining planner estimate. Fixed
 * blocks already occupy the planner's calendar, so their minutes are deducted
 * here exactly once; the pure planner must receive this remaining value.
 */
export function remainingEstimateMinutes(
  totalEstimateMinutes: number | null,
  fixedMinutes: number,
  movableMinutes: number,
): number | null {
  if (totalEstimateMinutes === null) {
    return fixedMinutes > 0 ? 0 : movableMinutes > 0 ? movableMinutes : null;
  }
  return Math.max(0, totalEstimateMinutes - fixedMinutes);
}
