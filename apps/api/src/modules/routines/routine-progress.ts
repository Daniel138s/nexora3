export type OccurrenceForProgress = {
  occurrenceDate: Date | string;
  status: "planned" | "completed" | "skipped" | "missed";
};

function dateKey(value: Date | string) {
  return typeof value === "string" ? value.slice(0, 10) : value.toISOString().slice(0, 10);
}

/**
 * A pending occurrence today does not break a streak until the day is over.
 * Skipped and missed due occurrences do break it. Future occurrences are ignored.
 */
export function calculateRoutineProgress(occurrences: OccurrenceForProgress[], today: string) {
  const ordered = occurrences
    .map((occurrence) => ({ ...occurrence, date: dateKey(occurrence.occurrenceDate) }))
    .filter((occurrence) => occurrence.date <= today)
    .sort((a, b) => a.date.localeCompare(b.date));

  const due = ordered.filter((occurrence) => !(occurrence.date === today && occurrence.status === "planned"));
  let currentStreak = 0;
  for (let index = due.length - 1; index >= 0; index -= 1) {
    if (due[index]!.status !== "completed") break;
    currentStreak += 1;
  }

  let longestStreak = 0;
  let run = 0;
  for (const occurrence of ordered) {
    if (occurrence.status === "completed") {
      run += 1;
      longestStreak = Math.max(longestStreak, run);
    } else {
      run = 0;
    }
  }

  const windowStart = new Date(`${today}T00:00:00.000Z`);
  windowStart.setUTCDate(windowStart.getUTCDate() - 29);
  const startKey = windowStart.toISOString().slice(0, 10);
  const last30 = ordered.filter((occurrence) => occurrence.date >= startKey);
  const completedLast30Days = last30.filter((occurrence) => occurrence.status === "completed").length;
  const completionRateLast30Days = last30.length === 0 ? 0 : Math.round((completedLast30Days / last30.length) * 100);

  return {
    currentStreak,
    longestStreak,
    completedLast30Days,
    dueLast30Days: last30.length,
    completionRateLast30Days,
  };
}
