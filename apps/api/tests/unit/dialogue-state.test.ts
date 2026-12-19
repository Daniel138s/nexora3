import { describe, expect, it } from "vitest";
import type { ConversationUnderstanding } from "../../src/modules/ai/conversation-understanding.js";
import {
  augmentMessagesWithDialogueState,
  deriveDialogueState,
  dialogueStatePromptContext,
  parseDialogueState,
  type DialogueState,
} from "../../src/modules/ai/dialogue-state.js";

const now = new Date("2026-12-06T08:00:00.000Z");
const baseInput = {
  workspaceId: "workspace-1",
  workspaceScope: "personal" as const,
  timezone: "Asia/Tehran",
  now,
};

function firstTaskState(): DialogueState {
  return deriveDialogueState({
    ...baseInput,
    previous: null,
    messages: [{ role: "user", content: "یک تسک برام بساز" }],
    phase: "processing",
  });
}

function collectingTaskState(): DialogueState {
  const processing = firstTaskState();
  return deriveDialogueState({
    ...baseInput,
    previous: processing,
    messages: [
      { role: "user", content: "یک تسک برام بساز" },
      { role: "assistant", content: "حتماً. عنوان تسک چی باشه؟" },
    ],
    assistantMessage: "حتماً. عنوان تسک چی باشه؟",
    phase: "final",
  });
}

describe("persistent dialogue state", () => {
  it("does not turn an affirmative title approval such as 'خوبه' into the title slot", () => {
    const first = deriveDialogueState({
      ...baseInput,
      previous: null,
      messages: [
        { role: "user", content: "برای تقویم یک برنامه بساز" },
        { role: "assistant", content: "عنوان برنامه چی باشه؟" },
      ],
      assistantMessage: "عنوان برنامه چی باشه؟",
      phase: "final",
    });
    const approved = deriveDialogueState({
      ...baseInput,
      previous: first,
      messages: [
        { role: "user", content: "برای تقویم یک برنامه بساز" },
        { role: "assistant", content: "عنوان برنامه چی باشه؟" },
        { role: "user", content: "خوبه" },
        { role: "assistant", content: "عنوان «مطالعه Deep Learning» مورد تأیید است." },
      ],
      assistantMessage: "عنوان «مطالعه Deep Learning» مورد تأیید است.",
      phase: "final",
    });

    expect(approved.slots.title).toBeUndefined();
  });

  it("persists model-grounded task title and date/time expressions across a day-part clarification", () => {
    const originalRequest = "برای فردا یک تسک به اسم «فیزیک 4 - تست تقویم» بساز، از ساعت ۶ تا ۸";
    const understanding: ConversationUnderstanding = {
      turnKind: "request",
      route: "workspace_change",
      domains: ["task", "calendar"],
      action: "create",
      operation: "write",
      confidence: 0.96,
      explicitness: "explicit",
      referencesPreviousContext: false,
      slots: {
        taskTitle: { value: "فیزیک 4 - تست تقویم", evidence: "فیزیک 4 - تست تقویم" },
        calendarTitle: null,
        goalTitle: null,
        projectTitle: null,
        dateExpression: { value: "فردا", evidence: "فردا" },
        timeRange: { value: "۶ تا ۸", evidence: "۶ تا ۸" },
        normalizedTimeRange24: null,
        dayPart: null,
        targetReference: null,
        assigneeName: null,
      },
      missingSlots: ["time_range"],
      clarification: "صبح یا بعدازظهر؟",
    };
    const first = deriveDialogueState({
      ...baseInput,
      previous: null,
      messages: [
        { role: "user", content: originalRequest },
        { role: "assistant", content: "برای اینکه زمان را اشتباه ثبت نکنم، این بازه صبح است یا بعدازظهر/شب؟" },
      ],
      assistantMessage: "برای اینکه زمان را اشتباه ثبت نکنم، این بازه صبح است یا بعدازظهر/شب؟",
      understanding,
      phase: "final",
    });

    expect(first.slots.title?.value).toBe("فیزیک 4 - تست تقویم");
    expect(first.slots.dateExpression?.value).toBe("فردا");
    expect(first.slots.timeRangeExpression?.value).toBe("۶ تا ۸");
    expect(first.lastQuestion?.expectedSlot).toBe("date_time");

    const resumed = deriveDialogueState({
      ...baseInput,
      previous: first,
      messages: [
        { role: "user", content: originalRequest },
        { role: "assistant", content: "برای اینکه زمان را اشتباه ثبت نکنم، این بازه صبح است یا بعدازظهر/شب؟" },
        { role: "user", content: "بعدازظهر" },
        { role: "assistant", content: "زمان‌بندی برای تأیید آماده است." },
      ],
      assistantMessage: "زمان‌بندی برای تأیید آماده است.",
      phase: "final",
    });

    expect(resumed.slots.title?.value).toBe("فیزیک 4 - تست تقویم");
    expect(resumed.slots.dateExpression?.value).toBe("فردا");
    expect(resumed.slots.timeRangeExpression?.value).toBe("۶ تا ۸");
    expect(resumed.collectedAnswers).toContainEqual(expect.objectContaining({ slot: "date_time", text: "بعدازظهر" }));
  });

  it("keeps a hypothetical task question out of the active task-creation state", () => {
    const question: ConversationUnderstanding = {
      turnKind: "question",
      route: "general_assistance",
      domains: ["task"],
      action: "create",
      operation: "read",
      confidence: 0.94,
      explicitness: "none",
      referencesPreviousContext: false,
      slots: {
        taskTitle: null,
        calendarTitle: null,
        goalTitle: null,
        projectTitle: null,
        dateExpression: null,
        timeRange: null,
        normalizedTimeRange24: null,
        dayPart: null,
        targetReference: null,
        assigneeName: null,
      },
      missingSlots: [],
      clarification: null,
    };
    const state = deriveDialogueState({
      ...baseInput,
      previous: null,
      messages: [{ role: "user", content: "به نظرت یک تسک برای فیزیک بسازم؟" }],
      understanding: question,
      phase: "final",
    });
    expect(state.intent?.route).toBe("general_assistance");
    expect(state.missingSlots).not.toContain("title");
    expect(state.status).not.toBe("collecting");
  });

  it("does not persist low-confidence model slots even when their evidence is present", () => {
    const lowConfidence: ConversationUnderstanding = {
      turnKind: "request",
      route: "workspace_change",
      domains: ["task"],
      action: "create",
      operation: "write",
      confidence: 0.41,
      explicitness: "explicit",
      referencesPreviousContext: false,
      slots: {
        taskTitle: { value: "فیزیک ۴", evidence: "فیزیک ۴" },
        calendarTitle: null,
        goalTitle: null,
        projectTitle: null,
        dateExpression: null,
        timeRange: null,
        normalizedTimeRange24: null,
        dayPart: null,
        targetReference: null,
        assigneeName: null,
      },
      missingSlots: [],
      clarification: null,
    };
    const state = deriveDialogueState({
      ...baseInput,
      previous: null,
      messages: [{ role: "user", content: "فیزیک ۴" }],
      understanding: lowConfidence,
      phase: "final",
    });
    expect(state.slots.title).toBeUndefined();
  });

  it("lets a grounded latest-turn correction replace an older task title in dialogue state", () => {
    const previous = deriveDialogueState({
      ...baseInput,
      previous: null,
      messages: [
        { role: "user", content: "یک تسک با عنوان فیزیک ۴ بساز" },
        { role: "assistant", content: "عنوان تسک درست است؟" },
      ],
      assistantMessage: "عنوان تسک درست است؟",
      phase: "final",
    });
    const correction: ConversationUnderstanding = {
      turnKind: "correction",
      route: "workspace_change",
      domains: ["task"],
      action: "update",
      operation: "write",
      confidence: 0.97,
      explicitness: "explicit",
      referencesPreviousContext: true,
      slots: {
        taskTitle: { value: "فیزیک ۲", evidence: "فیزیک ۲" },
        calendarTitle: null,
        goalTitle: null,
        projectTitle: null,
        dateExpression: null,
        timeRange: null,
        normalizedTimeRange24: null,
        dayPart: null,
        targetReference: null,
        assigneeName: null,
      },
      missingSlots: [],
      clarification: null,
    };
    const corrected = deriveDialogueState({
      ...baseInput,
      previous,
      messages: [
        { role: "user", content: "یک تسک با عنوان فیزیک ۴ بساز" },
        { role: "assistant", content: "عنوان تسک درست است؟" },
        { role: "user", content: "نه، فیزیک ۲" },
        { role: "assistant", content: "عنوان اصلاح شد." },
      ],
      assistantMessage: "عنوان اصلاح شد.",
      understanding: correction,
      phase: "final",
    });

    expect(corrected.slots.title?.value).toBe("فیزیک ۲");
  });

  it("stores the original task intent and missing title before provider execution", () => {
    const state = firstTaskState();
    expect(state.status).toBe("processing");
    expect(state.intent?.originalRequest).toBe("یک تسک برام بساز");
    expect(state.intent?.domain).toBe("task");
    expect(state.missingSlots).toContain("title");
    expect(state.slots.timezone?.value).toBe("Asia/Tehran");
    expect(state.entities).toMatchObject({ workspaceId: "workspace-1", workspaceScope: "personal" });
  });

  it("recognizes natural title questions such as اسمش چی باشه", () => {
    const state = deriveDialogueState({
      ...baseInput,
      previous: firstTaskState(),
      messages: [
        { role: "user", content: "یک تسک برام بساز" },
        { role: "assistant", content: "اسمش چی باشه؟" },
      ],
      assistantMessage: "اسمش چی باشه؟",
      phase: "final",
    });
    expect(state.lastQuestion?.expectedSlot).toBe("title");
  });

  it("continues a multi-turn Persian task request and records the supplied title", () => {
    const collecting = deriveDialogueState({
      ...baseInput,
      previous: collectingTaskState(),
      messages: [
        { role: "user", content: "یک تسک برام بساز" },
        { role: "assistant", content: "حتماً. عنوان تسک چی باشه؟" },
        { role: "user", content: "مطالعه فیزیک" },
      ],
      assistantMessage: "تسک آماده تأیید است؟",
      phase: "final",
    });

    expect(collecting.intent?.originalRequest).toBe("یک تسک برام بساز");
    expect(collecting.slots.title?.value).toBe("مطالعه فیزیک");
    expect(collecting.collectedAnswers).toContainEqual(expect.objectContaining({ slot: "title", text: "مطالعه فیزیک" }));
  });

  it("persists pending action identity while keeping user slots distinct from verified entity IDs", () => {
    const previous = firstTaskState();
    const state = deriveDialogueState({
      ...baseInput,
      previous,
      messages: [
        { role: "user", content: "یک تسک برام بساز" },
        { role: "assistant", content: "عنوان تسک چی باشه؟" },
        { role: "user", content: "مطالعه فیزیک" },
      ],
      assistantMessage: "تسک برای تأیید آماده شد.",
      pendingActions: [{
        id: "action-1",
        tool: "create_task",
        status: "pending",
        expiresAt: new Date(now.getTime() + 60 * 60_000),
        args: { title: "مطالعه فیزیک", taskId: "verified-task-1" },
      }],
      toolsUsed: ["create_task"],
      phase: "final",
    });

    expect(state.status).toBe("awaiting_approval");
    expect(state.pendingOperation).toMatchObject({ actionId: "action-1", tool: "create_task", status: "pending" });
    // The title was explicitly supplied by the user. Queueing a verified
    // action confirms the operation, but must not rewrite the title's provenance.
    expect(state.slots.title).toMatchObject({ value: "مطالعه فیزیک", source: "user", confidence: 0.96 });
    // Entity identity is different: taskId is trusted only because it came
    // from the verified action arguments/result.
    expect(state.entities.taskId).toBe("verified-task-1");
    expect(dialogueStatePromptContext(state, now)?.pendingOperation).toMatchObject({ actionId: "action-1" });
  });

  it("preserves user title provenance when a matching create action is queued", () => {
    const previous = collectingTaskState();
    const state = deriveDialogueState({
      ...baseInput,
      previous,
      messages: [
        { role: "user", content: "یک تسک برام بساز" },
        { role: "assistant", content: "حتماً. عنوان تسک چی باشه؟" },
        { role: "user", content: "مطالعه فیزیک" },
      ],
      assistantMessage: "تسک برای تأیید آماده شد.",
      pendingActions: [{
        id: "action-user-title",
        tool: "create_task",
        status: "pending",
        expiresAt: new Date(now.getTime() + 60 * 60_000),
        args: { title: "مطالعه فیزیک" },
      }],
      toolsUsed: ["create_task"],
      phase: "final",
    });

    expect(state.slots.title).toMatchObject({ value: "مطالعه فیزیک", source: "user" });
    expect(state.status).toBe("awaiting_approval");
  });

  it("does not attach an older pending task action to a new task's day-part clarification", () => {
    const oldAction = {
      id: "old-task-action",
      tool: "create_task",
      status: "pending",
      expiresAt: new Date(now.getTime() + 60 * 60_000),
      args: { title: "فیزیک", startAt: "2026-12-07T14:30:00.000Z", dueAt: "2026-12-07T15:30:00.000Z" },
    };
    const oldState = deriveDialogueState({
      ...baseInput,
      previous: null,
      messages: [
        { role: "user", content: "برای فردا ساعت ۱۸ تا ۱۹ یک تسک به اسم فیزیک بساز" },
        { role: "assistant", content: "تسک برای تأیید آماده است؟", pendingActionIds: [oldAction.id] },
      ],
      assistantMessage: "تسک برای تأیید آماده است؟",
      pendingActions: [oldAction],
      toolsUsed: ["create_task"],
      phase: "final",
    });

    const newRequest = "برای فردا ساعت ۶ تا ۷ یک تسک بساز";
    const collectingNewTask = deriveDialogueState({
      ...baseInput,
      previous: oldState,
      messages: [
        { role: "user", content: "برای فردا ساعت ۱۸ تا ۱۹ یک تسک به اسم فیزیک بساز" },
        { role: "assistant", content: "تسک برای تأیید آماده است؟", pendingActionIds: [oldAction.id] },
        { role: "user", content: newRequest },
        { role: "assistant", content: "این بازه صبح است یا بعدازظهر/شب؟", pendingActionIds: [] },
      ],
      assistantMessage: "این بازه صبح است یا بعدازظهر/شب؟",
      pendingActions: [],
      phase: "final",
    });

    const resumed = deriveDialogueState({
      ...baseInput,
      previous: collectingNewTask,
      messages: [
        { role: "user", content: "برای فردا ساعت ۱۸ تا ۱۹ یک تسک به اسم فیزیک بساز" },
        { role: "assistant", content: "تسک برای تأیید آماده است؟", pendingActionIds: [oldAction.id] },
        { role: "user", content: newRequest },
        { role: "assistant", content: "این بازه صبح است یا بعدازظهر/شب؟", pendingActionIds: [] },
        { role: "user", content: "عصر" },
      ],
      pendingActions: [oldAction],
      phase: "processing",
    });

    expect(collectingNewTask.slots.title).toBeUndefined();
    expect(resumed.slots.title).toBeUndefined();
    expect(resumed.pendingOperation).toBeNull();
    expect(resumed.intent?.originalRequest).toBe(newRequest);
  });

  it("restores the original request and the missing clarification prompt when message history is trimmed", () => {
    const state = deriveDialogueState({
      ...baseInput,
      previous: firstTaskState(),
      messages: [
        { role: "user", content: "یک تسک برام بساز" },
        { role: "assistant", content: "عنوان تسک چی باشه؟" },
      ],
      assistantMessage: "عنوان تسک چی باشه؟",
      phase: "final",
    });
    const restored = augmentMessagesWithDialogueState(
      [{ role: "assistant", content: "عنوان تسک چی باشه؟" }, { role: "user", content: "مطالعه فیزیک" }],
      state,
      now,
    );

    expect(restored.map((message) => message.content)).toEqual([
      "یک تسک برام بساز",
      "عنوان تسک چی باشه؟",
      "مطالعه فیزیک",
    ]);
  });

  it("does not leak an old pending intent into a new standalone topic", () => {
    const state = firstTaskState();
    const next = augmentMessagesWithDialogueState(
      [
        { role: "user", content: "یک تسک برام بساز" },
        { role: "assistant", content: "عنوان تسک چی باشه؟" },
        { role: "user", content: "چطور PostgreSQL نصب کنم؟" },
      ],
      state,
      now,
    );
    expect(next.at(-1)?.content).toBe("چطور PostgreSQL نصب کنم؟");
    expect(next).toHaveLength(3);
  });

  it("uses a date collected in an earlier turn when the user supplies the time range later", () => {
    const processing = deriveDialogueState({
      ...baseInput,
      previous: null,
      messages: [{ role: "user", content: "زمان مطالعه را فردا توی تقویم بزار" }],
      phase: "processing",
    });
    const collecting = deriveDialogueState({
      ...baseInput,
      previous: processing,
      messages: [
        { role: "user", content: "زمان مطالعه را فردا توی تقویم بزار" },
        { role: "assistant", content: "از چه ساعتی تا چه ساعتی؟" },
      ],
      assistantMessage: "از چه ساعتی تا چه ساعتی؟",
      phase: "final",
    });
    const answered = deriveDialogueState({
      ...baseInput,
      previous: collecting,
      messages: [
        { role: "user", content: "زمان مطالعه را فردا توی تقویم بزار" },
        { role: "assistant", content: "از چه ساعتی تا چه ساعتی؟" },
        { role: "user", content: "از ۹ تا ۱۰ شب" },
      ],
      assistantMessage: "عنوان برنامه چی باشه؟",
      phase: "final",
    });

    expect(answered.slots.startsAt?.value).toBe("2026-12-07T17:30:00.000Z");
    expect(answered.slots.endsAt?.value).toBe("2026-12-07T18:30:00.000Z");
    expect(answered.missingSlots).toEqual(["title"]);
  });

  it("restores a pending approval prompt for a short confirmation after history compaction", () => {
    const previous = deriveDialogueState({
      ...baseInput,
      previous: collectingTaskState(),
      messages: [
        { role: "user", content: "یک تسک برام بساز" },
        { role: "assistant", content: "عنوان تسک چی باشه؟" },
        { role: "user", content: "مطالعه فیزیک" },
      ],
      assistantMessage: "تسک برای تأیید آماده شد.",
      pendingActions: [{
        id: "action-approval",
        tool: "create_task",
        status: "pending",
        expiresAt: new Date(now.getTime() + 60 * 60_000),
        args: { title: "مطالعه فیزیک" },
      }],
      phase: "final",
    });
    const restored = augmentMessagesWithDialogueState([{ role: "user", content: "بله" }], previous, now);
    expect(restored.map((message) => message.content)).toEqual(["یک تسک برام بساز", "تسک برای تأیید آماده شد.", "بله"]);
  });

  it("retains verified task identity after a successful approval for follow-up references", () => {
    const previous = collectingTaskState();
    const state = deriveDialogueState({
      ...baseInput,
      previous,
      messages: [
        { role: "user", content: "یک تسک برام بساز" },
        { role: "assistant", content: "عنوان تسک چی باشه؟" },
        { role: "user", content: "مطالعه فیزیک" },
      ],
      assistantMessage: "تسک ساخته شد.",
      pendingActions: [{
        id: "action-executed",
        tool: "create_task",
        status: "executed",
        expiresAt: new Date(now.getTime() + 60 * 60_000),
        args: { title: "مطالعه فیزیک" },
        result: { task: { id: "task-verified-1", title: "مطالعه فیزیک" } },
      }],
      toolsUsed: ["create_task"],
      phase: "final",
    });
    expect(state.status).toBe("completed");
    expect(state.entities.taskId).toBe("task-verified-1");
  });

  it("preserves a task identity through a calendar-repair approval and the phrase 'تأیید کردم که'", () => {
    const taskId = "task-calendar-repair-1";
    const createActionId = "action-create-task";
    const scheduleActionId = "action-repair-calendar";
    const originalMessages = [
      { role: "user" as const, content: "یک تسک برام بساز" },
      { role: "assistant" as const, content: "عنوان تسک چی باشه؟" },
      { role: "user" as const, content: "مطالعه فیزیک" },
      { role: "assistant" as const, content: "تسک ساخته شد." },
    ];
    const created = deriveDialogueState({
      ...baseInput,
      previous: collectingTaskState(),
      messages: originalMessages.slice(0, 3),
      assistantMessage: "تسک ساخته شد.",
      pendingActions: [{
        id: createActionId,
        tool: "create_task",
        status: "executed",
        expiresAt: new Date(now.getTime() + 60 * 60_000),
        args: { title: "مطالعه فیزیک" },
        result: { task: { id: taskId, title: "مطالعه فیزیک" } },
      }],
      phase: "final",
    });
    const repairMessages = [
      ...originalMessages,
      { role: "user" as const, content: "توی تقویم نیومده" },
      { role: "assistant" as const, content: "افزودن بلوک تقویم آماده تأیید است." },
    ];
    const awaitingCalendar = deriveDialogueState({
      ...baseInput,
      previous: created,
      messages: repairMessages,
      pendingActions: [
        {
          id: scheduleActionId,
          tool: "commit_schedule",
          status: "pending",
          expiresAt: new Date(now.getTime() + 60 * 60_000),
          args: { blocks: [{ taskId, title: "مطالعه فیزیک" }] },
        },
        {
          id: createActionId,
          tool: "create_task",
          status: "executed",
          expiresAt: new Date(now.getTime() + 60 * 60_000),
          args: { title: "مطالعه فیزیک" },
          result: { task: { id: taskId, title: "مطالعه فیزیک" } },
        },
      ],
      phase: "final",
    });
    expect(awaitingCalendar.pendingOperation).toMatchObject({ actionId: scheduleActionId, tool: "commit_schedule", status: "pending" });
    expect(awaitingCalendar.entities.taskId).toBe(taskId);

    const confirmed = deriveDialogueState({
      ...baseInput,
      previous: awaitingCalendar,
      messages: [...repairMessages, { role: "user" as const, content: "تأیید کردم که" }],
      pendingActions: [
        {
          id: scheduleActionId,
          tool: "commit_schedule",
          status: "executed",
          expiresAt: new Date(now.getTime() + 60 * 60_000),
          args: { blocks: [{ taskId, title: "مطالعه فیزیک" }] },
          result: { blocks: [{ id: "calendar-block-1", taskId, title: "مطالعه فیزیک" }] },
        },
        {
          id: createActionId,
          tool: "create_task",
          status: "executed",
          expiresAt: new Date(now.getTime() + 60 * 60_000),
          args: { title: "مطالعه فیزیک" },
          result: { task: { id: taskId, title: "مطالعه فیزیک" } },
        },
      ],
      phase: "processing",
    });
    expect(confirmed.pendingOperation).toMatchObject({ actionId: scheduleActionId, tool: "commit_schedule", status: "executed" });
    expect(confirmed.entities).toMatchObject({ taskId, calendarBlockId: "calendar-block-1" });
  });

  it("keeps an approved task completed across a later read-only follow-up turn", () => {
    const awaiting = deriveDialogueState({
      ...baseInput,
      previous: collectingTaskState(),
      messages: [
        { role: "user", content: "یک تسک برام بساز" },
        { role: "assistant", content: "حتماً. عنوان تسک چی باشه؟" },
        { role: "user", content: "مطالعه فیزیک" },
      ],
      assistantMessage: "تسک برای تأیید آماده شد.",
      pendingActions: [{
        id: "action-follow-up",
        tool: "create_task",
        status: "pending",
        expiresAt: new Date(now.getTime() + 60 * 60_000),
        args: { title: "مطالعه فیزیک" },
      }],
      toolsUsed: ["create_task"],
      phase: "final",
    });

    const followUpMessages = [
      { role: "user" as const, content: "یک تسک برام بساز" },
      { role: "assistant" as const, content: "حتماً. عنوان تسک چی باشه؟" },
      { role: "user" as const, content: "مطالعه فیزیک" },
      { role: "assistant" as const, content: "تسک برای تأیید آماده شد." },
      { role: "user" as const, content: "همین تسک قبلی رو می‌شناسی؟" },
    ];
    const processing = deriveDialogueState({
      ...baseInput,
      previous: awaiting,
      messages: followUpMessages,
      pendingActions: [{
        id: "action-follow-up",
        tool: "create_task",
        status: "executed",
        expiresAt: new Date(now.getTime() + 60 * 60_000),
        args: { title: "مطالعه فیزیک" },
        result: { task: { id: "verified-task-follow-up", title: "مطالعه فیزیک" } },
      }],
      phase: "processing",
    });

    const completed = deriveDialogueState({
      ...baseInput,
      previous: processing,
      messages: [...followUpMessages, { role: "assistant" as const, content: "بله، تسک مطالعه فیزیک را می‌شناسم." }],
      assistantMessage: "بله، تسک مطالعه فیزیک را می‌شناسم.",
      pendingActions: [],
      phase: "final",
    });

    expect(processing.pendingOperation).toMatchObject({ actionId: "action-follow-up", status: "executed" });
    expect(processing.entities.taskId).toBe("verified-task-follow-up");
    expect(completed.status).toBe("completed");
    expect(completed.pendingOperation).toMatchObject({ actionId: "action-follow-up", status: "executed" });
    expect(completed.entities.taskId).toBe("verified-task-follow-up");
  });

  it("retains a structured ML/DL learning goal across five turns, including capacity and ambiguous execution references", () => {
    const turns = [
      "I want to learn the fundamentals of Machine Learning and Deep Learning over the next two months. Tell me what to do and how to organize my learning.",
      "Let's make a plan for me.",
      "I have two hours available every day.",
      "Now create tasks for me and put them into my schedule.",
      "The same thing I mentioned earlier, Deep Learning.",
    ];
    const assistants = ["I can prepare a draft.", "Here is the roadmap.", "I will plan within your daily capacity.", "The schedule needs review."];
    let state: DialogueState | null = null;
    const messages: Array<{ role: "user" | "assistant"; content: string }> = [];
    const snapshots: DialogueState[] = [];
    for (let index = 0; index < turns.length; index += 1) {
      if (index > 0) messages.push({ role: "assistant", content: assistants[index - 1]! });
      messages.push({ role: "user", content: turns[index]! });
      state = deriveDialogueState({ ...baseInput, previous: state, messages, conversationId: "goal-flow", phase: "final" });
      snapshots.push(state);
    }
    const goal = snapshots[0]!.activeGoals?.[0];
    expect(goal).toMatchObject({ planWeeks: 8, targetDurationDays: 60, currentSkillLevel: null });
    expect(snapshots[1]!.activeGoals?.[0]?.id).toBe(goal?.id);
    expect(snapshots[2]!.activeGoals?.[0]).toMatchObject({ id: goal?.id, availableDailyMinutes: 120 });
    expect(snapshots[4]!.activeGoals?.[0]?.id).toBe(goal?.id);
    expect(snapshots[4]!.activeGoals?.[0]?.provenance.availableDailyMinutes?.source).toBe("user");
    expect(parseDialogueState(snapshots[4]!, now)?.activeGoals?.[0]?.id).toBe(goal?.id);
    expect(dialogueStatePromptContext(snapshots[4]!, now)?.activeGoals).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: goal?.id, availableDailyMinutes: 120 }),
    ]));
    const otherWorkspace = deriveDialogueState({
      ...baseInput,
      workspaceId: "workspace-2",
      previous: snapshots[4]!,
      messages: [...messages, { role: "assistant", content: "Okay." }, { role: "user", content: "Let's make a plan for me." }],
      phase: "final",
    });
    expect(otherWorkspace.activeGoals).toEqual([]);
  });

  it("persists applied-goal task ids and schedule-review state", () => {
    const goalState = deriveDialogueState({
      ...baseInput,
      previous: null,
      messages: [{ role: "user", content: "I want to learn Deep Learning over the next eight weeks." }],
      phase: "final",
    });
    const goalId = goalState.activeGoals?.[0]?.id;
    const applied = deriveDialogueState({
      ...baseInput,
      previous: goalState,
      messages: [
        { role: "user", content: "I want to learn Deep Learning over the next eight weeks." },
        { role: "assistant", content: "The plan draft is ready." },
        { role: "user", content: "Now schedule those tasks." },
      ],
      activeGoalExecution: { goalContextId: goalId!, goalId: "db-goal-a", taskIds: ["task-a", "task-b"], scheduleProposalId: "proposal-a" },
      phase: "final",
    });
    expect(applied.activeGoals?.[0]).toMatchObject({
      planStatus: "applied",
      associatedTasks: ["task-a", "task-b"],
      schedulingStatus: "proposal_ready",
      userApprovalStatus: "calendar_review",
    });
  });

  it("tracks schedule proposal approval, execution, partial completion, and rejection", () => {
    const goalState = deriveDialogueState({
      ...baseInput,
      previous: null,
      messages: [{ role: "user", content: "I want to learn Deep Learning over the next eight weeks." }],
      phase: "final",
    });
    const goalContextId = goalState.activeGoals?.[0]?.id;
    const applied = deriveDialogueState({
      ...baseInput,
      previous: goalState,
      messages: [
        { role: "user", content: "I want to learn Deep Learning over the next eight weeks." },
        { role: "assistant", content: "The plan draft is ready." },
        { role: "user", content: "Now schedule those tasks." },
      ],
      activeGoalExecution: { goalContextId: goalContextId!, goalId: "db-goal-a", taskIds: ["task-a", "task-b"], scheduleProposalId: "proposal-a" },
      phase: "final",
    });
    const messages = [
      { role: "user" as const, content: "Now schedule those tasks." },
      { role: "assistant" as const, content: "The schedule is awaiting approval." },
    ];
    const action = {
      id: "schedule-action",
      tool: "commit_schedule",
      expiresAt: new Date(now.getTime() + 60 * 60_000),
      args: { proposalId: "proposal-a" },
    };
    const awaiting = deriveDialogueState({
      ...baseInput,
      previous: applied,
      messages,
      pendingActions: [{ ...action, status: "pending" }],
      phase: "final",
    });
    expect(awaiting.activeGoals?.[0]).toMatchObject({ schedulingStatus: "awaiting_confirmation", userApprovalStatus: "calendar_review" });

    const scheduled = deriveDialogueState({
      ...baseInput,
      previous: awaiting,
      messages: [...messages, { role: "user", content: "I approved it." }],
      pendingActions: [{ ...action, status: "executed", result: { blocks: [
        { id: "event-a", taskId: "task-a" }, { id: "event-b", taskId: "task-b" },
      ] } }],
      phase: "final",
    });
    expect(scheduled.activeGoals?.[0]).toMatchObject({
      associatedCalendarEvents: ["event-a", "event-b"],
      schedulingStatus: "scheduled",
      userApprovalStatus: "approved",
      stage: "execution",
    });

    const partial = deriveDialogueState({
      ...baseInput,
      previous: awaiting,
      messages: [...messages, { role: "user", content: "I approved it." }],
      pendingActions: [{ ...action, status: "executed", result: { blocks: [{ id: "event-a", taskId: "task-a" }] } }],
      phase: "final",
    });
    expect(partial.activeGoals?.[0]).toMatchObject({ associatedCalendarEvents: ["event-a"], schedulingStatus: "partially_scheduled" });

    const rejected = deriveDialogueState({
      ...baseInput,
      previous: awaiting,
      messages: [...messages, { role: "user", content: "I rejected it." }],
      pendingActions: [{ ...action, status: "rejected" }],
      phase: "final",
    });
    expect(rejected.activeGoals?.[0]).toMatchObject({ schedulingStatus: "proposal_ready", userApprovalStatus: "rejected", stage: "scheduling" });
  });

  it("ignores expired and unknown-version state payloads", () => {
    const state = firstTaskState();
    expect(parseDialogueState({ ...state, expiresAt: new Date(now.getTime() - 1).toISOString() }, now)).toBeNull();
    expect(parseDialogueState({ ...state, schemaVersion: 999 }, now)).toBeNull();
  });
});
