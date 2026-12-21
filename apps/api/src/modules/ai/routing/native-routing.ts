/**
 * NEXORA AI Brain V3 — Phase 2A native routing.
 *
 * Two separate decisions, deliberately not fused:
 *   1. interpretation  — what the user is asking for (model-assisted, tolerant of
 *      novel phrasing; deterministic cues remain a fast path, not the authority);
 *   2. authorization   — what may be executed (unchanged: existing tool policy,
 *      approval and ownership checks still run at execution time).
 *
 * Tool exposure is request-aware: a server-owned allowlisted catalog is ranked
 * against the request, the detected domains and the tool preconditions. Exposure
 * is never permission — `mode` filtering here only keeps write tools out of a turn
 * that has no authorized mutation.
 */
import type { ChatContextIntent } from "../chat-context-router.js";
import type { SemanticIntentFrame } from "../semantic-intent.js";

export type RoutingMode = "on" | "shadow" | "off";

export type ToolCatalogEntry = {
  name: string;
  description: string;
  domains: Array<"task" | "calendar" | "goal" | "project" | "team" | "document" | "routine" | "focus" | "mixed">;
  mode: "read" | "write";
  /** Writes that create a proposal still need the user's approval downstream. */
  requiresApproval: boolean;
};

export const TOOL_CATALOG: ToolCatalogEntry[] = [
  { name: "list_my_work_tasks", description: "list my tasks workload backlog overdue today open items agenda", domains: ["task", "mixed"], mode: "read", requiresApproval: false },
  { name: "get_my_work_next_actions", description: "recommend next actions what should I work on priority focus", domains: ["task", "focus", "mixed"], mode: "read", requiresApproval: false },
  { name: "get_my_work_calendar", description: "my work calendar agenda schedule commitments today week", domains: ["calendar", "task"], mode: "read", requiresApproval: false },
  { name: "get_calendar", description: "calendar events meetings appointments free busy slots availability", domains: ["calendar"], mode: "read", requiresApproval: false },
  { name: "list_tasks", description: "list tasks by project status filter search", domains: ["task", "project"], mode: "read", requiresApproval: false },
  { name: "list_projects", description: "projects portfolio status progress overview", domains: ["project"], mode: "read", requiresApproval: false },
  { name: "get_project_timeline", description: "project timeline milestones deadlines progress behind", domains: ["project"], mode: "read", requiresApproval: false },
  { name: "list_goals", description: "goals objectives targets progress overview", domains: ["goal"], mode: "read", requiresApproval: false },
  { name: "search_workspace", description: "search workspace find anything across records", domains: ["mixed"], mode: "read", requiresApproval: false },
  { name: "search_documents", description: "documents notes files search contract brief", domains: ["document"], mode: "read", requiresApproval: false },
  { name: "list_workspace_members", description: "team members people workload capacity", domains: ["team"], mode: "read", requiresApproval: false },
  { name: "get_team_analytics", description: "team analytics workload distribution capacity utilisation", domains: ["team"], mode: "read", requiresApproval: false },
  { name: "list_routines", description: "routines habits recurring schedule", domains: ["routine"], mode: "read", requiresApproval: false },
  { name: "list_calendar_connections", description: "calendar connections external sync accounts", domains: ["calendar"], mode: "read", requiresApproval: false },
  { name: "propose_schedule", description: "plan schedule propose blocks timetable fit work into days window duration", domains: ["calendar", "task", "mixed"], mode: "write", requiresApproval: true },
  { name: "propose_reschedule", description: "reschedule replan move missed overdue work recovery rebalance", domains: ["calendar", "task"], mode: "write", requiresApproval: true },
  { name: "propose_goal_plan", description: "goal plan breakdown milestones weekly steps roadmap", domains: ["goal", "project"], mode: "write", requiresApproval: true },
  { name: "commit_schedule", description: "apply commit approved schedule proposal confirm writes", domains: ["calendar", "mixed"], mode: "write", requiresApproval: true },
  { name: "create_task", description: "create add new task todo reminder", domains: ["task"], mode: "write", requiresApproval: false },
  { name: "update_task", description: "update edit change rename reschedule task priority deadline status complete done", domains: ["task"], mode: "write", requiresApproval: false },
  { name: "delete_task", description: "delete remove cancel task", domains: ["task"], mode: "write", requiresApproval: false },
  { name: "create_project", description: "create new project workspace initiative", domains: ["project"], mode: "write", requiresApproval: false },
  { name: "create_document", description: "create write document note draft", domains: ["document"], mode: "write", requiresApproval: false },
];

export function routingMode(): RoutingMode {
  const raw = (process.env.AI_ROUTING_V3 ?? "shadow").toLowerCase();
  return raw === "on" || raw === "off" || raw === "shadow" ? raw : "shadow";
}

export type UnderstandingHint = {
  route?: string;
  action?: string;
  operation?: string;
  explicitness?: string;
  confidence: number;
} | null;

export type TurnInterpretation = {
  intent: ChatContextIntent;
  source: "deterministic" | "model" | "semantic" | "fallback";
  confidence: number;
  actionable: boolean;
  /** A write the model inferred without explicit user language: ask, never execute. */
  requiresClarification: boolean;
};

const PLANNING_ROUTES = new Set(["planning"]);
const MUTATION_ACTIONS = new Set(["create", "update", "delete", "complete", "assign"]);

function domainIntent(domain: string, operation: string): ChatContextIntent | null {
  if (operation === "planning") return "planning";
  if (operation === "write" || operation === "mixed") return "workspace_change";
  if (operation === "read") return domain === "goal" ? "workspace_insight" : "workspace_insight";
  return null;
}

/**
 * Interpretation, not authorization. A low-confidence model reading may still be
 * the best interpretation; it can never authorize a mutation — that stays gated by
 * `requiresClarification` plus the execution-time approval/policy checks.
 */
export function interpretTurn(input: {
  deterministicIntent: ChatContextIntent;
  semantic: SemanticIntentFrame;
  understanding: UnderstandingHint;
}): TurnInterpretation {
  const { deterministicIntent, semantic, understanding } = input;

  // Fast path: a confident deterministic read is kept, but only when the semantic
  // frame agrees that the turn is actionable or plainly conversational.
  if (deterministicIntent !== "general_assistance") {
    return {
      intent: deterministicIntent,
      source: "deterministic",
      confidence: 0.8,
      actionable: true,
      requiresClarification: false,
    };
  }

  if (understanding?.route) {
    const operation = understanding.operation ?? semantic.operation;
    const inferredWrite = understanding.action ? MUTATION_ACTIONS.has(understanding.action) : false;
    const explicit = understanding.explicitness === "explicit";
    if (inferredWrite && !explicit) {
      return {
        intent: operation === "planning" ? "planning" : "general_assistance",
        source: "model",
        confidence: understanding.confidence,
        actionable: operation === "planning",
        requiresClarification: true,
      };
    }
    const mapped = domainIntent(semantic.domain, operation);
    if (understanding.route !== "general_assistance" || mapped) {
      const intent = (understanding.route === "planning" || PLANNING_ROUTES.has(understanding.route))
        ? "planning"
        : (mapped ?? (understanding.route as ChatContextIntent));
      if (intent !== "general_assistance") {
        return { intent, source: "model", confidence: understanding.confidence, actionable: true, requiresClarification: false };
      }
    }
  }

  // Semantic frame fallback: an actionable frame is never reported as small talk.
  const mapped = domainIntent(semantic.domain, semantic.operation);
  const readsUserData = semantic.domain !== "general"
    && (semantic.instructional || semantic.explicitMutation || semantic.hasTemporalReference);
  if (mapped && readsUserData && semantic.operation !== "unknown") {
    return {
      intent: mapped,
      source: "semantic",
      confidence: semantic.confidence,
      actionable: semantic.operation !== "read",
      requiresClarification: semantic.requiresClarification,
    };
  }

  return { intent: "general_assistance", source: "fallback", confidence: semantic.confidence, actionable: false, requiresClarification: semantic.requiresClarification };
}

const STOP_WORDS = new Set([
  "the", "a", "an", "my", "me", "i", "to", "for", "of", "and", "or", "on", "in", "at", "is", "it", "that", "this",
  "please", "can", "you", "could", "would", "رو", "را", "و", "به", "از", "برای", "من", "که", "یه", "یک", "این", "اون",
]);

function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/u)
    .filter((token) => token.length > 1 && !STOP_WORDS.has(token));
}

export type ToolDiscoveryInput = {
  text: string;
  semantic: SemanticIntentFrame;
  interpretation: TurnInterpretation;
  /** Names the deterministic router already selected: always kept, so nothing regresses. */
  pinned?: string[];
  maxTools?: number;
};

export type ToolDiscoveryResult = {
  names: string[];
  scores: Record<string, number>;
  withheld: string[];
};

/**
 * Request-aware retrieval over the allowlisted catalog. Write tools are only
 * discoverable for a turn that is allowed to mutate; approval-gated tools are
 * discoverable but still need the user's approval when executed.
 */
export function discoverTools(input: ToolDiscoveryInput): ToolDiscoveryResult {
  const requestTokens = new Set(tokens(input.text));
  const domains = new Set<string>([
    ...input.semantic.domains,
    ...(input.semantic.domain !== "general" ? [input.semantic.domain] : []),
  ]);
  // Defence in depth: a turn that produced no actionable interpretation, or one the
  // deterministic layer called small talk without any explicit mutation language,
  // never sees a write tool — exposure is not permission, but it is not free either.
  const explicitlyAllowed = input.semantic.explicitMutation || input.semantic.instructional;
  // Proposal tools never write: they create a proposal the user must approve, so a
  // planning turn may discover them. Direct mutations still need explicit language.
  const planningTurn = input.interpretation.intent === "planning";
  const allowWrite = input.interpretation.actionable
    && !input.interpretation.requiresClarification
    && input.interpretation.source !== "fallback"
    && (input.interpretation.source !== "deterministic" || explicitlyAllowed || planningTurn);
  const scores: Record<string, number> = {};
  const withheld: string[] = [];

  for (const tool of TOOL_CATALOG) {
    const approvalGatedProposal = tool.mode === "write" && tool.requiresApproval && planningTurn;
    if (tool.mode === "write" && !allowWrite && !approvalGatedProposal) {
      withheld.push(tool.name);
      continue;
    }
    let score = 0;
    for (const token of tokens(tool.description)) if (requestTokens.has(token)) score += 1;
    for (const domain of tool.domains) if (domains.has(domain)) score += 1.5;
    if (tool.mode === "write" && input.semantic.explicitMutation) score += 1;
    if (score > 0) scores[tool.name] = Number(score.toFixed(2));
  }

  for (const pinned of input.pinned ?? []) {
    if (!(pinned in scores)) scores[pinned] = 0.5;
  }

  const ranked = Object.entries(scores)
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    .map(([name]) => name);
  const limit = input.maxTools ?? 8;
  const names = [...new Set([...(input.pinned ?? []), ...ranked])].slice(0, limit);

  return { names, scores, withheld };
}

/** Shadow-mode diagnostics: differences are recorded, never executed. */
const divergences: Array<{ intent: string; proposed: string; shadow: string }> = [];

export function recordRoutingDivergence(entry: { intent: string; proposed: string; shadow: string }): void {
  if (divergences.length < 200) divergences.push(entry);
}

export function routingDivergences(): ReadonlyArray<{ intent: string; proposed: string; shadow: string }> {
  return divergences;
}

export function resetRoutingDiagnostics(): void {
  divergences.length = 0;
}
