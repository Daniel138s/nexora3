/** Returns accumulated focus seconds without mutating persisted session data. */
export function getElapsedSeconds(input: {
  elapsedSeconds: number;
  status: "running" | "paused" | "completed" | "abandoned";
  lastResumedAt: Date | null;
}, now = new Date()): number {
  if (input.status !== "running" || !input.lastResumedAt) return input.elapsedSeconds;
  const activeSegment = Math.max(0, Math.floor((now.getTime() - input.lastResumedAt.getTime()) / 1000));
  return input.elapsedSeconds + activeSegment;
}
