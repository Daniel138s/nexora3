import { describe, expect, it } from "vitest";
import { boundMemoryContext, buildMemoryContext, groupMemoryContext, MEMORY_CONTEXT_TYPES } from "../../src/modules/ai/memory-context.js";

describe("unified typed memory context", () => {
  it("normalizes six source kinds without hiding provenance", () => {
    const records = buildMemoryContext({
      personal: [
        { id: "pref-1", content: "I prefer concise answers", category: "preference" },
        { id: "decision-1", content: "We decided to prioritize launch quality", category: "decisions" },
        { id: "episode-1", content: "I attended a biology conference last week", category: "episodes" },
        { id: "workspace-1", content: "Project Aurora has two open tasks", category: "workspace" },
        { id: "behavior-1", content: "I usually focus best in the morning", category: "behavioral" },
      ],
      thread: ["Create a task for Friday"],
      conversations: [{ conversationId: "chat-1", title: "Biology exam", content: "I am studying biology", createdAt: "2026-12-15T10:00:00.000Z" }],
      situation: {
        generatedAt: "2026-12-16T10:00:00.000Z",
        metrics: { completedTasksLast7Days: 4 },
        recentEpisodes: {
          taskCompletions: [
            { id: "task-1", title: "Review chapter", completedAt: "2026-12-15T10:00:00.000Z" },
            { id: "task-secret", title: "API key: sk-example_abcdefghijklmnop", completedAt: "2026-12-15T09:00:00.000Z" },
          ],
          routineOccurrences: [],
          focusSessions: [],
        },
        signals: [{ id: "focus_window_pattern", kind: "pattern", confidence: "medium", evidence: { strongestWindow: "morning" } }],
      },
      workspace: { counts: { openTasks: 2 } },
      project: { name: "Aurora", status: "active" },
      decision: { nextBestTasks: [{ title: "Review" }], policy: { writesPerformed: false } },
    });
    const grouped = groupMemoryContext(records);

    expect(Object.keys(grouped)).toEqual(MEMORY_CONTEXT_TYPES);
    expect(grouped.personal[0]?.source).toBe("user_saved_memory");
    expect(grouped.conversational.map((item) => item.source)).toEqual(["current_conversation", "prior_conversation"]);
    expect(grouped.episodic.map((item) => item.source)).toEqual(["user_saved_episodic_memory", "recent_activity_aggregate"]);
    expect(grouped.episodic[1]?.content).toMatchObject({ recentEpisodes: { taskCompletions: [{ title: "Review chapter" }] } });
    expect(grouped.workspace).toHaveLength(3);
    expect(grouped.decision.map((item) => item.source)).toEqual(["user_saved_decision_memory", "explainable_decision_briefing"]);
    expect(grouped.behavioral).toHaveLength(2);
    expect(grouped.behavioral[1]?.confidence).toBe("medium");
  });

  it("omits optional timestamps when the situation snapshot has no generatedAt value", () => {
    const records = buildMemoryContext({
      situation: {
        metrics: {},
        signals: [{ id: "signal-1", kind: "pattern", evidence: { window: "morning" } }],
      },
    });
    expect(records).toHaveLength(2);
    expect(records[0]).not.toHaveProperty("observedAt");
    expect(records[1]).not.toHaveProperty("observedAt");
  });

  it("bounds the number and serialized size of context records", () => {
    const records = Array.from({ length: 10 }, (_, index) => ({
      type: "personal" as const,
      source: "user_saved_memory",
      id: String(index),
      content: { text: `fact ${index} ${"x".repeat(1_000)}` },
    }));
    const bounded = boundMemoryContext(records, { maxRecords: 3, maxTotalChars: 1_500, maxContentChars: 240 });
    expect(bounded.length).toBeLessThanOrEqual(3);
    expect(JSON.stringify(bounded).length).toBeLessThanOrEqual(1_500);
    expect(JSON.stringify(bounded)).not.toContain("x".repeat(500));
  });

  it("leaves absent sources empty instead of inventing records", () => {
    const grouped = groupMemoryContext(buildMemoryContext({}));
    expect(Object.values(grouped).every((items) => items.length === 0)).toBe(true);
  });
});
