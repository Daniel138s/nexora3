import { chat } from "../../src/modules/ai/chat/chat.core.js";
import { prisma } from "../../src/infrastructure/prisma.js";
import { localDate } from "../../src/common/utils/time.js";
import { classifySemanticIntent } from "../../src/modules/ai/semantic-intent.js";
import { setAiProviderForTests } from "../../src/modules/ai/providers/index.js";
import type { AiProvider, ConverseRequest, ConverseResult, StructuredRequest, StructuredResult } from "../../src/modules/ai/provider.js";

export type ScriptedConversationProvider = AiProvider & {
  beginTurn(index: number): void;
  observedUserMessages: Array<{ turnIndex: number; messages: string[] }>;
};

export type ConversationReplayEvidence = {
  turnIndex: number;
  sanitizedUserInput: string;
  detectedIntent: { route: string; action: string; operation: string };
  conversationId: string;
  activeRequestIdentifier: string | null;
  missingFields: string[];
  serverLocalDate: string;
  timezone: string;
  selectedTools: string[];
  authorizationOutcome: string;
  proposalStatus: string[];
  approvalStatus: string[];
  persistedCalendarBlockCount: number;
  verificationOutcome: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function safeString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

export function sanitizeReplayText(value: string): string {
  return value
    .replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/gu, "[email]")
    .replace(/\b[0-9a-f]{8}-[0-9a-f-]{27,}\b/giu, "[id]")
    .replace(/(?:Bearer\s+)[A-Za-z0-9._~-]+/giu, "Bearer [redacted]")
    .slice(0, 500);
}

export function createScriptedConversationProvider(
  respond: (request: ConverseRequest, turnIndex: number) => Promise<ConverseResult> | ConverseResult,
  structuredFallback: AiProvider,
): ScriptedConversationProvider {
  let activeTurnIndex = -1;
  const provider: ScriptedConversationProvider = {
    name: "scripted-test-provider",
    observedUserMessages: [],
    beginTurn(index) { activeTurnIndex = index; },
    async generateStructured(request: StructuredRequest): Promise<StructuredResult> {
      return structuredFallback.generateStructured(request);
    },
    async converse(request: ConverseRequest): Promise<ConverseResult> {
      const messages = request.messages.filter((message) => message.role === "user").map((message) => message.text);
      provider.observedUserMessages.push({ turnIndex: activeTurnIndex, messages });
      return respond(request, activeTurnIndex);
    },
  };
  return provider;
}

export async function replayConversation(input: {
  userId: string;
  workspaceId: string;
  turns: readonly string[];
  now: Date;
  provider: ScriptedConversationProvider;
}) {
  setAiProviderForTests(input.provider);
  let conversationId: string | undefined;
  const turns: Array<{
    response: { conversationId: string; reply: string; toolsUsed: string[]; pendingActions: unknown[] };
    evidence: ConversationReplayEvidence;
  }> = [];
  try {
    for (const [turnIndex, userText] of input.turns.entries()) {
      input.provider.beginTurn(turnIndex);
      const request = conversationId
        ? { conversationId, message: userText }
        : { message: userText };
      const response = await chat(input.userId, request, input.now, undefined, input.workspaceId) as unknown as {
        conversationId: string;
        reply: string;
        toolsUsed: string[];
        pendingActions: unknown[];
      };
      conversationId = response.conversationId;

      const [user, stateRow, actions, proposals, persistedCalendarBlockCount] = await Promise.all([
        prisma.user.findUniqueOrThrow({ where: { id: input.userId }, select: { timezone: true } }),
        prisma.aiDialogueState.findUnique({ where: { conversationId }, select: { state: true } }),
        prisma.aiPendingAction.findMany({ where: { userId: input.userId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { status: true, tool: true, result: true } }),
        prisma.schedulePlanProposal.findMany({ where: { userId: input.userId }, select: { status: true } }),
        prisma.scheduleBlock.count({ where: { userId: input.userId, status: { in: ["planned", "completed"] } } }),
      ]);
      const state = isRecord(stateRow?.state) ? stateRow.state : {};
      const intent = isRecord(state.intent) ? state.intent : {};
      const pendingOperation = isRecord(state.pendingOperation) ? state.pendingOperation : undefined;
      const missingFields: string[] = Array.isArray(state.missingSlots)
        ? state.missingSlots.filter((slot: unknown): slot is string => typeof slot === "string")
        : [];
      const requestStartedAt = safeString(intent.startedAt);
      const activeRequestIdentifier = requestStartedAt ? `${conversationId}:${requestStartedAt}` : null;
      const actionStatuses = actions.map((action: { status: string; result: unknown }) => action.status);
      const verificationOutcome = actionStatuses.includes("failed")
        ? "failed"
        : actionStatuses.includes("executed") && actions.every((action: { status: string; result: unknown }) => action.status !== "executed" || action.result !== null)
          ? "verified-by-approved-action-result"
          : "not-yet-verified";
      const semantic = classifySemanticIntent(userText);
      turns.push({
        response,
        evidence: {
          turnIndex,
          sanitizedUserInput: sanitizeReplayText(userText),
          detectedIntent: { route: semantic.route, action: semantic.action, operation: semantic.operation },
          conversationId,
          activeRequestIdentifier,
          missingFields,
          serverLocalDate: (() => {
            const date = localDate(input.now, user.timezone || "UTC");
            return `${date.year}-${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}`;
          })(),
          timezone: user.timezone,
          selectedTools: Array.isArray(response.toolsUsed) ? response.toolsUsed.filter((tool): tool is string => typeof tool === "string") : [],
          authorizationOutcome: pendingOperation ? `pending:${safeString(pendingOperation.status) ?? "unknown"}` : "no-pending-write",
          proposalStatus: proposals.map((proposal: { status: string }) => proposal.status),
          approvalStatus: actionStatuses,
          persistedCalendarBlockCount,
          verificationOutcome,
        },
      });
    }
    return { conversationId: conversationId ?? null, turns, observedUserMessages: [...input.provider.observedUserMessages] };
  } finally {
    setAiProviderForTests(undefined);
  }
}
