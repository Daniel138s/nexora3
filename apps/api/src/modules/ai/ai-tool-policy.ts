/**
 * Server-owned, closed-world effect policy for the AI tool registry.
 * Keep this module free of service/ORM imports so policy invariants stay testable.
 */
export type ToolEffect =
  | "query"
  | "draft_persistence"
  | "approval_workflow"
  | "task_mutation"
  | "calendar_mutation"
  | "routine_mutation"
  | "document_mutation"
  | "project_mutation"
  | "external_effect";

export type ToolPolicy = {
  dispatch: "query" | "draft" | "approval_write";
  effects: readonly ToolEffect[];
  prefetch: boolean;
  approval: "none" | "review" | "required";
};

const KNOWN_EFFECTS = new Set<ToolEffect>([
  "query", "draft_persistence", "approval_workflow", "task_mutation", "calendar_mutation",
  "routine_mutation", "document_mutation", "project_mutation", "external_effect",
]);

/** Shared runtime invariant used by registry startup and every execution boundary. */
export function isToolPolicyValid(tool: { mode: "read" | "write"; policy?: ToolPolicy }): boolean {
  const policy = tool.policy;
  if (!policy || !["query", "draft", "approval_write"].includes(policy.dispatch)) return false;
  if (!Array.isArray(policy.effects) || policy.effects.length === 0 || policy.effects.some((effect) => !KNOWN_EFFECTS.has(effect))) return false;
  if (typeof policy.prefetch !== "boolean" || !["none", "review", "required"].includes(policy.approval)) return false;
  if (policy.prefetch && (policy.dispatch !== "query" || policy.effects.some((effect) => effect !== "query"))) return false;
  if (policy.dispatch === "query") return tool.mode === "read" && policy.approval === "none" && policy.effects.every((effect) => effect === "query");
  if (policy.dispatch === "draft") return tool.mode === "read" && policy.approval === "review" && policy.effects.includes("draft_persistence") && !policy.prefetch;
  return tool.mode === "write" && policy.approval === "required" && !policy.prefetch && policy.effects.some((effect) => effect !== "query");
}

const DRAFT_TOOLS = new Set(["propose_goal_plan", "propose_schedule", "propose_reschedule"]);
const QUERY_TOOLS = new Set([
  "search_workspace", "get_team_analytics", "search_documents", "list_workspace_members",
  "get_my_work_next_actions", "list_my_work_tasks", "list_tasks", "list_goals", "list_projects",
  "get_project_timeline", "list_routines", "get_calendar", "get_my_work_calendar", "get_focus_insights",
  "goal_intelligence", "get_progress", "get_recent_auto_changes",
]);
const EFFECTS_BY_TOOL: Readonly<Record<string, readonly ToolEffect[]>> = {
  propose_goal_plan: ["query", "draft_persistence"],
  propose_schedule: ["query", "draft_persistence"],
  propose_reschedule: ["query", "draft_persistence"],
  commit_schedule: ["approval_workflow", "calendar_mutation"],
  create_document: ["document_mutation"], update_document: ["document_mutation"],
  create_routine: ["routine_mutation", "calendar_mutation"], update_routine: ["routine_mutation", "calendar_mutation"], delete_routine: ["routine_mutation", "calendar_mutation"],
  create_task: ["task_mutation", "calendar_mutation"], update_task: ["task_mutation", "calendar_mutation"], delete_task: ["task_mutation"],
  create_task_recurrence: ["task_mutation"], update_calendar_block: ["calendar_mutation", "task_mutation"], delete_calendar_block: ["calendar_mutation"],
  create_project: ["project_mutation"], update_project: ["project_mutation"],
};

export function isPrefetchEligibleToolName(name: string): boolean {
  return QUERY_TOOLS.has(name);
}

export function createToolPolicy(tool: { name: string; mode: "read" | "write" }): ToolPolicy {
  const isDraft = DRAFT_TOOLS.has(tool.name);
  const isQuery = QUERY_TOOLS.has(tool.name);
  const effects = EFFECTS_BY_TOOL[tool.name] ?? (isQuery ? ["query"] as const : undefined);
  if (!effects) throw new Error(`Missing fail-closed effect policy for AI tool ${tool.name}`);
  if (tool.mode === "write" && isDraft) throw new Error(`Tool policy mismatch: ${tool.name} is both draft and approval-write`);
  const dispatch = tool.mode === "write" ? "approval_write" : isDraft ? "draft" : isQuery ? "query" : null;
  if (!dispatch) throw new Error(`Missing dispatch policy for AI tool ${tool.name}`);
  const prefetch = tool.mode === "read" && effects.length === 1 && effects[0] === "query";
  if (tool.mode === "write" && prefetch) throw new Error(`Tool policy mismatch: write tool ${tool.name} cannot be prefetched`);
  return {
    dispatch,
    effects,
    prefetch,
    approval: tool.mode === "write" ? "required" : isDraft ? "review" : "none",
  };
}
