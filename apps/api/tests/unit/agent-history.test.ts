import { describe, expect, it } from "vitest";
import { AGENT_HISTORY_LIMITS, compactAgentHistory } from "../../src/modules/ai/conversation.js";
import type { ProviderMessage } from "../../src/modules/ai/provider.js";

const big = "x".repeat(AGENT_HISTORY_LIMITS.olderToolResultChars + 500);
const tool = (content: string): ProviderMessage => ({
  role: "tool",
  results: [{ callId: "c", name: "list_tasks", content }],
});

describe("compactAgentHistory", () => {
  it("shortens older tool results but keeps the latest round intact", () => {
    const history: ProviderMessage[] = [
      { role: "user", text: "objective" },
      { role: "assistant", toolCalls: [{ id: "c", name: "list_tasks", input: {} }] },
      tool(big),
      { role: "assistant", toolCalls: [{ id: "d", name: "list_goals", input: {} }] },
      tool(big),
    ];
    const out = compactAgentHistory(history);
    const first = out[2] as Extract<ProviderMessage, { role: "tool" }>;
    const last = out[4] as Extract<ProviderMessage, { role: "tool" }>;
    expect(first.results[0]!.content.length).toBeLessThan(big.length);
    expect(first.results[0]!.content.endsWith("[earlier result shortened]")).toBe(true);
    expect(last.results[0]!.content).toBe(big);
  });

  it("does not mutate the input and leaves small results untouched", () => {
    const history: ProviderMessage[] = [tool("small"), tool(big)];
    const out = compactAgentHistory(history);
    expect(history[0]).toBe(out[0]);
    expect((history[1] as Extract<ProviderMessage, { role: "tool" }>).results[0]!.content).toBe(big);
  });
});
