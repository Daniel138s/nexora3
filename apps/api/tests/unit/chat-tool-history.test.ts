import { describe, expect, it } from "vitest";
import { compactEarlierChatToolResults, isCompactableChatReadTool } from "../../src/modules/ai/chat-tool-history.js";

function compactTaskList(tool: string, value: unknown): unknown {
  if (tool !== "list_my_work_tasks" || !value || typeof value !== "object" || Array.isArray(value)) return value;
  const record = value as Record<string, unknown>;
  const items = Array.isArray(record.items) ? record.items : [];
  return {
    total: record.total,
    sampleMayBeTruncated: record.sampleMayBeTruncated,
    items: items.map((item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) return item;
      const task = item as Record<string, unknown>;
      return { id: task.id, title: task.title, status: task.status, priority: task.priority };
    }),
  };
}

describe("compactEarlierChatToolResults", () => {
  it("compacts old read results but leaves latest tool evidence intact", () => {
    const noisy = "redundant projection metadata ".repeat(300);
    const latest = JSON.stringify({ id: "goal-1", title: "Launch" });
    const result = compactEarlierChatToolResults([
      { role: "user", text: "Update my task" },
      { role: "assistant", toolCalls: [{ id: "c1", name: "list_my_work_tasks", input: {} }] },
      { role: "tool", results: [{
        callId: "c1", name: "list_my_work_tasks", content: JSON.stringify({
          total: 1, sampleMayBeTruncated: false,
          items: [{ id: "task-1", title: "Prepare report", status: "todo", priority: "high", redundantProjectionMetadata: noisy }],
        }),
      }] },
      { role: "assistant", toolCalls: [{ id: "c2", name: "goal_intelligence", input: { goalId: "goal-1" } }] },
      { role: "tool", results: [{ callId: "c2", name: "goal_intelligence", content: latest }] },
    ], compactTaskList);

    expect(result.compactedResults).toBe(1);
    expect(result.charsSaved).toBeGreaterThan(noisy.length / 2);
    const oldResult = result.messages[2];
    expect(oldResult?.role).toBe("tool");
    if (oldResult?.role === "tool") {
      expect(JSON.parse(oldResult.results[0]!.content)).toEqual({
        total: 1,
        sampleMayBeTruncated: false,
        items: [{ id: "task-1", title: "Prepare report", status: "todo", priority: "high" }],
      });
    }
    const latestResult = result.messages[4];
    expect(latestResult?.role).toBe("tool");
    if (latestResult?.role === "tool") expect(latestResult.results[0]?.content).toBe(latest);
  });

  it("never compacts writes, approvals, errors or unknown tool results", () => {
    const unchanged = JSON.stringify({ payload: "x".repeat(5000) });
    const result = compactEarlierChatToolResults([
      { role: "assistant", toolCalls: [] },
      { role: "tool", results: [
        { callId: "write", name: "create_task", content: unchanged },
        { callId: "proposal", name: "propose_schedule", content: unchanged },
        { callId: "error", name: "list_tasks", content: "not-json".repeat(500), isError: true },
        { callId: "unknown", name: "new_tool", content: unchanged },
      ] },
      { role: "tool", results: [{ callId: "latest", name: "list_tasks", content: "{}" }] },
    ], compactTaskList);

    expect(result.compactedResults).toBe(0);
    const oldResults = result.messages[1];
    expect(oldResults?.role).toBe("tool");
    if (oldResults?.role === "tool") {
      expect(oldResults.results.map((item) => item.content)).toEqual([unchanged, unchanged, "not-json".repeat(500), unchanged]);
    }
  });

  it("uses an explicit allowlist that excludes tools without a safe read projection", () => {
    expect(isCompactableChatReadTool("list_my_work_tasks")).toBe(true);
    expect(isCompactableChatReadTool("list_tasks")).toBe(true);
    expect(isCompactableChatReadTool("get_calendar")).toBe(true);
    expect(isCompactableChatReadTool("get_team_analytics")).toBe(true);
    expect(isCompactableChatReadTool("propose_schedule")).toBe(false);
    expect(isCompactableChatReadTool("create_task")).toBe(false);
    expect(isCompactableChatReadTool("new_tool")).toBe(false);
  });
});
