import { AppError } from "../../common/errors/app-error.js";
import { prisma } from "../../infrastructure/prisma.js";
import { logger } from "../../infrastructure/logger.js";
import { getTool, type Tool, type ToolHandlerOptions } from "./ai.tools.js";
import { isApprovalToolAuthorized, isDraftToolAuthorized, type DraftAuthorizationContext } from "./ai-tool-authorization.js";
import { isToolPolicyValid } from "./ai-tool-policy.js";

export type ToolExecutionSource = "chat" | "agent" | "prefetch" | "approval" | "internal_ai";

export type TrustedRequestRestrictions = {
  readOnly?: boolean;
  noMutation?: boolean;
  noDraftPersistence?: boolean;
  noExternalEffects?: boolean;
  previewOnly?: boolean;
};

/** Constructed only by server-side callers from authenticated and resolved state. */
export type ToolExecutionContext = {
  source: ToolExecutionSource;
  userId: string;
  workspaceId?: string | null;
  conversationId?: string;
  agentRunId?: string;
  requestId?: string;
  timezone?: string;
  locale?: string;
  signal?: AbortSignal;
  restrictions?: TrustedRequestRestrictions;
  allowedToolNames?: ReadonlySet<string>;
  authorization?: DraftAuthorizationContext;
};

export type SafeValidationIssue = { path: string; code: string };
export type SafeToolExecutionError = { code: string; message: string; statusCode?: number };

export type ToolExecutionResult =
  | { status: "success"; toolName: string; data: unknown; summary?: string }
  | { status: "approval_required"; toolName: string; validatedArgs: unknown; summary: string }
  | { status: "denied"; toolName: string; code: string }
  | { status: "invalid_input"; toolName: string; issues: SafeValidationIssue[] }
  | { status: "failed"; toolName: string; error: SafeToolExecutionError; indeterminate?: true }
  | { status: "cancelled"; toolName: string };

const ALLOWED_SOURCES = new Set<ToolExecutionSource>(["chat", "agent", "prefetch", "approval", "internal_ai"]);

function cancelled(context: ToolExecutionContext): boolean {
  return context.signal?.aborted === true;
}

function logOutcome(input: { context: ToolExecutionContext; toolName: string; effect: string; outcome: string; durationMs: number; policyDecision: string; errorCode?: string }): void {
  try {
    logger.info({
      event: "ai.tool.execution",
      toolName: input.toolName,
      source: input.context.source,
      effect: input.effect,
      outcome: input.outcome,
      policyDecision: input.policyDecision,
      durationMs: input.durationMs,
      ...(input.errorCode ? { errorCode: input.errorCode } : {}),
      ...(input.context.requestId ? { requestId: input.context.requestId } : {}),
      ...(input.context.conversationId ? { conversationId: input.context.conversationId } : {}),
      ...(input.context.agentRunId ? { agentRunId: input.context.agentRunId } : {}),
    }, "AI tool execution completed");
  } catch {
    // Telemetry must never affect execution or cause a handler to run twice.
  }
}

function result<T extends ToolExecutionResult>(
  output: T,
  context: ToolExecutionContext,
  effect: string,
  startedAt: number,
  policyDecision: string,
  errorCode?: string,
): T {
  logOutcome({ context, toolName: output.toolName, effect, outcome: output.status, durationMs: Math.max(0, Date.now() - startedAt), policyDecision, ...(errorCode ? { errorCode } : {}) });
  return output;
}

function denied(toolName: string, code: string, context: ToolExecutionContext, effect: string, startedAt: number): ToolExecutionResult {
  return result({ status: "denied", toolName, code }, context, effect, startedAt, "deny", code);
}

function resolveTool(toolName: string, context: ToolExecutionContext, startedAt: number): Tool | ToolExecutionResult {
  if (!toolName || typeof toolName !== "string") return denied(String(toolName), "TOOL_NOT_FOUND", context, "unknown", startedAt);
  const tool = getTool(toolName);
  if (!tool) return denied(toolName, "TOOL_NOT_FOUND", context, "unknown", startedAt);
  if (!isToolPolicyValid(tool)) return denied(toolName, "TOOL_UNAVAILABLE", context, "unknown", startedAt);
  if (context.allowedToolNames && !context.allowedToolNames.has(toolName)) return denied(toolName, "TOOL_NOT_ALLOWED", context, tool.policy.effects.join(","), startedAt);
  if (context.source === "approval") return denied(toolName, "APPROVAL_CONTEXT_REQUIRED", context, tool.policy.effects.join(","), startedAt);

  const restrictions = context.restrictions;
  if (context.source === "prefetch" && (tool.policy.dispatch !== "query" || !tool.policy.prefetch || tool.policy.effects.some((effect) => effect !== "query"))) {
    return denied(toolName, "PREFETCH_POLICY_DENIED", context, tool.policy.effects.join(","), startedAt);
  }
  if ((restrictions?.readOnly || restrictions?.noMutation || restrictions?.previewOnly) && tool.policy.dispatch === "approval_write") {
    return denied(toolName, "RESTRICTED_OPERATION", context, tool.policy.effects.join(","), startedAt);
  }
  if ((restrictions?.readOnly || restrictions?.noDraftPersistence || restrictions?.noMutation || restrictions?.previewOnly) && tool.policy.dispatch === "draft") {
    return denied(toolName, "RESTRICTED_OPERATION", context, tool.policy.effects.join(","), startedAt);
  }
  if (restrictions?.noExternalEffects && tool.policy.effects.some((effect) => String(effect).startsWith("external_"))) {
    return denied(toolName, "RESTRICTED_OPERATION", context, tool.policy.effects.join(","), startedAt);
  }
  return tool;
}

function safeError(error: unknown): SafeToolExecutionError {
  if (error instanceof AppError) return { code: error.code, message: error.message, statusCode: error.statusCode };
  return { code: "EXECUTION_FAILED", message: "The tool could not be completed." };
}

/**
 * Shared unprivileged dispatch. Query and explicitly authorized draft tools may
 * execute here; approval-write tools only return validated data for the existing
 * caller-owned approval workflow and never invoke their mutation handlers.
 */
export async function executeAiTool(input: {
  toolName: string;
  input: unknown;
  context: ToolExecutionContext;
}): Promise<ToolExecutionResult> {
  const startedAt = Date.now();
  const { toolName, context } = input;
  if (!ALLOWED_SOURCES.has(context.source) || typeof context.userId !== "string" || !context.userId.trim()) {
    return denied(toolName, "INVALID_EXECUTION_CONTEXT", context, "unknown", startedAt);
  }
  if (cancelled(context)) return result({ status: "cancelled", toolName }, context, "unknown", startedAt, "cancelled");
  const resolved = resolveTool(toolName, context, startedAt);
  if ("status" in resolved) return resolved;
  const tool = resolved;
  const effect = tool.policy.effects.join(",");
  const parsed = tool.schema.safeParse(input.input);
  if (!parsed.success) {
    return result({
      status: "invalid_input",
      toolName,
      issues: parsed.error.issues.slice(0, 20).map((issue) => ({ path: issue.path.map(String).join("."), code: issue.code })),
    }, context, effect, startedAt, "schema_rejected", "INVALID_TOOL_INPUT");
  }

  if (tool.policy.dispatch === "draft" && (!context.authorization || !isDraftToolAuthorized(toolName, context.authorization))) {
    return denied(toolName, "POLICY_DENIED", context, effect, startedAt);
  }
  let summary = toolName;
  try { summary = tool.summarize(parsed.data); } catch { /* summaries are optional metadata */ }
  if (tool.policy.dispatch === "approval_write") {
    if (!context.authorization || !isApprovalToolAuthorized(toolName, context.authorization)) {
      return denied(toolName, "POLICY_DENIED", context, effect, startedAt);
    }
    return result({ status: "approval_required", toolName, validatedArgs: parsed.data, summary }, context, effect, startedAt, "approval_required");
  }
  if (cancelled(context)) return result({ status: "cancelled", toolName }, context, effect, startedAt, "cancelled");

  try {
    const data = await tool.execute(context.userId, parsed.data, context.workspaceId ?? undefined, undefined, context.signal);
    return result({ status: "success", toolName, data, summary }, context, effect, startedAt, "allow");
  } catch (error) {
    if (cancelled(context) && !(error instanceof AppError)) {
      return result({ status: "cancelled", toolName }, context, effect, startedAt, "cancelled", "EXECUTION_CANCELLED");
    }
    const normalized = safeError(error);
    return result({ status: "failed", toolName, error: normalized }, context, effect, startedAt, "handler_failed", normalized.code);
  }
}

/**
 * Approval-only dispatch. It reloads the canonical pending-action record and
 * requires the action to be claimed as executing for the authenticated owner
 * and exact workspace before deriving handler arguments/options from storage.
 */
export async function executeApprovedAiAction(input: {
  actionId: string;
  context: ToolExecutionContext & { source: "approval"; workspaceId: string };
}): Promise<ToolExecutionResult> {
  const startedAt = Date.now();
  const { context, actionId } = input;
  if (context.source !== "approval" || typeof context.userId !== "string" || !context.userId.trim()
    || typeof context.workspaceId !== "string" || !context.workspaceId.trim() || !actionId.trim()) {
    return denied("unknown", "INVALID_EXECUTION_CONTEXT", context, "approval_workflow", startedAt);
  }
  if (cancelled(context)) return result({ status: "cancelled", toolName: "unknown" }, context, "approval_workflow", startedAt, "cancelled");
  let action: Awaited<ReturnType<typeof prisma.aiPendingAction.findFirst>>;
  try {
    action = await prisma.aiPendingAction.findFirst({
      where: { id: actionId, userId: context.userId, workspaceId: context.workspaceId, status: "executing" },
    });
  } catch (error) {
    const normalized = safeError(error);
    return result({ status: "failed", toolName: "unknown", error: normalized }, context, "approval_workflow", startedAt, "approval_lookup_failed", normalized.code);
  }
  if (!action) return denied("unknown", "APPROVAL_INVALID", context, "approval_workflow", startedAt);
  const toolName = action.tool;
  const tool = getTool(toolName);
  if (!tool || !isToolPolicyValid(tool) || tool.policy.dispatch !== "approval_write" || tool.policy.approval !== "required") {
    return denied(toolName, "TOOL_UNAVAILABLE", context, "approval_workflow", startedAt);
  }
  if (!context.userId.trim() || !context.workspaceId || (context.allowedToolNames && !context.allowedToolNames.has(toolName))) {
    return denied(toolName, "INVALID_EXECUTION_CONTEXT", context, tool.policy.effects.join(","), startedAt);
  }
  if (cancelled(context)) return result({ status: "cancelled", toolName }, context, tool.policy.effects.join(","), startedAt, "cancelled");
  const parsed = tool.schema.safeParse(action.args);
  if (!parsed.success) {
    return result({ status: "invalid_input", toolName, issues: parsed.error.issues.slice(0, 20).map((issue) => ({ path: issue.path.map(String).join("."), code: issue.code })) }, context, tool.policy.effects.join(","), startedAt, "stored_action_rejected", "INVALID_TOOL_INPUT");
  }
  if (cancelled(context)) return result({ status: "cancelled", toolName }, context, tool.policy.effects.join(","), startedAt, "cancelled");

  const executionOptions: ToolHandlerOptions = {
    idempotencyKey: `ai-action:${action.id}`,
    ...(action.taskVersion !== null ? { expectedTaskVersion: action.taskVersion } : {}),
  };
  try {
    const data = await tool.execute(context.userId, parsed.data, context.workspaceId, executionOptions, context.signal);
    return result({ status: "success", toolName, data }, context, tool.policy.effects.join(","), startedAt, "approved_action_dispatched");
  } catch (error) {
    const normalized = safeError(error);
    if (error instanceof AppError) {
      return result({ status: "failed", toolName, error: normalized }, context, tool.policy.effects.join(","), startedAt, "approved_handler_failed", normalized.code);
    }
    // A thrown non-domain error after dispatch does not prove a persistent write
    // was rolled back. Approval orchestration must keep this state indeterminate.
    return result({ status: "failed", toolName, error: { code: "EXECUTION_STATE_UNKNOWN", message: "The action outcome could not be confirmed." }, indeterminate: true }, context, tool.policy.effects.join(","), startedAt, "approved_handler_indeterminate", "EXECUTION_STATE_UNKNOWN");
  }
}
