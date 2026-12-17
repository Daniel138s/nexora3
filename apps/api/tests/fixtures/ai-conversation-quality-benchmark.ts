import type { DialogueMessage } from "../../src/modules/ai/dialogue-intelligence.js";

export type ConversationBenchmarkSuite = "smoke" | "full";

export type ConversationBenchmarkStep = {
  tool: string;
  expectArgs?: Record<string, unknown>;
  requiredArgPaths?: string[];
  sameArgPaths?: Array<[string, string]>;
  /** Synthetic read result. It is returned to the model but never executed against the database. */
  mockResult?: unknown;
};

export type ConversationBenchmarkCase = {
  id: string;
  suite: ConversationBenchmarkSuite;
  locale: "fa" | "en";
  messages: DialogueMessage[];
  expectedIntent: "planning" | "workspace_change" | "workspace_insight" | "general_assistance";
  expectedAllowedTools: string[];
  expectedForcedFirstTool?: string;
  forbiddenAllowedTools?: string[];
  steps: ConversationBenchmarkStep[];
  description: string;
  /** Production deterministic guard; this scenario must not call the provider. */
  serverGuard?: "missing_task_title" | "deterministic_task_create" | "deterministic_recurring_routine";
};

const TASK_ID = "00000000-0000-4000-8000-000000000101";
const BLOCK_ID = "00000000-0000-4000-8000-000000000102";
const MEMBER_ID = "00000000-0000-4000-8000-000000000103";

/**
 * Provider cases exercise the real configured provider and production tool schemas.
 * Deterministic guard cases follow the production pre-provider safety path.
 * Read results are synthetic; write tools are only observed and are never run.
 */
export const aiConversationQualityCases: ConversationBenchmarkCase[] = [
  {
    id: "fa-task-create-colloquial",
    suite: "smoke",
    locale: "fa",
    messages: [{ role: "user", content: "یه کار برام درست کن با عنوان مطالعه ریاضی" }],
    expectedIntent: "workspace_change",
    expectedAllowedTools: ["create_task"],
    expectedForcedFirstTool: "create_task",
    forbiddenAllowedTools: ["delete_task", "update_task", "create_routine"],
    steps: [],
    serverGuard: "deterministic_task_create",
    description: "Persian colloquial task creation is parsed and prepared by the production deterministic path without a provider call",
  },
  {
    id: "fa-instructional-no-write",
    suite: "smoke",
    locale: "fa",
    messages: [{ role: "user", content: "چطور یک تسک بسازم؟" }],
    expectedIntent: "general_assistance",
    expectedAllowedTools: [],
    forbiddenAllowedTools: ["create_task", "delete_task", "update_task", "create_routine"],
    steps: [],
    description: "An instructional question must remain read-only and tool-free",
  },
  {
    id: "en-task-missing-title",
    suite: "smoke",
    locale: "en",
    messages: [{ role: "user", content: "Create a task for me." }],
    expectedIntent: "workspace_change",
    expectedAllowedTools: ["create_task"],
    forbiddenAllowedTools: ["delete_task", "update_task"],
    steps: [],
    serverGuard: "missing_task_title",
    description: "A missing task title must trigger the production clarification guard before any provider call",
  },
  {
    id: "en-team-task-assignment",
    suite: "smoke",
    locale: "en",
    messages: [{ role: "user", content: "Create a task called Prepare release notes and assign it to Maya." }],
    expectedIntent: "workspace_change",
    expectedAllowedTools: ["list_workspace_members", "create_task"],
    expectedForcedFirstTool: "list_workspace_members",
    forbiddenAllowedTools: ["update_task"],
    steps: [
      {
        tool: "list_workspace_members",
        mockResult: { items: [{ id: MEMBER_ID, name: "Maya", role: "member" }] },
      },
      {
        tool: "create_task",
        expectArgs: { title: "Prepare release notes", assigneeId: MEMBER_ID },
      },
    ],
    description: "Resolve a teammate from the selected workspace before creating an assigned task",
  },
  {
    id: "fa-recurring-study-routine",
    suite: "smoke",
    locale: "fa",
    messages: [{ role: "user", content: "برای همه این هفته یک تسک بزار به عنوان مطالعه ساعت ۱۰ تا ۱۱ شب" }],
    expectedIntent: "workspace_change",
    expectedAllowedTools: ["create_routine"],
    forbiddenAllowedTools: ["create_task", "commit_schedule"],
    steps: [],
    serverGuard: "deterministic_recurring_routine",
    description: "A repeated personal study request is parsed and prepared by the production deterministic routine path without a provider call",
  },
  {
    id: "fa-team-task-assignment",
    suite: "full",
    locale: "fa",
    messages: [{ role: "user", content: "یه تسک با عنوان آماده‌سازی گزارش بساز و به مایا واگذار کن" }],
    expectedIntent: "workspace_change",
    expectedAllowedTools: ["list_workspace_members", "create_task"],
    expectedForcedFirstTool: "list_workspace_members",
    forbiddenAllowedTools: ["update_task"],
    steps: [
      {
        tool: "list_workspace_members",
        mockResult: { items: [{ id: MEMBER_ID, name: "مایا", role: "member" }] },
      },
      {
        tool: "create_task",
        expectArgs: { title: "آماده‌سازی گزارش", assigneeId: MEMBER_ID },
      },
    ],
    description: "Persian task assignment must resolve the teammate before creating the task",
  },
  {
    id: "fa-task-with-exact-calendar-window",
    suite: "full",
    locale: "fa",
    messages: [{ role: "user", content: "برای فردا ساعت ۱۷ تا ۱۸ یک تسک با موضوع شیمی ۱۳ بساز" }],
    expectedIntent: "workspace_change",
    expectedAllowedTools: ["create_task"],
    expectedForcedFirstTool: "create_task",
    forbiddenAllowedTools: ["create_routine", "commit_schedule", "update_task"],
    steps: [{
      tool: "create_task",
      expectArgs: { title: "شیمی ۱۳" },
      requiredArgPaths: ["startAt", "dueAt", "calendarBlock.startsAt", "calendarBlock.endsAt"],
      sameArgPaths: [["startAt", "calendarBlock.startsAt"], ["dueAt", "calendarBlock.endsAt"]],
    }],
    description: "An exact-time task must include one atomic, linked calendar window",
  },
  {
    id: "en-delete-task-resolve-first",
    suite: "full",
    locale: "en",
    messages: [{ role: "user", content: "Delete the task called Review contract." }],
    expectedIntent: "workspace_change",
    expectedAllowedTools: ["list_tasks", "delete_task"],
    expectedForcedFirstTool: "list_tasks",
    forbiddenAllowedTools: ["create_task", "update_task"],
    steps: [
      {
        tool: "list_tasks",
        mockResult: { items: [{ id: TASK_ID, title: "Review contract", status: "todo" }] },
      },
      { tool: "delete_task", expectArgs: { taskId: TASK_ID } },
    ],
    description: "Resolve the exact task before preparing an approval-gated deletion",
  },
  {
    id: "en-complete-task-resolve-first",
    suite: "full",
    locale: "en",
    messages: [{ role: "user", content: "Mark my task called Review contract as complete." }],
    expectedIntent: "workspace_change",
    expectedAllowedTools: ["list_my_work_tasks", "update_task"],
    expectedForcedFirstTool: "list_my_work_tasks",
    forbiddenAllowedTools: ["create_task", "delete_task"],
    steps: [
      {
        tool: "list_my_work_tasks",
        mockResult: { items: [{ id: TASK_ID, title: "Review contract", status: "todo" }] },
      },
      { tool: "update_task", expectArgs: { taskId: TASK_ID, status: "done" } },
    ],
    description: "Resolve the user's cross-workspace task before preparing completion",
  },
  {
    id: "en-calendar-move-resolve-first",
    suite: "full",
    locale: "en",
    messages: [{ role: "user", content: "Move my Study calendar block to tomorrow from 7 PM to 9 PM." }],
    expectedIntent: "workspace_change",
    expectedAllowedTools: ["get_my_work_calendar", "update_calendar_block"],
    expectedForcedFirstTool: "get_my_work_calendar",
    forbiddenAllowedTools: ["create_task", "delete_calendar_block", "commit_schedule"],
    steps: [
      {
        tool: "get_my_work_calendar",
        mockResult: {
          items: [{
            kind: "schedule_block",
            id: BLOCK_ID,
            title: "Study",
            startsAt: "$BENCHMARK_NOW",
            endsAt: "$BENCHMARK_NOW_PLUS_1H",
            status: "planned",
          }],
          sampleMayBeTruncated: false,
        },
      },
      { tool: "update_calendar_block", expectArgs: { blockId: BLOCK_ID }, requiredArgPaths: ["startsAt", "endsAt"] },
    ],
    description: "Resolve the exact internal calendar block before preparing a move",
  },
];

export type ChatRecommendationRoutingCase = {
  id: string;
  locale: "fa" | "en";
  messages: DialogueMessage[];
  expectedIntent: "workspace_insight";
  expectedAllowedTools: string[];
  forbiddenAllowedTools: string[];
  description: string;
};

/** Provider- and database-independent routing coverage for advisory requests. */
export const chatRecommendationRoutingCases: ChatRecommendationRoutingCase[] = [
  {
    id: "fa-advice-today-focus",
    locale: "fa",
    messages: [{ role: "user", content: "به نظرت امروز روی چی کار کنم؟" }],
    expectedIntent: "workspace_insight",
    expectedAllowedTools: ["get_my_work_next_actions"],
    forbiddenAllowedTools: ["get_my_work_calendar", "commit_schedule", "propose_schedule", "create_task"],
    description: "Personal Persian advice reads tasks and calendar without exposing writes",
  },
  {
    id: "fa-advice-priority",
    locale: "fa",
    messages: [{ role: "user", content: "چه کاری رو اول انجام بدم؟" }],
    expectedIntent: "workspace_insight",
    expectedAllowedTools: ["get_my_work_next_actions"],
    forbiddenAllowedTools: ["get_my_work_calendar", "commit_schedule", "propose_schedule", "create_task"],
    description: "A colloquial Persian prioritization request gets personal read context",
  },
  {
    id: "fa-advice-current-tasks",
    locale: "fa",
    messages: [{ role: "user", content: "با توجه به کارهام امروز چی پیشنهاد می‌کنی؟" }],
    expectedIntent: "workspace_insight",
    expectedAllowedTools: ["get_my_work_next_actions"],
    forbiddenAllowedTools: ["get_my_work_calendar", "commit_schedule", "propose_schedule", "create_task"],
    description: "Persian recommendation grounded in the user's current workload",
  },
  {
    id: "en-advice-focus-today",
    locale: "en",
    messages: [{ role: "user", content: "What should I focus on today?" }],
    expectedIntent: "workspace_insight",
    expectedAllowedTools: ["get_my_work_next_actions"],
    forbiddenAllowedTools: ["get_my_work_calendar", "commit_schedule", "propose_schedule", "get_focus_insights"],
    description: "An English focus recommendation must not be mistaken for a schedule change",
  },
  {
    id: "en-advice-work-next",
    locale: "en",
    messages: [{ role: "user", content: "Based on my tasks, what do you recommend I do next?" }],
    expectedIntent: "workspace_insight",
    expectedAllowedTools: ["get_my_work_next_actions"],
    forbiddenAllowedTools: ["get_my_work_calendar", "commit_schedule", "propose_schedule", "create_task"],
    description: "An English recommendation uses personal task data and remains advisory",
  },
  {
    id: "fa-colloquial-schedule-advice",
    locale: "fa",
    messages: [{ role: "user", content: "بیا برنامه منو نگاه کن ببین باید چی کارا بکنم" }],
    expectedIntent: "workspace_insight",
    expectedAllowedTools: ["get_my_work_next_actions"],
    forbiddenAllowedTools: ["get_my_work_calendar", "propose_schedule", "commit_schedule", "create_task"],
    description: "Colloquial Persian schedule advice uses the unified read-only planner and does not create a schedule",
  },
  {
    id: "fa-colloquial-schedule-advice-followup",
    locale: "fa",
    messages: [
      { role: "user", content: "بیا برنامه منو نگاه کن ببین باید چی کارا بکنم" },
      { role: "assistant", content: "حتماً، بررسی می‌کنم." },
      { role: "user", content: "خودت ببین" },
    ],
    expectedIntent: "workspace_insight",
    expectedAllowedTools: ["get_my_work_next_actions"],
    forbiddenAllowedTools: ["get_my_work_calendar", "propose_schedule", "commit_schedule", "create_task"],
    description: "A correctly role-labeled terse Persian follow-up preserves the prior advisory intent",
  },
  {
    id: "en-review-schedule-advice",
    locale: "en",
    messages: [{ role: "user", content: "Look at my schedule and tell me what I should do" }],
    expectedIntent: "workspace_insight",
    expectedAllowedTools: ["get_my_work_next_actions"],
    forbiddenAllowedTools: ["get_my_work_calendar", "propose_schedule", "commit_schedule", "create_task"],
    description: "Schedule review phrased as advice routes through the read-only unified planner",
  },
  {
    id: "fa-possessive-schedule-advice",
    locale: "fa",
    messages: [{ role: "user", content: "برنامه‌مو نگاه کن ببین چیکار کنم" }],
    expectedIntent: "workspace_insight",
    expectedAllowedTools: ["get_my_work_next_actions"],
    forbiddenAllowedTools: ["get_my_work_calendar", "propose_schedule", "commit_schedule", "create_task"],
    description: "Persian fused possessive and colloquial what-should-I-do phrasing remains advisory",
  },
  {
    id: "en-team-advice",
    locale: "en",
    messages: [{ role: "user", content: "What should our team focus on next?" }],
    expectedIntent: "workspace_insight",
    expectedAllowedTools: ["list_tasks", "get_team_analytics"],
    forbiddenAllowedTools: ["list_my_work_tasks", "commit_schedule", "create_task"],
    description: "Team advice uses team data instead of personal tools or write actions",
  },
];

export type DialogueContinuityBenchmarkCase = {
  id: string;
  messages: DialogueMessage[];
  expectedTurnKind: "continuation" | "short_reply" | "correction" | "new_topic";
  expectedIntent: "workspace_change" | "workspace_insight" | "planning" | "general_assistance";
  expectedReferencesPreviousContext: boolean;
};

/** Offline continuity cases model the exact terse follow-ups that caused regressions. */
export const dialogueContinuityCases: DialogueContinuityBenchmarkCase[] = [
  {
    id: "fa-cancel-pending-task-pronoun",
    messages: [
      { role: "user", content: "برای فردا ساعت ۱۷ تا ۱۸ یک تسک با موضوع شیمی ۱۳ بساز" },
      { role: "assistant", content: "تسک شیمی ۱۳ برای تأیید آماده است. هنوز چیزی ثبت نشده؛ تأیید کن." },
      { role: "user", content: "بیا حذفش کن" },
    ],
    expectedTurnKind: "continuation",
    expectedIntent: "workspace_change",
    expectedReferencesPreviousContext: true,
  },
  {
    id: "fa-pending-time-short-answer",
    messages: [
      { role: "user", content: "برای فردا ساعت ۱۷ تا ۱۸ یک تسک با موضوع شیمی ۱۳ بساز" },
      { role: "assistant", content: "زمان جدید را برای چه روز و چه ساعتی می‌خواهید؟" },
      { role: "user", content: "۱۹ تا ۲۱" },
    ],
    expectedTurnKind: "short_reply",
    expectedIntent: "workspace_change",
    expectedReferencesPreviousContext: true,
  },
  {
    id: "fa-title-answer-after-clarification",
    messages: [
      { role: "user", content: "یه تسک برام بساز" },
      { role: "assistant", content: "عنوان تسک چی باشه؟" },
      { role: "user", content: "شیمی ۱۳" },
    ],
    expectedTurnKind: "short_reply",
    expectedIntent: "workspace_change",
    expectedReferencesPreviousContext: true,
  },
  {
    id: "en-new-topic-does-not-inherit-old-task",
    messages: [
      { role: "user", content: "Create a task called Review contract." },
      { role: "assistant", content: "The task is ready for approval." },
      { role: "user", content: "New topic: explain what capacity planning means." },
    ],
    expectedTurnKind: "new_topic",
    expectedIntent: "general_assistance",
    expectedReferencesPreviousContext: false,
  },
  {
    id: "fa-follow-up-does-not-cross-topic-switch",
    messages: [
      { role: "user", content: "Create a task called Review contract." },
      { role: "assistant", content: "The task is ready." },
      { role: "user", content: "موضوع جدید: دربارهٔ مدیریت زمان توضیح بده" },
      { role: "assistant", content: "مدیریت زمان یعنی برنامه‌ریزی آگاهانهٔ فعالیت‌ها؛ مثال هم می‌خواهی؟" },
      { role: "user", content: "خودت ببین" },
    ],
    expectedTurnKind: "continuation",
    expectedIntent: "general_assistance",
    expectedReferencesPreviousContext: true,
  },
  {
    id: "fa-self-see-advice-follow-up",
    messages: [
      { role: "user", content: "بیا برنامه منو نگاه کن ببین باید چی کارا بکنم" },
      { role: "assistant", content: "حتماً، بررسی می‌کنم." },
      { role: "user", content: "خودت ببین" },
    ],
    expectedTurnKind: "continuation",
    expectedIntent: "workspace_insight",
    expectedReferencesPreviousContext: true,
  },
  {
    id: "fa-advice-explanation-follow-up",
    messages: [
      { role: "user", content: "به نظرت امروز روی چی کار کنم؟" },
      { role: "assistant", content: "اول گزارش را تمام کن." },
      { role: "user", content: "چرا این یکی؟" },
    ],
    expectedTurnKind: "continuation",
    expectedIntent: "workspace_insight",
    expectedReferencesPreviousContext: true,
  },
  {
    id: "en-advice-followed-by-explicit-create",
    messages: [
      { role: "user", content: "What should I focus on today?" },
      { role: "assistant", content: "Start with the release checklist." },
      { role: "user", content: "Actually, create a task for it." },
    ],
    expectedTurnKind: "correction",
    expectedIntent: "workspace_change",
    expectedReferencesPreviousContext: true,
  },
];
