import { describe, expect, it } from "vitest";
import { buildBehavioralLearningProfile } from "./behavior-learning.js";

describe("behavior event feedback loop", () => {
  const base = { blocks: [], tasks: [], focusSessions: [], timezone: "UTC" } as const;
  it("does not infer acceptance from fewer than three decisions", () => {
    const profile = buildBehavioralLearningProfile({ ...base, events: [
      { eventType: "proposal_accepted", occurredAt: new Date("2026-11-01T10:00:00Z") },
      { eventType: "proposal_rejected", occurredAt: new Date("2026-11-02T10:00:00Z") },
    ] });
    expect(profile.feedbackPatterns.acceptanceRate).toBeNull();
    expect(profile.feedbackPatterns.proposalAccepted).toBe(1);
  });
  it("calculates acceptance rate after enough decisions", () => {
    const profile = buildBehavioralLearningProfile({ ...base, events: [
      { eventType: "proposal_accepted", occurredAt: new Date("2026-11-01T10:00:00Z") },
      { eventType: "proposal_accepted", occurredAt: new Date("2026-11-02T10:00:00Z") },
      { eventType: "proposal_rejected", occurredAt: new Date("2026-11-03T10:00:00Z") },
    ] });
    expect(profile.feedbackPatterns.acceptanceRate).toBe(0.67);
  });
  it("counts manual schedule changes without inferring motivation", () => {
    const events = Array.from({ length: 5 }, (_, index) => ({ eventType: "schedule_block_rescheduled", occurredAt: new Date(`2026-11-0${index + 1}T10:00:00Z`) }));
    const profile = buildBehavioralLearningProfile({ ...base, events });
    expect(profile.feedbackPatterns.scheduleReschedules).toBe(5);
    expect(profile.recommendations.some((item) => item.includes("flexible time windows"))).toBe(true);
    expect(profile.limitations.some((item) => item.includes("not proof of dissatisfaction"))).toBe(true);
  });
});
