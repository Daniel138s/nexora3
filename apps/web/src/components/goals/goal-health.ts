import type { GoalHealth, GoalStatus } from "@/lib/api/types";
import type { Tone } from "@/components/ui/primitives";

export const HEALTH: Record<GoalHealth, { label: string; tone: Tone }> = {
  on_track: { label: "On track", tone: "ok" },
  at_risk: { label: "At risk", tone: "warn" },
  overdue: { label: "Overdue", tone: "bad" },
  completed: { label: "Completed", tone: "brand" },
  no_deadline: { label: "No deadline", tone: "neutral" },
};

export const GOAL_STATUS_LABEL: Record<GoalStatus, string> = {
  active: "Active",
  paused: "Paused",
  completed: "Completed",
  abandoned: "Abandoned",
};
