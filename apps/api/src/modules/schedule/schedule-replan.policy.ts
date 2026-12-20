export type AutomaticReplanPolicyInput = {
  automationLevel: "manual" | "suggest" | "auto_schedule" | "auto_reschedule";
  onlyNewTaskPlacements: boolean;
  onlyAiBlockMoves: boolean;
  changedBlockCount: number;
  maxChangedBlocks: number;
  overflowCount: number;
  unscheduledTaskCount: number;
  hourlyLimitReached: boolean;
  onlyOwnAiBlocksChanged: boolean;
  allChangesWithinOneDay: boolean;
  allBlocksMeetDeadlines: boolean;
  noOtherAssigneeAffected: boolean;
  allHardConstraintsSatisfied: boolean;
};

export function evaluateAutomaticReplanPolicy(input: AutomaticReplanPolicyInput) {
  if (input.automationLevel !== "auto_schedule" && input.automationLevel !== "auto_reschedule") return { allowed: false, reason: "Automatic scheduling is not enabled for this user." };
  if (input.automationLevel === "auto_schedule" && !input.onlyNewTaskPlacements) return { allowed: false, reason: "Auto-schedule may only place newly created task blocks; it cannot move or cancel existing blocks." };
  if (input.automationLevel === "auto_reschedule" && !input.onlyAiBlockMoves) return { allowed: false, reason: "Auto-reschedule may only move eligible AI-created blocks; it cannot add or cancel blocks." };
  if (input.changedBlockCount === 0) return { allowed: false, reason: "There are no schedule changes to apply." };
  if (input.changedBlockCount > input.maxChangedBlocks) return { allowed: false, reason: "The plan changes more blocks than the configured safe limit." };
  if (input.overflowCount > 0 || input.unscheduledTaskCount > 0) return { allowed: false, reason: "One or more tasks do not fit without overflow." };
  if (input.hourlyLimitReached) return { allowed: false, reason: "The hourly automatic replan limit has been reached." };
  if (!input.onlyOwnAiBlocksChanged) return { allowed: false, reason: "A changed block is user-owned, pinned, frozen, or no longer eligible." };
  if (!input.noOtherAssigneeAffected) return { allowed: false, reason: "The plan would affect a team task or another member." };
  if (!input.allChangesWithinOneDay) return { allowed: false, reason: "A moved block would shift by more than one local day." };
  if (!input.allBlocksMeetDeadlines) return { allowed: false, reason: "A block would end after its task deadline." };
  if (!input.allHardConstraintsSatisfied) return { allowed: false, reason: "At least one hard schedule constraint could not be verified." };
  return { allowed: true, reason: "All automatic replan safety checks passed." };
}
