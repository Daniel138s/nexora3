import { buildPersonalLearningProfile, type LearningTaskObservation, type PersonalLearningProfile } from "./personal-learning.js";
export type DemandLevel = "low" | "medium" | "high";
export type FocusWindowId = "morning" | "midday" | "afternoon" | "evening";

export type FocusObservation = {
  taskId: string | null;
  mode: "focus" | "short_break" | "long_break";
  status: "running" | "paused" | "completed" | "abandoned";
  elapsedSeconds: number;
  startedAt: Date;
  qualityRating: number | null;
  distractionCount: number;
};

export type CompletedTaskObservation = {
  id: string;
  status: "todo" | "in_progress" | "done" | "cancelled";
  estimatedMinutes: number | null;
  completedAt: Date | null;
  energyRequirement: DemandLevel;
  focusRequirement: DemandLevel;
};

export type FocusWindow = {
  id: FocusWindowId;
  label: string;
  startHour: number;
  endHour: number;
  averageRating: number | null;
  averageDistractions: number | null;
  score: number | null;
  sampleCount: number;
};

export type DurationCalibration = {
  energyRequirement: DemandLevel;
  focusRequirement: DemandLevel;
  sampleTasks: number;
  averageActualToEstimateRatio: number;
  correctionFactor: number;
  direction: "increase" | "decrease" | "stable";
};

export type AdaptiveProfile = {
  confidence: "low" | "learning" | "high";
  observationDays: number;
  completedFocusSessions: number;
  ratedFocusSessions: number;
  completedTasksWithTimeData: number;
  bestFocusWindow: FocusWindowId | null;
  focusWindows: FocusWindow[];
  durationCalibrations: DurationCalibration[];
  recommendations: string[];
  learning: PersonalLearningProfile;
};

const WINDOW_DEFINITIONS: Array<Pick<FocusWindow, "id" | "label" | "startHour" | "endHour">> = [
  { id: "morning", label: "Morning", startHour: 6, endHour: 10 },
  { id: "midday", label: "Late morning", startHour: 10, endHour: 14 },
  { id: "afternoon", label: "Afternoon", startHour: 14, endHour: 18 },
  { id: "evening", label: "Evening", startHour: 18, endHour: 22 },
];

function localHour(date: Date, timezone: string): number | null {
  try {
    const value = new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone,
      hour: "2-digit",
      hourCycle: "h23",
    }).formatToParts(date).find((part) => part.type === "hour")?.value;
    const hour = Number(value);
    return Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : null;
  } catch {
    return null;
  }
}

function windowForHour(hour: number): FocusWindowId | null {
  return WINDOW_DEFINITIONS.find((window) => hour >= window.startHour && hour < window.endHour)?.id ?? null;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}


export function buildAdaptiveProfile(input: {
  timezone: string;
  now?: Date;
  sessions: FocusObservation[];
  tasks: CompletedTaskObservation[];
}): AdaptiveProfile {
  const now = input.now ?? new Date();
  const cutoff = now.getTime() - 180 * 24 * 60 * 60 * 1000;
  const sessions = input.sessions.filter((session) =>
    session.mode === "focus" &&
    session.status === "completed" &&
    session.startedAt instanceof Date &&
    Number.isFinite(session.startedAt.getTime()) &&
    session.startedAt.getTime() >= cutoff &&
    session.startedAt.getTime() <= now.getTime() &&
    session.elapsedSeconds >= 5 * 60,
  );
  const ratedSessions = sessions.filter((session) =>
    Number.isInteger(session.qualityRating) && session.qualityRating !== null && session.qualityRating >= 1 && session.qualityRating <= 5,
  );

  const groupedWindows = new Map<FocusWindowId, FocusObservation[]>();
  for (const window of WINDOW_DEFINITIONS) groupedWindows.set(window.id, []);
  for (const session of ratedSessions) {
    const hour = localHour(session.startedAt, input.timezone);
    if (hour === null) continue;
    const id = windowForHour(hour);
    if (id) groupedWindows.get(id)!.push(session);
  }

  const focusWindows: FocusWindow[] = WINDOW_DEFINITIONS.map((definition) => {
    const items = groupedWindows.get(definition.id) ?? [];
    if (items.length === 0) return { ...definition, averageRating: null, averageDistractions: null, score: null, sampleCount: 0 };
    const averageRating = items.reduce((sum, item) => sum + (item.qualityRating ?? 0), 0) / items.length;
    const averageDistractions = items.reduce((sum, item) => sum + Math.max(0, item.distractionCount), 0) / items.length;
    const score = Math.round(clamp(averageRating * 20 - averageDistractions * 2.5, 0, 100));
    return {
      ...definition,
      averageRating: Math.round(averageRating * 10) / 10,
      averageDistractions: Math.round(averageDistractions * 10) / 10,
      score,
      sampleCount: items.length,
    };
  });

  const reliableWindows = focusWindows.filter((window) => window.sampleCount >= 3 && window.score !== null);
  const best = reliableWindows.length > 0
    ? [...reliableWindows].sort((a, b) => (b.score ?? 0) - (a.score ?? 0) || a.startHour - b.startHour)[0]!
    : null;

  const sessionsByTask = new Map<string, FocusObservation[]>();
  for (const session of sessions) {
    if (!session.taskId) continue;
    const items = sessionsByTask.get(session.taskId) ?? [];
    items.push(session);
    sessionsByTask.set(session.taskId, items);
  }
  const learningObservations: LearningTaskObservation[] = [];
  let completedTasksWithTimeData = 0;
  for (const task of input.tasks) {
    if (task.status !== "done" || !task.estimatedMinutes || task.estimatedMinutes <= 0) continue;
    if (!task.completedAt || !Number.isFinite(task.completedAt.getTime()) || task.completedAt.getTime() > now.getTime()) continue;
    // Only focus sessions completed before the task itself was completed count
    // toward its observed effort. Later revision sessions must not distort it.
    const taskSessions = (sessionsByTask.get(task.id) ?? []).filter((session) => session.startedAt.getTime() <= task.completedAt!.getTime());
    const actualMinutes = taskSessions.reduce((sum, session) => sum + session.elapsedSeconds, 0) / 60;
    if (actualMinutes < 5) continue;
    completedTasksWithTimeData += 1;
    learningObservations.push({
      taskId: task.id,
      estimatedMinutes: task.estimatedMinutes,
      actualMinutes,
      completedAt: task.completedAt,
      energyRequirement: task.energyRequirement,
      focusRequirement: task.focusRequirement,
    });
  }

  const learning = buildPersonalLearningProfile(learningObservations, now);
  const durationCalibrations: DurationCalibration[] = learning.durationModels.map((model) => ({
    energyRequirement: model.energyRequirement,
    focusRequirement: model.focusRequirement,
    sampleTasks: model.sampleTasks,
    averageActualToEstimateRatio: model.recentWeightedRatio,
    correctionFactor: model.correctionFactor,
    direction: model.correctionFactor > 1.08 ? "increase" : model.correctionFactor < 0.92 ? "decrease" : "stable",
  }));

  const recommendations: string[] = [];
  if (ratedSessions.length < 4) {
    recommendations.push("Rate completed focus sessions to help NEXORA learn which hours work best for you.");
  }
  if (best) {
    recommendations.push(`${best.label} is currently your strongest focus window based on ${best.sampleCount} rated sessions.`);
  }
  if (durationCalibrations.length === 0) {
    recommendations.push("Complete and track at least three tasks in the same focus and energy category to calibrate time estimates.");
  }
  recommendations.push(...learning.recommendations);
  const confidence = ratedSessions.length >= 12 && completedTasksWithTimeData >= 6
    ? "high"
    : ratedSessions.length >= 4 || completedTasksWithTimeData >= 3
      ? "learning"
      : "low";

  return {
    confidence,
    observationDays: 180,
    completedFocusSessions: sessions.length,
    ratedFocusSessions: ratedSessions.length,
    completedTasksWithTimeData,
    bestFocusWindow: best?.id ?? null,
    focusWindows,
    durationCalibrations,
    recommendations: [...new Set(recommendations)],
    learning,
  };
}

export function applyDurationCalibration(input: {
  minutes: number;
  energyRequirement: DemandLevel;
  focusRequirement: DemandLevel;
  profile: AdaptiveProfile;
}): { minutes: number; factor: number; adjusted: boolean; reason: string | null } {
  const calibration = input.profile.durationCalibrations.find((item) =>
    item.energyRequirement === input.energyRequirement && item.focusRequirement === input.focusRequirement,
  );
  if (!calibration || calibration.direction === "stable") {
    return { minutes: Math.max(1, Math.ceil(input.minutes)), factor: 1, adjusted: false, reason: null };
  }
  const minutes = Math.max(5, Math.ceil((input.minutes * calibration.correctionFactor) / 5) * 5);
  const percent = Math.round((calibration.correctionFactor - 1) * 100);
  return {
    minutes,
    factor: calibration.correctionFactor,
    adjusted: minutes !== input.minutes,
    reason: `Based on ${calibration.sampleTasks} completed tasks in this demand category, estimates are adjusted by ${percent > 0 ? "+" : ""}${percent}%.`,
  };
}

export function focusWindowScoreAt(
  date: Date,
  timezone: string,
  windows: FocusWindow[],
  demand: DemandLevel,
): number | null {
  const hour = localHour(date, timezone);
  if (hour === null) return null;
  const id = windowForHour(hour);
  if (!id) return null;
  const window = windows.find((item) => item.id === id && item.sampleCount >= 3 && item.score !== null);
  if (!window || window.score === null) return null;
  if (demand === "high") return window.score;
  if (demand === "low") return 100 - window.score;
  return 50 + (window.score - 50) * 0.35;
}
