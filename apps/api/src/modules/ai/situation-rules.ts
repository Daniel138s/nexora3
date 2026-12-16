export type SituationSignal = {
  id: string;
  kind: "attention" | "positive" | "pattern";
  confidence: "high" | "medium";
  evidence: Record<string, number | string | null>;
};

export type SituationInput = {
  now: Date;
  overdueTasks: number;
  completedTasksLast7Days: number;
  completedTasksPrevious7Days: number;
  dueTodayTasks: number;
  plannedMinutesToday: number;
  dailyCapacityMinutes: number;
  routineStatuses: string[];
  focusSessions: Array<{ startedAt: Date; elapsedSeconds: number; qualityRating: number | null }>;
  timezone: string;
};

function focusWindow(date: Date, timezone: string): string {
  const hour = Number(new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone,
    hour: "2-digit",
    hourCycle: "h23",
  }).format(date));
  if (hour >= 6 && hour < 10) return "morning";
  if (hour >= 10 && hour < 14) return "late_morning";
  if (hour >= 14 && hour < 18) return "afternoon";
  if (hour >= 18 && hour < 22) return "evening";
  return "other";
}

/**
 * Converts verified workspace facts into small, evidence-backed observations.
 * It deliberately avoids guessing mood, motivation, health, or personality.
 */
export function deriveSituationSignals(input: SituationInput) {
  const completedRoutines = input.routineStatuses.filter((status) => status === "completed").length;
  const missedRoutines = input.routineStatuses.filter((status) => status === "missed" || status === "skipped").length;
  const observedRoutines = completedRoutines + missedRoutines;
  const routineRate = observedRoutines >= 5
    ? Math.round((completedRoutines / observedRoutines) * 100)
    : null;

  const ratedSessions = input.focusSessions.filter((session) => session.qualityRating !== null);
  const averageFocusMinutes = input.focusSessions.length
    ? Math.round(input.focusSessions.reduce((sum, session) => sum + session.elapsedSeconds, 0) / input.focusSessions.length / 60)
    : null;
  const averageFocusQuality = ratedSessions.length
    ? Number((ratedSessions.reduce((sum, session) => sum + (session.qualityRating ?? 0), 0) / ratedSessions.length).toFixed(1))
    : null;

  const focusByWindow = new Map<string, { count: number; ratingTotal: number }>();
  for (const session of ratedSessions) {
    const key = focusWindow(session.startedAt, input.timezone);
    const item = focusByWindow.get(key) ?? { count: 0, ratingTotal: 0 };
    item.count += 1;
    item.ratingTotal += session.qualityRating ?? 0;
    focusByWindow.set(key, item);
  }
  const reliableFocusWindows = [...focusByWindow.entries()]
    .filter(([, value]) => value.count >= 3)
    .map(([window, value]) => ({ window, samples: value.count, average: value.ratingTotal / value.count }))
    .sort((a, b) => b.average - a.average);
  const strongestFocusWindow = reliableFocusWindows[0] ?? null;
  const secondFocusWindow = reliableFocusWindows[1] ?? null;
  const focusWindowDifference = strongestFocusWindow && secondFocusWindow
    ? strongestFocusWindow.average - secondFocusWindow.average
    : 0;

  const signals: SituationSignal[] = [];
  if (input.overdueTasks > 0) {
    signals.push({
      id: "overdue_work",
      kind: "attention",
      confidence: "high",
      evidence: { overdueTasks: input.overdueTasks },
    });
  }
  if (input.plannedMinutesToday > input.dailyCapacityMinutes) {
    signals.push({
      id: "daily_capacity_pressure",
      kind: "attention",
      confidence: "high",
      evidence: {
        plannedMinutes: input.plannedMinutesToday,
        capacityMinutes: input.dailyCapacityMinutes,
        excessMinutes: input.plannedMinutesToday - input.dailyCapacityMinutes,
      },
    });
  }
  if (routineRate !== null) {
    signals.push({
      id: routineRate < 50 ? "routine_consistency_needs_support" : routineRate >= 80 ? "routine_consistency_strong" : "routine_consistency_mixed",
      kind: routineRate < 50 ? "attention" : routineRate >= 80 ? "positive" : "pattern",
      confidence: "medium",
      evidence: { completionRatePercent: routineRate, completed: completedRoutines, missedOrSkipped: missedRoutines, windowDays: 14 },
    });
  }
  if (strongestFocusWindow && secondFocusWindow && ratedSessions.length >= 6 && focusWindowDifference >= 0.5) {
    signals.push({
      id: "focus_window_pattern",
      kind: "pattern",
      confidence: "medium",
      evidence: {
        strongestWindow: strongestFocusWindow.window,
        averageQuality: Number(strongestFocusWindow.average.toFixed(1)),
        samples: strongestFocusWindow.samples,
        ratedSessions: ratedSessions.length,
        comparisonAverageQuality: Number(secondFocusWindow.average.toFixed(1)),
        qualityDifference: Number(focusWindowDifference.toFixed(1)),
        windowDays: 30,
      },
    });
  }
  if (input.completedTasksLast7Days >= 3 && input.completedTasksLast7Days >= input.completedTasksPrevious7Days + 2) {
    signals.push({
      id: "completion_activity_up",
      kind: "positive",
      confidence: "high",
      evidence: {
        current7Days: input.completedTasksLast7Days,
        previous7Days: input.completedTasksPrevious7Days,
      },
    });
  } else if (input.completedTasksPrevious7Days >= 3 && input.completedTasksLast7Days <= input.completedTasksPrevious7Days - 2) {
    signals.push({
      id: "completion_activity_changed",
      kind: "pattern",
      confidence: "high",
      evidence: {
        current7Days: input.completedTasksLast7Days,
        previous7Days: input.completedTasksPrevious7Days,
      },
    });
  }

  return {
    generatedAt: input.now.toISOString(),
    timezone: input.timezone,
    evidenceWindows: { taskCompletionsDays: 7, routineDays: 14, focusDays: 30 },
    metrics: {
      overdueTasks: input.overdueTasks,
      completedTasksLast7Days: input.completedTasksLast7Days,
      completedTasksPrevious7Days: input.completedTasksPrevious7Days,
      dueTodayTasks: input.dueTodayTasks,
      plannedMinutesToday: input.plannedMinutesToday,
      dailyCapacityMinutes: input.dailyCapacityMinutes,
      routineObservations: observedRoutines,
      routineCompletionRatePercent: routineRate,
      focusSessionsLast30Days: input.focusSessions.length,
      averageFocusMinutes,
      averageFocusQuality,
    },
    signals: signals.slice(0, 5),
    interpretationRules: [
      "Signals are observations from saved NEXORA data, not a diagnosis or a complete picture of the user's life.",
      "Do not infer mood, motivation, health, or character from task completion or routine statistics.",
      "When sample counts are small, describe the pattern as uncertain or omit it.",
      "The user's current message can correct or override any inference from older data.",
    ],
  };
}

