import { describe, expect, it } from "vitest";
import {
  conversationUnderstandingTools,
  hasNearMissIntentCue,
  parseGroundedConversationUnderstanding,
  shouldUseConversationUnderstanding,
  type ConversationUnderstanding,
} from "../../src/modules/ai/conversation-understanding.js";
import { buildDialogueFrame } from "../../src/modules/ai/dialogue-intelligence.js";
import { classifySemanticIntent } from "../../src/modules/ai/semantic-intent.js";
import type { DialogueState } from "../../src/modules/ai/dialogue-state.js";

function understanding(overrides: Partial<ConversationUnderstanding> = {}): ConversationUnderstanding {
  return {
    turnKind: "request",
    route: "workspace_change",
    domains: ["task"],
    action: "create",
    operation: "write",
    confidence: 0.94,
    explicitness: "explicit",
    referencesPreviousContext: false,
    slots: {
      taskTitle: { value: "فیزیک ۴", evidence: "فیزیک 4" },
      calendarTitle: null,
      goalTitle: null,
      projectTitle: null,
      dateExpression: { value: "فردا", evidence: "فردا" },
      timeRange: { value: "۶ تا ۸ بعدازظهر", evidence: "۶ تا ۸ بعدازظهر" },
      normalizedTimeRange24: { value: "18:00–20:00", evidence: "۶ تا ۸ بعدازظهر" },
      dayPart: { value: "بعدازظهر", evidence: "بعدازظهر" },
      targetReference: null,
      assigneeName: null,
    },
    missingSlots: [],
    clarification: null,
    ...overrides,
  };
}

describe("model-assisted conversational understanding", () => {
  it("accepts extracted values only when their evidence appears in user messages", () => {
    const raw = understanding({
      slots: {
        ...understanding().slots,
        taskTitle: { value: "فیزیک ۴", evidence: "فیزیک 4" },
        goalTitle: { value: "استخدام در گوگل", evidence: "استخدام در گوگل" },
      },
    });
    const parsed = parseGroundedConversationUnderstanding(raw, "برای فردا فیزیک 4 از ساعت ۶ تا ۸ بعدازظهر");
    expect(parsed?.slots.taskTitle?.value).toBe("فیزیک ۴");
    expect(parsed?.slots.normalizedTimeRange24?.value).toBe("18:00–20:00");
    expect(parsed?.slots.goalTitle).toBeNull();
  });

  it("allows an obvious spelling correction while retaining the exact original evidence", () => {
    const raw = understanding({
      slots: {
        ...understanding().slots,
        taskTitle: { value: "مطالعه ریاضی", evidence: "مطاله ریاضی" },
      },
    });
    const parsed = parseGroundedConversationUnderstanding(raw, "یه تسک برای مطاله ریاضی بزار");
    expect(parsed?.slots.taskTitle).toEqual({ value: "مطالعه ریاضی", evidence: "مطاله ریاضی" });
  });

  it("rejects a grounded but unrelated replacement disguised as a spelling correction", () => {
    const raw = understanding({
      slots: {
        ...understanding().slots,
        taskTitle: { value: "مطالعه زبان", evidence: "مطاله ریاضی" },
      },
    });
    const parsed = parseGroundedConversationUnderstanding(raw, "یه تسک برای مطاله ریاضی بزار");
    expect(parsed?.slots.taskTitle).toBeNull();
  });

  it("does not silently rewrite a short proper name as a spelling correction", () => {
    const raw = understanding({
      slots: {
        ...understanding().slots,
        taskTitle: { value: "Maya", evidence: "Mya" },
      },
    });
    const parsed = parseGroundedConversationUnderstanding(raw, "Create a task for Mya");
    expect(parsed?.slots.taskTitle).toBeNull();
  });

  it("accepts a grounded normalized range for Persian spoken hour words", () => {
    const raw = understanding({
      slots: {
        ...understanding().slots,
        timeRange: { value: "شش تا هشت عصر", evidence: "شش تا هشت عصر" },
        normalizedTimeRange24: { value: "18:00–20:00", evidence: "شش تا هشت عصر" },
        dayPart: { value: "عصر", evidence: "عصر" },
      },
    });
    const parsed = parseGroundedConversationUnderstanding(raw, "فردا فیزیک ۴ از ساعت شش تا هشت عصر بساز");
    expect(parsed?.slots.normalizedTimeRange24).toEqual({ value: "18:00–20:00", evidence: "شش تا هشت عصر" });
  });

  it("rejects evidence stitched across separate user turns", () => {
    const raw = understanding({
      slots: {
        ...understanding().slots,
        timeRange: { value: "۶ تا ۸", evidence: "۶ تا ۸" },
        dayPart: { value: "بعدازظهر", evidence: "بعدازظهر" },
        normalizedTimeRange24: { value: "18:00–20:00", evidence: "۶ تا ۸ بعدازظهر" },
      },
    });
    const parsed = parseGroundedConversationUnderstanding(raw, [
      { role: "user", content: "فردا فیزیک ۴ از ساعت ۶ تا ۸" },
      { role: "assistant", content: "صبح یا بعدازظهر؟" },
      { role: "user", content: "بعدازظهر" },
    ]);
    expect(parsed?.slots.timeRange?.value).toBe("۶ تا ۸");
    expect(parsed?.slots.dayPart?.value).toBe("بعدازظهر");
    expect(parsed?.slots.normalizedTimeRange24).toBeNull();
  });

  it("rejects normalized 24-hour times when the source has no day-part or 24-hour evidence", () => {
    const raw = understanding({
      slots: {
        ...understanding().slots,
        timeRange: { value: "6 تا 8", evidence: "6 تا 8" },
        normalizedTimeRange24: { value: "18:00–20:00", evidence: "6 تا 8" },
        dayPart: null,
      },
    });
    const parsed = parseGroundedConversationUnderstanding(raw, "فردا از 6 تا 8 فیزیک");
    expect(parsed?.slots.normalizedTimeRange24).toBeNull();
  });

  it("maps an explicit task creation to the narrow create_task tool only", () => {
    expect(conversationUnderstandingTools(understanding())).toEqual(["create_task"]);
  });

  it("distinguishes scheduling an existing task from creating a new task", () => {
    const tools = conversationUnderstandingTools(understanding({
      domains: ["task", "calendar"],
      action: "schedule",
    }));
    expect(tools).toEqual(expect.arrayContaining(["list_my_work_tasks", "get_my_work_calendar", "commit_schedule"]));
    expect(tools).not.toContain("create_task");
  });

  it("selects only the relevant registered tools for task, calendar, goal and team intents", () => {
    const deleteTask = conversationUnderstandingTools(understanding({ action: "delete" }));
    expect(deleteTask).toEqual(expect.arrayContaining(["list_my_work_tasks", "delete_task"]));

    const updateCalendar = conversationUnderstandingTools(understanding({
      domains: ["calendar"],
      action: "update",
    }));
    expect(updateCalendar).toEqual(expect.arrayContaining(["get_my_work_calendar", "update_calendar_block"]));

    const goalPlan = conversationUnderstandingTools(understanding({
      route: "planning",
      domains: ["goal"],
      action: "plan",
      operation: "planning",
      explicitness: "explicit",
    }));
    expect(goalPlan).toEqual(expect.arrayContaining(["list_goals", "propose_goal_plan"]));

    const teamAnalysis = conversationUnderstandingTools(understanding({
      route: "workspace_insight",
      domains: ["team"],
      action: "analyze",
      operation: "read",
      explicitness: "none",
    }));
    expect(teamAnalysis).toEqual(["get_team_analytics"]);

    const recoveryPlan = conversationUnderstandingTools(understanding({
      route: "planning",
      domains: ["task"],
      action: "reschedule",
      operation: "planning",
      explicitness: "inferred",
    }));
    expect(recoveryPlan).toEqual(expect.arrayContaining(["list_my_work_tasks", "propose_reschedule"]));

    const scheduleProposal = conversationUnderstandingTools(understanding({
      route: "planning",
      domains: ["task", "calendar"],
      action: "schedule",
      operation: "planning",
      explicitness: "inferred",
    }));
    expect(scheduleProposal).toEqual(expect.arrayContaining(["list_my_work_tasks", "get_my_work_calendar", "propose_schedule"]));
    expect(scheduleProposal).not.toContain("commit_schedule");
  });

  it("never exposes write tools for inferred, ambiguous, or read-only hypothetical intent", () => {
    expect(conversationUnderstandingTools(understanding({ explicitness: "inferred" }))).toEqual([]);
    expect(conversationUnderstandingTools(understanding({ explicitness: "ambiguous" }))).toEqual([]);
    expect(conversationUnderstandingTools(understanding({ operation: "read", explicitness: "none" }))).toEqual([]);
  });

  it("escalates active corrections and unresolved short replies to semantic understanding", () => {
    const state = {
      status: "collecting",
      missingSlots: ["title"],
      lastQuestion: { text: "عنوان تسک چی باشه؟", expectedSlot: "title", askedAt: new Date().toISOString() },
    } as DialogueState;
    const messages = [
      { role: "user" as const, content: "برای فردا یک تسک بساز" },
      { role: "assistant" as const, content: "عنوان تسک چی باشه؟" },
      { role: "user" as const, content: "نه فیزیک ۴" },
    ];
    const frame = buildDialogueFrame(messages);
    const semanticHint = classifySemanticIntent(messages.map((item) => item.content).join("\n"));
    expect(shouldUseConversationUnderstanding({ messages, frame, semanticHint, state })).toBe(true);
  });

  it("skips understanding for greeting-headed conversational questions (latency fast path)", () => {
    const messages = [{ role: "user" as const, content: "سلام چی هستی" }];
    const frame = buildDialogueFrame(messages);
    const semanticHint = classifySemanticIntent(messages[0]!.content);
    expect(shouldUseConversationUnderstanding({ messages, frame, semanticHint, state: null })).toBe(false);
  });

  it("skips understanding when the deterministic hint confidently resolves a standalone request", () => {
    const messages = [{ role: "user" as const, content: "برای فردا یک تسک بساز" }];
    const frame = buildDialogueFrame(messages);
    const semanticHint = classifySemanticIntent(messages[0]!.content);
    expect(semanticHint.confidence).toBeGreaterThanOrEqual(0.8);
    expect(shouldUseConversationUnderstanding({ messages, frame, semanticHint, state: null })).toBe(false);
  });

  it("escalates a verb-less, time-bearing phrase instead of silently treating it as casual chat", () => {
    const messages = [{ role: "user" as const, content: "فردا فیزیک ۴ ساعت ۶ تا ۸" }];
    const frame = buildDialogueFrame(messages);
    const semanticHint = classifySemanticIntent(messages[0]!.content);
    expect(shouldUseConversationUnderstanding({ messages, frame, semanticHint, state: null })).toBe(true);
  });

  it("sends a direct answer to a title clarification through model understanding (v18.93)", () => {
    const state = {
      status: "collecting",
      intent: { originalRequest: "یک تسک برام بساز" },
      missingSlots: ["title"],
      lastQuestion: { text: "عنوان تسک چی باشه؟", expectedSlot: "title", askedAt: new Date().toISOString() },
    } as unknown as DialogueState;
    const messages = [
      { role: "user" as const, content: "یک تسک برام بساز" },
      { role: "assistant" as const, content: "حتماً. عنوان تسک چی باشه؟" },
      { role: "user" as const, content: "طراحی دیجیتال" },
    ];
    const frame = buildDialogueFrame(messages);
    const semanticHint = classifySemanticIntent(messages.map((item) => item.content).join("\n"));
    expect(shouldUseConversationUnderstanding({
      messages,
      frame,
      semanticHint,
      state,
      hasDeterministicallyResolvedReply: true,
    })).toBe(true);
  });

  it("sends a clear planning request through model understanding (v18.93)", () => {
    const messages = [{ role: "user" as const, content: "Plan my week" }];
    const frame = buildDialogueFrame(messages);
    const semanticHint = classifySemanticIntent(messages[0]!.content);
    expect(frame.intentHint).toBe("planning");
    expect(shouldUseConversationUnderstanding({ messages, frame, semanticHint, state: null })).toBe(true);
  });

  it("escalates misspelled action verbs instead of dropping the request at the regex router", () => {
    const messages = [{ role: "user" as const, content: "creat a tak for physics" }];
    const frame = buildDialogueFrame(messages);
    const semanticHint = classifySemanticIntent(messages[0]!.content);
    expect(shouldUseConversationUnderstanding({ messages, frame, semanticHint, state: null })).toBe(true);
  });

  it("detects a misspelled activity/title word even when the task command itself is deterministic", () => {
    const text = "یه تسک برای مطاله ریاضی بزار";
    const messages = [{ role: "user" as const, content: text }];
    const frame = buildDialogueFrame(messages);
    const semanticHint = classifySemanticIntent(text);

    expect(hasNearMissIntentCue(text)).toBe(true);
    // The production path can already parse this as an explicit task request.
    // A likely typo must override that fast-path shortcut so NLU can normalize
    // the title while retaining the original user phrase as evidence.
    expect(shouldUseConversationUnderstanding({
      messages,
      frame,
      semanticHint,
      state: null,
      hasDeterministicallyResolvedRequest: true,
    })).toBe(true);
  });

  it("detects transposed and misspelled action/domain words together", () => {
    expect(hasNearMissIntentCue("cretae a taks for physcis tomorrow")).toBe(true);
    expect(hasNearMissIntentCue("creat a تسک برای فیزیک")).toBe(true);
    expect(hasNearMissIntentCue("Create a task and asign it to a teammate")).toBe(true);
    expect(hasNearMissIntentCue("یه تسکک برای مطالعه بساز")).toBe(true);
  });

  it("does not escalate ordinary conversation for an isolated unrelated typo", () => {
    expect(hasNearMissIntentCue("I am happi today and the weather is nice")).toBe(false);
  });

  it("still sends a typo-bearing hypothetical to NLU instead of assuming it is a write request", () => {
    const text = "به نظرت یه تسک برای مطاله بسازم؟";
    const messages = [{ role: "user" as const, content: text }];
    const frame = buildDialogueFrame(messages);
    const semanticHint = classifySemanticIntent(text);
    expect(shouldUseConversationUnderstanding({ messages, frame, semanticHint, state: null })).toBe(true);
  });

  it("escalates a day-part answer when the active dialogue has lost a required title", () => {
    const state = {
      status: "collecting",
      intent: { originalRequest: "برای فردا یک تسک فیزیک از ساعت ۶ تا ۸ بساز" },
      slots: { date: { value: "2026-12-09", source: "user", confidence: 0.9, updatedAt: new Date().toISOString() } },
      missingSlots: ["title"],
      lastQuestion: { text: "صبح یا بعدازظهر؟", expectedSlot: "date_time", askedAt: new Date().toISOString() },
    } as unknown as DialogueState;
    const messages = [
      { role: "user" as const, content: "برای فردا یک تسک فیزیک از ساعت ۶ تا ۸ بساز" },
      { role: "assistant" as const, content: "صبح یا بعدازظهر؟" },
      { role: "user" as const, content: "بعدازظهر" },
    ];
    const frame = buildDialogueFrame(messages);
    const semanticHint = classifySemanticIntent(messages.map((item) => item.content).join("\n"));
    expect(shouldUseConversationUnderstanding({ messages, frame, semanticHint, state })).toBe(true);
  });

  it("sends a fully grounded day-part clarification through model understanding (v18.93)", () => {
    const state = {
      status: "collecting",
      intent: { originalRequest: "برای فردا یک تسک فیزیک از ساعت ۶ تا ۸ بساز" },
      slots: {
        title: { value: "فیزیک", source: "user", confidence: 0.96, updatedAt: new Date().toISOString() },
        date: { value: "2026-12-09", source: "user", confidence: 0.9, updatedAt: new Date().toISOString() },
        timeRangeExpression: { value: "۶ تا ۸", source: "user", confidence: 0.9, updatedAt: new Date().toISOString() },
      },
      missingSlots: [],
      lastQuestion: { text: "صبح یا بعدازظهر؟", expectedSlot: "date_time", askedAt: new Date().toISOString() },
    } as unknown as DialogueState;
    const messages = [
      { role: "user" as const, content: "برای فردا یک تسک فیزیک از ساعت ۶ تا ۸ بساز" },
      { role: "assistant" as const, content: "صبح یا بعدازظهر؟" },
      { role: "user" as const, content: "بعدازظهر" },
    ];
    const frame = buildDialogueFrame(messages);
    const semanticHint = classifySemanticIntent(messages.map((item) => item.content).join("\n"));
    expect(shouldUseConversationUnderstanding({ messages, frame, semanticHint, state })).toBe(true);
  });

  it("escalates hypothetical and negated command wording before deterministic write routing", () => {
    for (const text of [
      "به نظرت یه تسک برای فیزیک بسازم؟",
      "I don't want you to create a task for physics",
      "What if I create a task for physics tomorrow?",
    ]) {
      const messages = [{ role: "user" as const, content: text }];
      const frame = buildDialogueFrame(messages);
      const semanticHint = classifySemanticIntent(text);
      expect(shouldUseConversationUnderstanding({ messages, frame, semanticHint, state: null })).toBe(true);
    }
  });

  it("escalates natural workload language that does not contain a fixed command phrase", () => {
    const messages = [{ role: "user" as const, content: "این هفته سرم خیلی شلوغه، یه کم سبک‌ترش کن" }];
    const frame = buildDialogueFrame(messages);
    const semanticHint = classifySemanticIntent(messages[0]!.content);
    expect(shouldUseConversationUnderstanding({ messages, frame, semanticHint, state: null })).toBe(true);
  });

  it("escalates natural calendar phrasing that asks NEXORA to find room without naming a tool", () => {
    const text = "فردا یه تایم برای درس خوندن پیدا کن";
    const messages = [{ role: "user" as const, content: text }];
    const frame = buildDialogueFrame(messages);
    const semanticHint = classifySemanticIntent(text);
    expect(shouldUseConversationUnderstanding({ messages, frame, semanticHint, state: null })).toBe(true);
  });

  it("sends ordinary personal conversation through model understanding (v18.93)", () => {
    const messages = [{ role: "user" as const, content: "امروز خیلی خسته‌ام" }];
    const frame = buildDialogueFrame(messages);
    const semanticHint = classifySemanticIntent(messages[0]!.content);
    expect(shouldUseConversationUnderstanding({ messages, frame, semanticHint, state: null })).toBe(true);
  });

  it("does not spend an understanding call on a greeting", () => {
    const messages = [{ role: "user" as const, content: "سلام" }];
    const frame = buildDialogueFrame(messages);
    const semanticHint = classifySemanticIntent("سلام");
    expect(shouldUseConversationUnderstanding({ messages, frame, semanticHint, state: null })).toBe(false);
  });

  it("uses model understanding even for a clear, high-confidence task command (v18.93)", () => {
    const messages = [{ role: "user" as const, content: "Add task: Buy a notebook" }];
    const frame = buildDialogueFrame(messages);
    const semanticHint = classifySemanticIntent(messages[0]!.content);
    expect(shouldUseConversationUnderstanding({ messages, frame, semanticHint, state: null })).toBe(true);
  });
});
