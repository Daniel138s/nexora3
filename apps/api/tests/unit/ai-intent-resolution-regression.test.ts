import { describe, expect, it } from "vitest";
import { buildDialogueFrame } from "../../src/modules/ai/dialogue-intelligence.js";
import { resolveChatContextIntent, selectChatToolNames } from "../../src/modules/ai/chat-context-router.js";

const mutationTools = new Set([
  "create_task", "update_task", "delete_task", "create_project", "update_project",
  "create_document", "update_document", "create_routine", "update_routine", "delete_routine",
  "commit_schedule", "propose_schedule", "propose_reschedule", "propose_goal_plan",
]);

type RouteCase = {
  text: string;
  intent: "general_assistance" | "workspace_insight" | "planning" | "workspace_change";
  includes?: string[];
  excludes?: string[];
};

const persianCases: RouteCase[] = [
  { text: "سلام خوبی؟", intent: "general_assistance" },
  { text: "روش ایجاد کار توی برنامه چیه؟", intent: "general_assistance" },
  { text: "چطوری تسک بسازم؟", intent: "general_assistance" },
  { text: "ساخت پروژه در نکزورا چطور انجام می‌شود؟", intent: "general_assistance" },
  { text: "چطور میشه برنامه رو تغییر داد؟", intent: "general_assistance" },
  { text: "امروز چه کارهایی دارم؟", intent: "workspace_insight", includes: ["list_my_work_tasks"] },
  { text: "تسک‌های عقب‌افتاده‌ام رو نشون بده.", intent: "workspace_insight", includes: ["list_my_work_tasks"] },
  { text: "برای فردا چه جلسه‌هایی دارم؟", intent: "workspace_insight", includes: ["get_my_work_calendar"] },
  { text: "یه تسک جدید بساز.", intent: "workspace_change", includes: ["create_task"] },
  { text: "برای فردا یه کار به نام تمرین زبان ایجاد کن.", intent: "workspace_change", includes: ["create_task"] },
  { text: "این تسک رو کامل کن.", intent: "workspace_change", includes: ["update_task"] },
  { text: "برای امروز یه برنامه پیشنهاد بده.", intent: "planning", includes: ["propose_schedule"] },
  { text: "برنامه فردا رو برام بچین.", intent: "planning", includes: ["propose_schedule"] },
  { text: "برنامه‌ام رو بعد از کارهای عقب‌افتاده دوباره بچین.", intent: "workspace_change", includes: ["propose_reschedule"] },
  { text: "برنامه‌ام را با کارهای عقب‌افتاده تنظیم کن.", intent: "workspace_change", includes: ["propose_reschedule"] },
];

const englishCases: RouteCase[] = [
  { text: "Hello, how are you?", intent: "general_assistance" },
  { text: "How do I create a task?", intent: "general_assistance" },
  { text: "Explain how to create a project.", intent: "general_assistance" },
  { text: "How can I reschedule my work?", intent: "general_assistance" },
  { text: "What is on my schedule today?", intent: "workspace_insight", includes: ["get_my_work_calendar"] },
  { text: "Show me my overdue tasks.", intent: "workspace_insight", includes: ["list_my_work_tasks"] },
  { text: "What meetings do I have tomorrow?", intent: "workspace_insight", includes: ["get_my_work_calendar"] },
  { text: "Create a new task.", intent: "workspace_change", includes: ["create_task"] },
  { text: "Create a task called Practice English for tomorrow.", intent: "workspace_change", includes: ["create_task"] },
  { text: "Complete this task.", intent: "workspace_change", includes: ["update_task"] },
  { text: "Suggest a plan for tomorrow.", intent: "planning", includes: ["propose_schedule"] },
  { text: "Help me plan my day.", intent: "planning", includes: ["propose_schedule"] },
  { text: "Please replan my schedule after missed tasks.", intent: "workspace_change", includes: ["propose_reschedule"] },
  { text: "Reschedule my unfinished work.", intent: "workspace_change", includes: ["propose_reschedule"] },
  { text: "Reorganize my schedule around overdue tasks.", intent: "workspace_change", includes: ["propose_reschedule"] },
];

const contrastivePairs: Array<{ label: string; first: RouteCase; second: RouteCase }> = [
  {
    label: "instruction versus creation",
    first: { text: "چطوری تسک بسازم؟", intent: "general_assistance" },
    second: { text: "یه تسک بساز.", intent: "workspace_change", includes: ["create_task"] },
  },
  {
    label: "inspection versus replan",
    first: { text: "برنامه‌ام رو بررسی کن.", intent: "workspace_insight", includes: ["get_my_work_calendar"] },
    second: { text: "برنامه‌ام رو دوباره بچین.", intent: "workspace_change", includes: ["propose_reschedule"] },
  },
  {
    label: "hypothetical delete versus delete command",
    first: { text: "اگه این تسک رو حذف کنم چی میشه؟", intent: "general_assistance" },
    second: { text: "این تسک رو حذف کن.", intent: "workspace_change", includes: ["delete_task"] },
  },
  {
    label: "instruction versus reschedule command",
    first: { text: "How can I reschedule my work?", intent: "general_assistance" },
    second: { text: "Reschedule my work.", intent: "workspace_change", includes: ["propose_reschedule"] },
  },
  {
    label: "proposal versus apply",
    first: { text: "Show me a proposed plan.", intent: "planning", excludes: ["commit_schedule"] },
    second: { text: "Apply the proposed plan.", intent: "workspace_change", includes: ["commit_schedule"] },
  },
  {
    label: "Persian proposal versus apply",
    first: { text: "برنامه پیشنهاد بده.", intent: "planning", excludes: ["commit_schedule"] },
    second: { text: "برنامه پیشنهادی رو ثبت کن.", intent: "workspace_change", includes: ["commit_schedule"] },
  },
  {
    label: "advisory reschedule question versus command",
    first: { text: "Should I reschedule my meetings?", intent: "workspace_insight", excludes: ["propose_reschedule", "commit_schedule"] },
    second: { text: "Reschedule my meetings.", intent: "workspace_change", includes: ["propose_reschedule"] },
  },
  {
    label: "non-persistent proposal constraint",
    first: { text: "Show me a plan, but do not apply or save it.", intent: "planning", excludes: ["propose_schedule", "commit_schedule"] },
    second: { text: "Create and save a schedule proposal for tomorrow.", intent: "planning", includes: ["propose_schedule"] },
  },
];

function resolve(text: string) {
  const messages = [{ role: "user" as const, content: text }];
  const frame = buildDialogueFrame(messages);
  const intent = resolveChatContextIntent(messages, frame);
  return { intent, tools: selectChatToolNames(intent, text) };
}

function assertRoute(scenario: RouteCase) {
  const result = resolve(scenario.text);
  expect(result.intent, scenario.text).toBe(scenario.intent);
  for (const name of scenario.includes ?? []) expect(result.tools, scenario.text).toContain(name);
  for (const name of scenario.excludes ?? []) expect(result.tools, scenario.text).not.toContain(name);
  if (scenario.intent === "general_assistance") expect(result.tools, scenario.text).toEqual([]);
}

describe("bilingual production-path intent regression coverage", () => {
  it.each(persianCases)("Persian: $text", (scenario) => assertRoute(scenario));
  it.each(englishCases)("English: $text", (scenario) => assertRoute(scenario));

  it.each(contrastivePairs)("keeps contrastive meanings separate: $label", ({ first, second }) => {
    assertRoute(first);
    assertRoute(second);
  });

  it.each([
    "Show my schedule but do not apply any changes.",
    "تسک نساز، فقط توضیح بده.",
    "فقط پیشنهاد بده، چیزی ثبت نکن.",
  ])("never exposes a persisted draft or mutation after an explicit no-write constraint: %s", (text) => {
    const result = resolve(text);
    expect([...result.tools].filter((name) => mutationTools.has(name))).toEqual([]);
  });
});
