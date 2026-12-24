import type { SemanticIntentFrame } from "./semantic-intent.js";
import { classifySemanticIntent } from "./semantic-intent.js";
import { analyzeUserUtterance, hasExplicitCalendarCommitDirective, isExplicitRescheduleDirective, isExplicitSchedulePlanDirective, isUserEffectForbidden, mayDispatchMutationForUtterance } from "./user-utterance.js";

export type DraftAuthorizationContext = {
  intent: SemanticIntentFrame;
  /** Raw latest user text. Never supply provider output as this field. */
  requestText: string;
  blockedByUserRestriction: boolean;
  activeGoalPlanRequest?: boolean;
  activeGoalScheduleRequest?: boolean;
  /**
   * Set only by a deterministic path that verified, from stored user data, that
   * the user already asked for this calendar write (for example an executed
   * create whose calendar block is missing and that the user just reported).
   * Provider-driven calls never set it.
   */
  verifiedCalendarCommit?: boolean;
};

/**
 * The frame the server actually acted on, cross-checked against the frame the
 * raw user text produces. Callers may add what they resolved from verified
 * server data (a task or calendar block they looked up), but a write can never
 * appear from a turn whose own text is read-only: both views must agree that
 * the user is asking for a change.
 */
function requestIntent(context: DraftAuthorizationContext): SemanticIntentFrame {
  const fromText = classifySemanticIntent(context.requestText);
  const declared = context.intent ?? fromText;
  const writeFromText = ["write", "mixed"].includes(fromText.operation);
  if (!writeFromText && !["write", "mixed"].includes(declared.operation)) return fromText;
  return {
    ...declared,
    domains: [...new Set([...declared.domains, ...fromText.domains])],
    actions: [...new Set([...declared.actions, ...fromText.actions])],
    operation: writeFromText ? fromText.operation : declared.operation,
  };
}

function hasIntent(intent: SemanticIntentFrame, domain: SemanticIntentFrame["domains"][number], ...actions: SemanticIntentFrame["action"][]): boolean {
  return intent.domains.includes(domain) && actions.includes(intent.action);
}

function isForbiddenSpeechAct(context: DraftAuthorizationContext): boolean {
  const mode = analyzeUserUtterance(context.requestText).mode;
  return ["read", "advice", "hypothetical", "metalinguistic", "negated"].includes(mode);
}

/**
 * Model-selected writes remain approval-gated. In addition to server-derived
 * scope/approval checks, the current user turn must contain the matching
 * affirmative speech act; a quoted or discussed verb is not a write request.
 */
export function isApprovalToolAuthorized(toolName: string, context: DraftAuthorizationContext): boolean {
  if (context.blockedByUserRestriction || isForbiddenSpeechAct(context)) return false;
  const intent = requestIntent(context);
  const utterance = analyzeUserUtterance(context.requestText);
  const userApprovedIntent = ["write", "mixed"].includes(intent.operation);

  switch (toolName) {
    case "create_task": return userApprovedIntent && !isUserEffectForbidden(context.requestText, "task.create") && hasIntent(intent, "task", "create");
    case "update_task": return userApprovedIntent && hasIntent(intent, "task", "update", "complete", "assign", "reschedule");
    case "delete_task": return userApprovedIntent && hasIntent(intent, "task", "delete");
    case "create_task_recurrence": return userApprovedIntent && hasIntent(intent, "task", "create", "schedule", "update");
    case "create_project": return userApprovedIntent && hasIntent(intent, "project", "create");
    case "update_project": return userApprovedIntent && hasIntent(intent, "project", "update");
    case "create_document": return userApprovedIntent && hasIntent(intent, "document", "create");
    case "update_document": return userApprovedIntent && hasIntent(intent, "document", "update");
    case "create_routine": return userApprovedIntent && (hasIntent(intent, "routine", "create", "schedule") || hasIntent(intent, "calendar", "create", "schedule"));
    case "update_routine": return userApprovedIntent && (hasIntent(intent, "routine", "update", "reschedule") || hasIntent(intent, "calendar", "update", "reschedule"));
    case "delete_routine": return userApprovedIntent && (hasIntent(intent, "routine", "delete") || hasIntent(intent, "calendar", "delete"));
    case "update_calendar_block": return userApprovedIntent && utterance.mode === "command" && hasIntent(intent, "calendar", "update", "reschedule");
    case "delete_calendar_block": return userApprovedIntent && hasIntent(intent, "calendar", "delete");
    case "commit_schedule":
      return userApprovedIntent
        && (hasExplicitCalendarCommitDirective(context.requestText) || context.verifiedCalendarCommit === true)
        && !isUserEffectForbidden(context.requestText, "calendar.write")
        && hasIntent(intent, "calendar", "create", "schedule", "update", "reschedule");
    default: return false;
  }
}

export function isDraftToolAuthorized(toolName: string, context: DraftAuthorizationContext): boolean {
  if (context.blockedByUserRestriction || isForbiddenSpeechAct(context)) return false;
  const intent = requestIntent(context);
  const utterance = analyzeUserUtterance(context.requestText);
  const canUseVerifiedWorkflow = toolName === "propose_goal_plan"
    ? context.activeGoalPlanRequest === true
    : toolName === "propose_schedule" && context.activeGoalScheduleRequest === true;
  if (!mayDispatchMutationForUtterance(context.requestText) && !canUseVerifiedWorkflow) return false;

  switch (toolName) {
    case "propose_goal_plan":
      return context.activeGoalPlanRequest === true
        || (utterance.mode === "command" && intent.route === "planning" && intent.operation === "planning"
          && intent.action === "plan" && intent.domains.includes("goal"));
    case "propose_schedule": {
      const explicitPlanProposal = isExplicitSchedulePlanDirective(context.requestText)
        && intent.operation === "planning" && intent.action === "plan"
        && intent.domains.some((domain) => domain === "task" || domain === "calendar");
      const explicitWorkloadSchedule = isExplicitSchedulePlanDirective(context.requestText)
        && intent.operation === "write" && intent.action === "schedule"
        && intent.domains.includes("task") && !hasExplicitCalendarCommitDirective(context.requestText);
      return context.activeGoalScheduleRequest === true || (explicitPlanProposal || explicitWorkloadSchedule)
        && !isUserEffectForbidden(context.requestText, "schedule.plan");
    }
    case "propose_reschedule":
      return isExplicitRescheduleDirective(context.requestText)
        && intent.domains.includes("task") && intent.action === "reschedule"
        && ["workspace_change", "planning"].includes(intent.route)
        && ["write", "mixed", "planning"].includes(intent.operation)
        && !isUserEffectForbidden(context.requestText, "schedule.replan");
    default: return false;
  }
}
