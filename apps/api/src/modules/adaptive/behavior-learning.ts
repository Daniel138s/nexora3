export type BehaviorBlockObservation = {
  status: "completed" | "missed" | "cancelled" | "planned";
  startsAt: Date;
  endsAt: Date;
};

export type BehaviorTaskObservation = { dueAt: Date | null; completedAt: Date | null };
export type BehaviorFocusObservation = {
  startedAt: Date;
  elapsedSeconds: number;
  qualityRating: number | null;
  status: "completed" | "abandoned" | "running" | "paused";
};
export type BehaviorEventObservation = { eventType: string; occurredAt: Date };

export type BehavioralLearningProfile = {
  version: 1;
  confidence: "low" | "learning" | "high";
  evidence: { observedScheduleBlocks: number; completedBlocks: number; missedBlocks: number; eligibleFocusSessions: number; tasksWithDeadlines: number; feedbackEvents: number };
  scheduleAdherence: { completionRate: number | null; missedRate: number | null; interpretation: "insufficient_data" | "mostly_followed" | "mixed" | "frequently_missed" };
  focusPatterns: { preferredHours: Array<{ hour: number; sessions: number; averageQuality: number | null }>; bestObservedHour: number | null };
  feedbackPatterns: {
    proposalAccepted: number; proposalRejected: number; proposalEdited: number; acceptanceRate: number | null;
    scheduleReschedules: number; taskReschedules: number; priorityChanges: number; totalEvents: number;
  };
  deadlinePatterns: { completedOnTime: number; completedLate: number; onTimeRate: number | null; averageLatenessHours: number | null };
  recommendations: string[];
  safeguards: { minimumBlocksForAdherence: number; minimumSessionsForFocusPattern: number; minimumProposalDecisionsForRate: number; cancelledBlocksExcluded: true; noAutomaticScheduleChanges: true };
  limitations: string[];
};

const MIN_BLOCKS = 5;
const MIN_FOCUS_SESSIONS = 5;
const MIN_PROPOSAL_DECISIONS = 3;
const HOUR_MS = 3_600_000;
const round = (value: number, digits = 2) => Math.round(value * 10 ** digits) / 10 ** digits;

/** Derives conservative signals from observed activity; it never mutates user data. */
export function buildBehavioralLearningProfile(input: {
  blocks: readonly BehaviorBlockObservation[];
  tasks: readonly BehaviorTaskObservation[];
  focusSessions: readonly BehaviorFocusObservation[];
  events?: readonly BehaviorEventObservation[];
  timezone?: string;
}): BehavioralLearningProfile {
  const blocks = input.blocks.filter((item) => item.startsAt instanceof Date && Number.isFinite(item.startsAt.getTime()) && item.endsAt instanceof Date && Number.isFinite(item.endsAt.getTime()) && item.endsAt > item.startsAt && ["completed", "missed", "cancelled", "planned"].includes(item.status));
  const adherenceBlocks = blocks.filter((item) => item.status === "completed" || item.status === "missed");
  const completedBlocks = adherenceBlocks.filter((item) => item.status === "completed").length;
  const missedBlocks = adherenceBlocks.filter((item) => item.status === "missed").length;
  const completionRate = adherenceBlocks.length >= MIN_BLOCKS ? round(completedBlocks / adherenceBlocks.length) : null;
  const missedRate = completionRate === null ? null : round(missedBlocks / adherenceBlocks.length);

  const focusSessions = input.focusSessions.filter((item) => item.status === "completed" && item.startedAt instanceof Date && Number.isFinite(item.startedAt.getTime()) && item.elapsedSeconds >= 60 && (item.qualityRating === null || (Number.isInteger(item.qualityRating) && item.qualityRating >= 1 && item.qualityRating <= 5)));
  const byHour = new Map<number, { sessions: number; qualityTotal: number; qualityCount: number }>();
  let hourFormatter: Intl.DateTimeFormat;
  try { hourFormatter = new Intl.DateTimeFormat("en-GB", { timeZone: input.timezone ?? "UTC", hour: "2-digit", hourCycle: "h23" }); }
  catch { hourFormatter = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", hour: "2-digit", hourCycle: "h23" }); }
  for (const session of focusSessions) {
    const hour = Number(hourFormatter.format(session.startedAt));
    const current = byHour.get(hour) ?? { sessions: 0, qualityTotal: 0, qualityCount: 0 };
    current.sessions += 1;
    if (session.qualityRating !== null) { current.qualityTotal += session.qualityRating; current.qualityCount += 1; }
    byHour.set(hour, current);
  }
  const preferredHours = focusSessions.length >= MIN_FOCUS_SESSIONS ? [...byHour.entries()].map(([hour, value]) => ({ hour, sessions: value.sessions, averageQuality: value.qualityCount ? round(value.qualityTotal / value.qualityCount) : null })).sort((a, b) => b.sessions - a.sessions || (b.averageQuality ?? 0) - (a.averageQuality ?? 0)).slice(0, 3) : [];
  const bestObservedHour = preferredHours[0]?.hour ?? null;

  let completedOnTime = 0; let completedLate = 0; let latenessTotal = 0; let latenessCount = 0;
  for (const task of input.tasks) {
    if (!task.dueAt || !task.completedAt || !Number.isFinite(task.dueAt.getTime()) || !Number.isFinite(task.completedAt.getTime())) continue;
    if (task.completedAt.getTime() <= task.dueAt.getTime()) completedOnTime++;
    else { completedLate++; latenessTotal += task.completedAt.getTime() - task.dueAt.getTime(); latenessCount++; }
  }
  const tasksWithDeadlines = completedOnTime + completedLate;
  const onTimeRate = tasksWithDeadlines >= 3 ? round(completedOnTime / tasksWithDeadlines) : null;

  const validEvents = (input.events ?? []).filter((event) => event.occurredAt instanceof Date && Number.isFinite(event.occurredAt.getTime()));
  const countEvent = (type: string) => validEvents.filter((event) => event.eventType === type).length;
  const proposalAccepted = countEvent("proposal_accepted");
  const proposalRejected = countEvent("proposal_rejected");
  const proposalEdited = countEvent("proposal_edited");
  const proposalDecisions = proposalAccepted + proposalRejected;
  const acceptanceRate = proposalDecisions >= MIN_PROPOSAL_DECISIONS ? round(proposalAccepted / proposalDecisions) : null;
  const scheduleReschedules = countEvent("schedule_block_rescheduled");
  const taskReschedules = countEvent("task_rescheduled");
  const priorityChanges = countEvent("task_priority_changed");

  const recommendations: string[] = [];
  if (adherenceBlocks.length < MIN_BLOCKS) recommendations.push("NEXORA needs at least five completed or missed schedule blocks before estimating schedule adherence.");
  else if (completionRate !== null && completionRate < 0.5) recommendations.push("Many tracked schedule blocks were missed; consider planning fewer blocks and leaving more recovery space.");
  else if (completionRate !== null && completionRate >= 0.8) recommendations.push("Tracked schedule blocks are usually completed; NEXORA can cautiously preserve the current planning density.");
  if (focusSessions.length < MIN_FOCUS_SESSIONS) recommendations.push("Track at least five completed focus sessions before NEXORA suggests preferred focus hours.");
  else if (bestObservedHour !== null) recommendations.push(`Your most frequently used focus-start hour in the observed data is ${String(bestObservedHour).padStart(2, "0")}:00 local time.`);
  if (onTimeRate !== null && onTimeRate < 0.6) recommendations.push("A number of completed tasks passed their deadlines; consider earlier personal deadlines or smaller milestones.");
  if (proposalDecisions >= MIN_PROPOSAL_DECISIONS && acceptanceRate !== null && acceptanceRate < 0.4) recommendations.push("Recent schedule proposals were often rejected; review workload assumptions and ask for feedback before changing planning preferences.");
  else if (proposalDecisions >= 5 && acceptanceRate !== null && acceptanceRate >= 0.8) recommendations.push("Recent schedule proposals were usually accepted; preserve the current proposal style while continuing to monitor outcomes.");
  if (scheduleReschedules + taskReschedules >= 5) recommendations.push("Several schedule or task times were manually changed; consider adding more flexible time windows and buffers.");

  const evidenceCount = adherenceBlocks.length + focusSessions.length + tasksWithDeadlines + Math.min(validEvents.length, 10);
  const confidence = evidenceCount >= 30 ? "high" : evidenceCount >= 10 ? "learning" : "low";
  return {
    version: 1, confidence,
    evidence: { observedScheduleBlocks: adherenceBlocks.length, completedBlocks, missedBlocks, eligibleFocusSessions: focusSessions.length, tasksWithDeadlines, feedbackEvents: validEvents.length },
    scheduleAdherence: { completionRate, missedRate, interpretation: completionRate === null ? "insufficient_data" : completionRate >= 0.8 ? "mostly_followed" : completionRate >= 0.5 ? "mixed" : "frequently_missed" },
    focusPatterns: { preferredHours, bestObservedHour },
    feedbackPatterns: { proposalAccepted, proposalRejected, proposalEdited, acceptanceRate, scheduleReschedules, taskReschedules, priorityChanges, totalEvents: validEvents.length },
    deadlinePatterns: { completedOnTime, completedLate, onTimeRate, averageLatenessHours: latenessCount ? round(latenessTotal / latenessCount / HOUR_MS, 1) : null },
    recommendations,
    safeguards: { minimumBlocksForAdherence: MIN_BLOCKS, minimumSessionsForFocusPattern: MIN_FOCUS_SESSIONS, minimumProposalDecisionsForRate: MIN_PROPOSAL_DECISIONS, cancelledBlocksExcluded: true, noAutomaticScheduleChanges: true },
    limitations: [
      "Focus hours are grouped using the user's configured timezone; verify that the timezone setting is accurate.",
      "Missed blocks are behavioral signals, not proof of procrastination or lack of motivation.",
      "Proposal acceptance and rejection rates are only meaningful when the client records both outcomes consistently.",
      "Manual edits are behavioral feedback, not proof of dissatisfaction or motivation.",
      "Cancelled and still-planned blocks are excluded from adherence calculations.",
    ],
  };
}
