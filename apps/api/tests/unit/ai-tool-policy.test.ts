import { describe, expect, it } from "vitest";
import { createToolPolicy, isToolPolicyValid } from "../../src/modules/ai/ai-tool-policy.js";

describe("AI tool effect policy", () => {
  it("classifies query-only tools as the sole Prefetch-eligible dispatch", () => {
    expect(createToolPolicy({ name: "list_tasks", mode: "read" })).toEqual({
      dispatch: "query",
      effects: ["query"],
      prefetch: true,
      approval: "none",
    });
  });

  it("classifies recent automatic schedule changes as a read-only query", () => {
    expect(createToolPolicy({ name: "get_recent_auto_changes", mode: "read" })).toEqual({
      dispatch: "query",
      effects: ["query"],
      prefetch: true,
      approval: "none",
    });
  });

  it("marks persisted proposal drafts for review and excludes them from Prefetch", () => {
    for (const name of ["propose_goal_plan", "propose_schedule", "propose_reschedule"]) {
      const policy = createToolPolicy({ name, mode: "read" });
      expect(policy.dispatch).toBe("draft");
      expect(policy.effects).toContain("draft_persistence");
      expect(policy.prefetch).toBe(false);
      expect(policy.approval).toBe("review");
    }
  });

  it("requires approval for mutations and records cross-domain effects", () => {
    expect(createToolPolicy({ name: "create_task", mode: "write" })).toMatchObject({
      dispatch: "approval_write",
      effects: ["task_mutation", "calendar_mutation"],
      prefetch: false,
      approval: "required",
    });
    expect(createToolPolicy({ name: "commit_schedule", mode: "write" }).effects).toEqual([
      "approval_workflow",
      "calendar_mutation",
    ]);
  });

  it("validates the shared runtime metadata invariant and fails closed on tampering", () => {
    const queryPolicy = createToolPolicy({ name: "list_tasks", mode: "read" });
    expect(isToolPolicyValid({ mode: "read", policy: queryPolicy })).toBe(true);
    expect(isToolPolicyValid({ mode: "write", policy: queryPolicy })).toBe(false);
    expect(isToolPolicyValid({ mode: "read", policy: { ...queryPolicy, prefetch: true, effects: ["query", "draft_persistence"] } })).toBe(false);
  });

  it("fails closed for an unclassified tool and a mode/policy mismatch", () => {
    expect(() => createToolPolicy({ name: "unregistered_future_tool", mode: "read" })).toThrow(/Missing fail-closed/);
    expect(() => createToolPolicy({ name: "propose_schedule", mode: "write" })).toThrow(/mismatch/);
  });
});
