import type { SemanticIntentFrame } from "./semantic-intent.js";

export type DraftAuthorizationContext = {
  intent: SemanticIntentFrame;
  requestText: string;
  blockedByUserRestriction: boolean;
  activeGoalPlanRequest?: boolean;
  activeGoalScheduleRequest?: boolean;
};

/**
 * A model-selected draft tool is not itself authorization to persist a draft.
 * Require a separate, server-derived intent match (or verified active-goal flow),
 * and let explicit no-write/instructional/hypothetical restrictions always win.
 */
export function isApprovalToolAuthorized(toolName: string, context: DraftAuthorizationContext): boolean {
  const { intent } = context;
  if (context.blockedByUserRestriction || intent.instructional) return false;
  const userApprovedIntent = ["write", "mixed"].includes(intent.operation);
  const has = (domain: SemanticIntentFrame["domains"][number], ...actions: string[]) => intent.domains.includes(domain) && actions.includes(intent.action);
  const activeSchedule = context.activeGoalScheduleRequest === true;

  switch (toolName) {
    case "create_task": return userApprovedIntent && has("task", "create");
    case "update_task": return userApprovedIntent && has("task", "update", "complete", "assign", "reschedule");
    case "delete_task": return userApprovedIntent && has("task", "delete");
    case "create_task_recurrence": return userApprovedIntent && has("task", "create", "schedule", "update");
    case "create_project": return userApprovedIntent && has("project", "create");
    case "update_project": return userApprovedIntent && has("project", "update");
    case "create_document": return userApprovedIntent && has("document", "create");
    case "update_document": return userApprovedIntent && has("document", "update");
    case "create_routine": return userApprovedIntent && (has("routine", "create", "schedule") || has("calendar", "create", "schedule"));
    case "update_routine": return userApprovedIntent && (has("routine", "update", "reschedule") || has("calendar", "update", "reschedule"));
    case "delete_routine": return userApprovedIntent && (has("routine", "delete") || has("calendar", "delete"));
    case "update_calendar_block": return userApprovedIntent && (activeSchedule || has("calendar", "update", "reschedule"));
    case "delete_calendar_block": return userApprovedIntent && has("calendar", "delete");
    case "commit_schedule": return activeSchedule || (userApprovedIntent && has("calendar", "create", "schedule", "update", "reschedule"));
    default: return false;
  }
}

export function isDraftToolAuthorized(toolName: string, context: DraftAuthorizationContext): boolean {
  const { intent } = context;
  if (context.blockedByUserRestriction || intent.instructional) return false;

  switch (toolName) {
    case "propose_goal_plan":
      return context.activeGoalPlanRequest === true
        || (intent.route === "planning" && intent.operation === "planning" && intent.action === "plan" && intent.domains.includes("goal"));
    case "propose_schedule": {
      const explicitScheduleScope = intent.domains.some((domain) => ["task", "calendar"].includes(domain))
        || /(?:\b(?:plan|schedule|replan)\b.{0,45}\b(?:week|tasks?|calendar|work)\b|\b(?:week|tasks?|calendar|work)\b.{0,45}\b(?:plan|schedule|replan)\b|برنامه.{0,25}(?:هفته|کار|تسک|وظایف)|(?:هفته|تسک|کار).{0,25}(?:برنامه|زمان.?بندی))/iu.test(context.requestText);
      return context.activeGoalScheduleRequest === true
        || (intent.operation === "planning" && intent.action === "plan" && explicitScheduleScope);
    }
    case "propose_reschedule":
      return intent.domains.includes("task") && intent.action === "reschedule"
        && ["workspace_change", "planning"].includes(intent.route)
        && ["write", "mixed", "planning"].includes(intent.operation);
    default:
      return false;
  }
}
