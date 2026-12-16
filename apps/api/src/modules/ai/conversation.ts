import type { ChatMessage } from "./chat.service.js";
import type { ProviderMessage } from "./provider.js";
import type { DialogueFrame } from "./dialogue-intelligence.js";
import type { AiChatModelProfile } from "./chat-model-routing.js";

/**
 * Every tool round re-sends the whole conversation, so history length is
 * multiplied by the number of rounds. These caps bound that cost while
 * keeping the recent turns the model actually needs.
 */
export const HISTORY_LIMITS = {
  /** Most recent messages kept (the final user message is always kept). */
  maxMessages: 8,
  /** Older messages are bounded; the newest user message is never cut. */
  olderAssistantChars: 700,
  olderUserChars: 900,
  /** Also cap the aggregate history sent on every model/tool round. */
  maxTotalChars: 4500,
} as const;

/** A cancelled/failed turn can be retried without inserting the same user row twice. */
export function isRetryingPendingTurn(conversationId: string | undefined, newestFirstRows: readonly ChatMessage[], message: string): boolean {
  return Boolean(conversationId && newestFirstRows[0]?.role === "user" && newestFirstRows[0]?.content === message);
}

function shorten(text: string, limit: number): string {
  return text.length <= limit ? text : `${text.slice(0, limit)}…[shortened]`;
}

/**
 * Returns a bounded copy of the conversation. The result always starts with
 * a user message (some providers reject an assistant-first history) and ends
 * with the original, untouched final user message.
 */
export function trimConversation(messages: ChatMessage[]): ChatMessage[] {
  if (messages.length === 0) return [];
  const recent = messages.slice(-HISTORY_LIMITS.maxMessages);
  while (recent.length > 1 && recent[0]?.role !== "user") recent.shift();

  const lastIndex = recent.length - 1;
  const bounded = recent.map((message, index) =>
    index === lastIndex
      ? message
      : {
          ...message,
          content: shorten(
            message.content,
            message.role === "assistant" ? HISTORY_LIMITS.olderAssistantChars : HISTORY_LIMITS.olderUserChars,
          ),
        },
  );

  // The latest user turn is authoritative and remains untouched. Drop the
  // oldest complete turns first when the aggregate history still exceeds the
  // budget; this avoids repeatedly paying for stale context on tool rounds.
  const totalChars = () => bounded.reduce((sum, message) => sum + message.content.length, 0);
  while (bounded.length > 1 && totalChars() > HISTORY_LIMITS.maxTotalChars) bounded.shift();
  while (bounded.length > 1 && bounded[0]?.role !== "user") bounded.shift();
  return bounded;
}

/**
 * Profile-aware history selection. Active clarification chains and complex
 * reasoning retain the full bounded history; ordinary requests drop stale
 * unrelated turns before every provider round.
 */
export function selectAdaptiveModelHistory(
  messages: ChatMessage[],
  frame: DialogueFrame,
  profile: AiChatModelProfile,
): ChatMessage[] {
  if (frame.turnKind === "new_topic") return messages.slice(-1);
  if (profile === "reasoning" || frame.referencesPreviousContext || frame.assistantAskedQuestion
    || frame.turnKind === "short_reply" || frame.turnKind === "correction") return messages;

  // Include the preceding user/assistant pair rather than an orphan assistant turn.
  const keep = profile === "fast" ? 3 : 5;
  const selected = messages.slice(-keep);
  while (selected.length > 1 && selected[0]?.role !== "user") selected.shift();
  return selected;
}

/** Tool results from earlier agent rounds are re-sent on every later round; keep only a gist. */
export const AGENT_HISTORY_LIMITS = { olderToolResultChars: 800 } as const;

/**
 * Returns a copy of an agent conversation for the next model call where tool results older
 * than the most recent tool round are shortened. The persisted conversation is untouched
 * (it stays complete for resume/audit); only what is sent to the model shrinks. A six-round
 * mission otherwise re-pays up to 3,000 characters per earlier tool call on every round.
 */
export function compactAgentHistory(messages: ProviderMessage[]): ProviderMessage[] {
  let lastToolIndex = -1;
  messages.forEach((message, index) => {
    if (message.role === "tool") lastToolIndex = index;
  });
  const limit = AGENT_HISTORY_LIMITS.olderToolResultChars;
  return messages.map((message, index) => {
    if (message.role !== "tool" || index === lastToolIndex) return message;
    if (message.results.every((result) => result.content.length <= limit)) return message;
    return {
      role: "tool" as const,
      results: message.results.map((result) =>
        result.content.length <= limit
          ? result
          : { ...result, content: `${result.content.slice(0, limit)}…[earlier result shortened]` },
      ),
    };
  });
}
