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
  /** Evidence phrases the model extracted from the user's own words. */
  evidence?: string[];
  /** Additional capabilities a multi-intent turn asks for. */
  secondaryRoutes?: string[];
} | null;

export type TurnInterpretation = {
  intent: ChatContextIntent;
  /** Every capability the turn asks for; complex requests are not flattened to one. */
  intents: ChatContextIntent[];
  source: "deterministic" | "model" | "semantic" | "fallback";
  confidence: number;
  actionable: boolean;
  /** A write the model inferred without explicit user language: ask, never execute. */
  requiresClarification: boolean;
};

const MUTATION_ACTIONS = new Set(["create", "update", "delete", "complete", "assign"]);
// actions that explain/advise without touching workspace data stay in general_assistance
const ADVISORY_ACTIONS = new Set(["explain", "advise", "describe", "clarify", "suggest", "help"]);
// approval signal tokens (bilingual)
const COMMIT_SIGNALS = new Set(["تایید", "تأیید", "approve", "confirm", "commit", "apply", "بزن", "اعمال"]);

function domainIntent(domain: string, operation: string): ChatContextIntent | null {
  if (operation === "planning") return "planning";
  if (operation === "write" || operation === "mixed") return "workspace_change";
  if (operation === "read") return "workspace_insight";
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

  // Model-first: a validated model reading outranks the deterministic candidate,
  // because the candidate is a phrase lexicon and cannot see unfamiliar phrasing.
  if (understanding) {
    const validated = validateUnderstanding(understanding);
    if (validated) {
      const intents = validated.intents.length ? validated.intents : [validated.intent];
      return {
        intent: validated.intent,
        intents,
        source: "model",
        confidence: validated.confidence,
        actionable: validated.actionable,
        // An inferred write is never actionable: it becomes a question.
        requiresClarification: validated.requiresClarification,
      };
    }
  }

  // Fast path: a confident deterministic read is kept when no model reading exists.
  if (deterministicIntent !== "general_assistance") {
    return {
      intent: deterministicIntent,
      intents: [deterministicIntent],
      source: "deterministic",
      confidence: 0.8,
      actionable: true,
      requiresClarification: false,
    };
  }

  const mapped = domainIntent(semantic.domain, semantic.operation);
  // Advisory/explanatory actions without an explicit workspace entity should be
  // general_assistance regardless of domain — "explain deep work" is not a data lookup.
  const isAdvisory = ADVISORY_ACTIONS.has(semantic.action ?? "");
  const readsUserData = semantic.domain !== "general"
    && !isAdvisory
    && (semantic.instructional || semantic.explicitMutation || semantic.hasTemporalReference);
  if (mapped && readsUserData && semantic.operation !== "unknown") {
    const intents = semantic.domains.length > 1 ? [mapped] : [mapped];
    return {
      intent: mapped,
      intents,
      source: "semantic",
      confidence: semantic.confidence,
      actionable: semantic.operation !== "read",
      requiresClarification: semantic.requiresClarification,
    };
  }

  return {
    intent: "general_assistance",
    intents: ["general_assistance"],
    source: "fallback",
    confidence: semantic.confidence,
    actionable: false,
    requiresClarification: semantic.requiresClarification,
  };
}

type ValidatedUnderstanding = {
  intent: ChatContextIntent;
  intents: ChatContextIntent[];
  confidence: number;
  actionable: boolean;
  requiresClarification: boolean;
};

const KNOWN_INTENTS = new Set<ChatContextIntent>([
  "general_assistance",
  "workspace_change",
  "workspace_insight",
  "planning",
  "goal_intelligence",
]);

/**
 * A model reading is evidence, not authority. It is accepted only when it names a
 * known intent, carries evidence, is above the interpretation floor, and does not
 * smuggle an unstated write. Authorization is still decided downstream.
 */
export function validateUnderstanding(understanding: NonNullable<UnderstandingHint>): ValidatedUnderstanding | null {
  if (!Number.isFinite(understanding.confidence) || understanding.confidence < 0.35) return null;
  if (understanding.evidence !== undefined && understanding.evidence.length === 0) return null;

  const operation = understanding.operation ?? "unknown";
  const action = understanding.action ?? "unknown";
  const inferredWrite = MUTATION_ACTIONS.has(action) && understanding.explicitness !== "explicit";

  const routeIntent = understanding.route && KNOWN_INTENTS.has(understanding.route as ChatContextIntent)
    ? (understanding.route as ChatContextIntent)
    : null;
  const semanticIntent = domainIntent("task", operation);
  const primary = routeIntent ?? (semanticIntent && semanticIntent !== "general_assistance" ? semanticIntent : null);
  if (!primary) return null;

  const secondary = (understanding.secondaryRoutes ?? [])
    .filter((route): route is ChatContextIntent => KNOWN_INTENTS.has(route as ChatContextIntent))
    .filter((route) => route !== primary);
  const intents = [primary, ...secondary].slice(0, 3);

  if (inferredWrite) {
    return {
      intent: operation === "planning" ? "planning" : "general_assistance",
      intents: operation === "planning" ? ["planning"] : ["general_assistance"],
      confidence: understanding.confidence,
      actionable: operation === "planning",
      requiresClarification: true,
    };
  }
  if (primary === "general_assistance" && secondary.length === 0) {
    return { intent: "general_assistance", intents: ["general_assistance"], confidence: understanding.confidence, actionable: false, requiresClarification: false };
  }
  return { intent: primary, intents, confidence: understanding.confidence, actionable: true, requiresClarification: false };
}

export type ToolDiscoveryInput = {
  text: string;
  semantic: SemanticIntentFrame;
  interpretation: TurnInterpretation;
  /** Names the deterministic router selected: still subject to catalog + eligibility. */
  pinned?: string[];
  maxTools?: number;
};

export type ToolDiscoveryResult = {
  names: string[];
  scores: Record<string, number>;
  /** Write tools withheld because the turn may not mutate. */
  withheld: string[];
  /** Names dropped because they are unknown or ineligible (pinned or not). */
  rejected: string[];
};

/** Capabilities a tool provides; the primary ranking signal, language independent. */
const CAPABILITY_BY_TOOL: Record<string, string[]> = {
  list_my_work_tasks: ["task.list", "workload.read"],
  get_my_work_next_actions: ["task.recommend", "focus.read"],
  get_my_work_calendar: ["calendar.read", "task.list"],
  get_calendar: ["calendar.read"],
  list_tasks: ["task.list"],
  list_projects: ["project.read"],
  get_project_timeline: ["project.read", "project.progress"],
  list_goals: ["goal.read"],
  search_workspace: ["workspace.search"],
  search_documents: ["document.read"],
  list_workspace_members: ["team.read"],
  get_team_analytics: ["team.read", "workload.read"],
  list_routines: ["routine.read"],
  list_calendar_connections: ["calendar.read"],
  propose_schedule: ["schedule.propose", "calendar.write"],
  propose_reschedule: ["schedule.propose", "schedule.recover"],
  propose_goal_plan: ["goal.plan", "project.plan"],
  commit_schedule: ["schedule.commit"],
  create_task: ["task.write"],
  update_task: ["task.write"],
  delete_task: ["task.write"],
  create_project: ["project.write"],
  create_document: ["document.write"],
};

/** Capabilities implied by the turn, derived from domains/action — not from English words. */
export function requiredCapabilities(semantic: SemanticIntentFrame, intents: ChatContextIntent[]): string[] {
  const capabilities = new Set<string>();
  for (const domain of semantic.domains.length ? semantic.domains : [semantic.domain]) {
    if (domain === "general" || domain === "mixed") continue;
    capabilities.add(`${domain}.read`);
    if (domain === "task" || domain === "calendar" || domain === "focus") capabilities.add("task.list");
  }
  if (intents.includes("planning") || semantic.operation === "planning") {
    capabilities.add("schedule.propose");
    capabilities.add("calendar.read");
    capabilities.add("task.list");
    if (semantic.domains.includes("goal") || semantic.domain === "goal") capabilities.add("goal.plan");
  }
  if (intents.includes("workspace_change") || semantic.explicitMutation) {
    capabilities.add("task.write");
    capabilities.add("schedule.propose");
  }
  if (intents.includes("workspace_insight") || semantic.operation === "read") {
    capabilities.add("task.list");
    capabilities.add("calendar.read");
  }
  if (intents.includes("goal_intelligence")) capabilities.add("goal.read");
  return [...capabilities];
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

/**
 * Request-aware retrieval over the allowlisted catalog.
 *
 * Order of authority:
 *   1. the server-owned catalog (unknown names never pass),
 *   2. eligibility (a write tool only for a turn that may mutate),
 *   3. capability fit (language independent), then lexical overlap as a tie-breaker.
 * Pinned names go through exactly the same gate: pinning cannot bypass eligibility.
 */
export function discoverTools(input: ToolDiscoveryInput): ToolDiscoveryResult {
  const catalog = new Map(TOOL_CATALOG.map((tool) => [tool.name, tool]));
  const requestTokens = new Set(tokens(input.text));
  const tasks = new Set(input.interpretation.intents.length ? input.interpretation.intents : [input.interpretation.intent]);
  const capabilities = new Set(requiredCapabilities(input.semantic, [...tasks]));
  const explicitlyAllowed = input.semantic.explicitMutation || input.semantic.instructional;
  const planningTurn = tasks.has("planning");
  // A workspace_change intent from the deterministic router already carries authorization
  // evidence (the regex matched an explicit mutation cue) even when semantic flags are absent.
  const deterministicMutation = input.interpretation.source === "deterministic"
    && (tasks.has("workspace_change") || input.interpretation.intent === "workspace_change");
  const mayMutate = input.interpretation.actionable
    && !input.interpretation.requiresClarification
    && input.interpretation.source !== "fallback"
    && (explicitlyAllowed || deterministicMutation);
  const domains = new Set<string>([
    ...input.semantic.domains,
    ...(input.semantic.domain !== "general" ? [input.semantic.domain] : []),
  ]);
  // commit_schedule is only relevant when the user explicitly confirms/approves.
  const textHasCommitSignal = input.text.split(/\s+/u).some((w) => COMMIT_SIGNALS.has(w.replace(/[^\p{L}]/gu, "")));

  const scores: Record<string, number> = {};
  const withheld: string[] = [];
  const rejected: string[] = [];

  const eligible = (name: string): { ok: boolean; reason?: "unknown" | "write" } => {
    const tool = catalog.get(name);
    if (!tool) return { ok: false, reason: "unknown" };
    // commit_schedule needs an explicit approval signal in the text — domain match alone is not enough.
    if (name === "commit_schedule" && !textHasCommitSignal) return { ok: false, reason: "write" };
    if (tool.mode !== "write") return { ok: true };
    // A proposal never writes by itself; it may be discovered on a planning turn.
    const approvalGatedProposal = tool.requiresApproval && planningTurn;
    if (mayMutate || approvalGatedProposal) return { ok: true };
    return { ok: false, reason: "write" };
  };

  for (const tool of TOOL_CATALOG) {
    const verdict = eligible(tool.name);
    if (!verdict.ok) {
      (verdict.reason === "write" ? withheld : rejected).push(tool.name);
      continue;
    }
    let score = 0;
    for (const capability of CAPABILITY_BY_TOOL[tool.name] ?? []) if (capabilities.has(capability)) score += 3;
    for (const domain of tool.domains) if (domains.has(domain)) score += 1;
    for (const token of tokens(tool.description)) if (requestTokens.has(token)) score += 0.5;
    if (tool.mode === "write" && input.semantic.explicitMutation) score += 1;
    if (score > 0) scores[tool.name] = Number(score.toFixed(2));
  }

  // Pinned names are subject to the same gate — no bypass, no resurrection.
  const pinned: string[] = [];
  for (const name of input.pinned ?? []) {
    const verdict = eligible(name);
    if (!verdict.ok) {
      if (!withheld.includes(name) && !rejected.includes(name)) {
        (verdict.reason === "write" ? withheld : rejected).push(name);
      }
      continue;
    }
    pinned.push(name);
    if (!(name in scores)) scores[name] = 2;
  }

  const ranked = Object.entries(scores)
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    .map(([name]) => name);
  const limit = input.maxTools ?? 8;
  const names = [...new Set([...pinned, ...ranked])].slice(0, limit);

  return { names, scores, withheld, rejected };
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
