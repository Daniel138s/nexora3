/**
 * Pure calendar layout helpers. Intervals use minutes from local midnight so
 * timezone conversion remains the responsibility of the calendar boundary.
 */
export type TimedInterval = {
  id: string;
  startMinutes: number;
  endMinutes: number;
};

export type LaidOutInterval<T extends TimedInterval> = T & {
  column: number;
  columnCount: number;
};

/**
 * Assigns overlapping intervals to side-by-side columns. Non-overlapping
 * clusters reclaim the full width instead of keeping a global column count.
 */
export function layoutOverlappingIntervals<T extends TimedInterval>(items: readonly T[]): LaidOutInterval<T>[] {
  const sorted = items
    .filter((item) => Number.isFinite(item.startMinutes) && Number.isFinite(item.endMinutes) && item.endMinutes > item.startMinutes)
    .slice()
    .sort((a, b) => a.startMinutes - b.startMinutes || b.endMinutes - a.endMinutes || a.id.localeCompare(b.id));

  const result: LaidOutInterval<T>[] = [];
  let cursor = 0;

  while (cursor < sorted.length) {
    const cluster: T[] = [sorted[cursor]!];
    let clusterEnd = sorted[cursor]!.endMinutes;
    cursor += 1;

    while (cursor < sorted.length && sorted[cursor]!.startMinutes < clusterEnd) {
      const item = sorted[cursor]!;
      cluster.push(item);
      clusterEnd = Math.max(clusterEnd, item.endMinutes);
      cursor += 1;
    }

    const columnEnds: number[] = [];
    const positioned: Array<{ item: T; column: number }> = [];

    for (const item of cluster) {
      let column = columnEnds.findIndex((end) => end <= item.startMinutes);
      if (column === -1) column = columnEnds.length;
      columnEnds[column] = item.endMinutes;
      positioned.push({ item, column });
    }

    const columnCount = Math.max(1, columnEnds.length);
    for (const { item, column } of positioned) {
      result.push({ ...item, column, columnCount });
    }
  }

  return result.sort((a, b) => a.startMinutes - b.startMinutes || a.column - b.column);
}

/** Snap a minute offset to the nearest interval and clamp it to a day range. */
export function snapMinutesToInterval(minutes: number, interval = 15, min = 0, max = 23 * 60 + 45): number {
  const safeInterval = Math.max(1, Math.floor(interval));
  const snapped = Math.round(minutes / safeInterval) * safeInterval;
  return Math.min(max, Math.max(min, snapped));
}

export function minutesToClock(minutes: number): string {
  const safe = Math.min(23 * 60 + 59, Math.max(0, Math.floor(minutes)));
  const hours = Math.floor(safe / 60);
  const mins = safe % 60;
  return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
}


/** Returns the union length of intervals, so overlapping blocks are not double-counted. */
export function unionDurationMinutes<T extends TimedInterval>(items: readonly T[]): number {
  const sorted = items
    .filter((item) => Number.isFinite(item.startMinutes) && Number.isFinite(item.endMinutes) && item.endMinutes > item.startMinutes)
    .slice()
    .sort((a, b) => a.startMinutes - b.startMinutes || a.endMinutes - b.endMinutes);

  if (sorted.length === 0) return 0;

  let total = 0;
  let rangeStart = sorted[0]!.startMinutes;
  let rangeEnd = sorted[0]!.endMinutes;

  for (const item of sorted.slice(1)) {
    if (item.startMinutes <= rangeEnd) {
      rangeEnd = Math.max(rangeEnd, item.endMinutes);
    } else {
      total += rangeEnd - rangeStart;
      rangeStart = item.startMinutes;
      rangeEnd = item.endMinutes;
    }
  }

  return Math.round(total + rangeEnd - rangeStart);
}
