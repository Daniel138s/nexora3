import { describe, expect, it } from "vitest";
import { planPrefetch } from "../../src/modules/ai/chat-prefetch-planner.js";

describe("Prefetch planning policy", () => {
  const now = new Date("2026-11-07T10:00:00.000Z");

  it("plans bounded query calls for known query-only tools", () => {
    expect(planPrefetch(["list_tasks", "get_progress"], now)).toEqual([
      { tool: "list_tasks", input: { status: "todo", limit: 8 } },
      { tool: "list_tasks", input: { status: "in_progress", limit: 6 } },
      { tool: "get_progress", input: {} },
    ]);
  });

  it("never plans write, persistent-draft, or unknown tools", () => {
    expect(planPrefetch([
      "create_task",
      "commit_schedule",
      "propose_goal_plan",
      "propose_schedule",
      "propose_reschedule",
      "not_registered",
    ], now)).toEqual([]);
  });
});
