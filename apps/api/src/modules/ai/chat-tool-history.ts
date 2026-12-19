import type { ProviderMessage } from "./provider.js";

export type ToolResultCompactor = (toolName: string, value: unknown) => unknown;

const COMPACTABLE_READ_TOOLS = new Set([
  "list_workspace_members",
  "list_my_work_tasks",
  "list_tasks",
  "get_my_work_calendar",
  "get_calendar",
  "get_team_analytics",
]);

export function isCompactableChatReadTool(toolName: string): boolean {
  return COMPACTABLE_READ_TOOLS.has(toolName);
}

/**
 * Compact older, successful read results before another chat-model round.
 * The newest tool result stays verbatim; write/approval results and tools
 * without a safe tool-specific projection remain unchanged.
 */
export function compactEarlierChatToolResults(
  messages: readonly ProviderMessage[],
  compactValue: ToolResultCompactor,
): {
  messages: ProviderMessage[];
  compactedResults: number;
  charsSaved: number;
} {
  let newestToolIndex = -1;
  messages.forEach((message, index) => {
    if (message.role === "tool") newestToolIndex = index;
  });
  if (newestToolIndex <= 0) return { messages: [...messages], compactedResults: 0, charsSaved: 0 };

  let compactedResults = 0;
  let charsSaved = 0;
  const compactedMessages = messages.map((message, index): ProviderMessage => {
    if (message.role !== "tool" || index === newestToolIndex) return message;
    let changed = false;
    const results = message.results.map((result) => {
      if (result.isError || !isCompactableChatReadTool(result.name)) return result;
      let parsed: unknown;
      try { parsed = JSON.parse(result.content) as unknown; } catch { return result; }
      let content: string;
      try { content = JSON.stringify(compactValue(result.name, parsed)); } catch { return result; }
      if (!content || content.length >= result.content.length) return result;
      compactedResults += 1;
      charsSaved += result.content.length - content.length;
      changed = true;
      return { ...result, content };
    });
    return changed ? { role: "tool", results } : message;
  });
  return { messages: compactedMessages, compactedResults, charsSaved };
}
