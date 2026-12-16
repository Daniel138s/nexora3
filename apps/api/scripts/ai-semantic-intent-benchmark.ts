import { classifySemanticIntent } from "../src/modules/ai/semantic-intent.js";

type SemanticBenchmarkCase = {
  id: string;
  text: string;
  route: string;
  domain: string;
  action: string;
  operation: string;
  requiresClarification?: boolean;
};

const cases: SemanticBenchmarkCase[] = [
  { id: "fa-task-create", text: "یه تسک برای نوشتن گزارش فروش بساز", route: "workspace_change", domain: "task", action: "create", operation: "write" },
  { id: "fa-task-clarify", text: "یک تسک برام درست کن", route: "workspace_change", domain: "task", action: "create", operation: "write", requiresClarification: true },
  { id: "en-task-create", text: "Create a task called Prepare launch brief", route: "workspace_change", domain: "task", action: "create", operation: "write" },
  { id: "fa-calendar-write", text: "برای فردا از ساعت ۱۵ تا ۱۶ زمان مطالعه بگذارید", route: "workspace_change", domain: "calendar", action: "schedule", operation: "write" },
  { id: "en-calendar-write", text: "Schedule study tomorrow from 3 PM to 4 PM", route: "workspace_change", domain: "calendar", action: "schedule", operation: "write" },
  { id: "en-meeting-write", text: "Create a team meeting tomorrow from 3 PM to 4 PM", route: "workspace_change", domain: "calendar", action: "create", operation: "write" },
  { id: "fa-overdue-read", text: "کارهای عقب افتاده من رو نشون بده", route: "workspace_insight", domain: "task", action: "inspect", operation: "read" },
  { id: "en-overdue-read", text: "Show my overdue tasks", route: "workspace_insight", domain: "task", action: "inspect", operation: "read" },
  { id: "fa-reschedule", text: "کارهای انجام نشده رو دوباره برنامه ریزی کن", route: "workspace_change", domain: "task", action: "reschedule", operation: "write" },
  { id: "en-reschedule", text: "Help me catch up on overdue tasks", route: "workspace_change", domain: "task", action: "reschedule", operation: "write" },
  { id: "fa-goal-plan", text: "برای هدف سه ماهه‌ام برنامه اجرایی بساز", route: "planning", domain: "goal", action: "plan", operation: "planning" },
  { id: "en-goal-plan", text: "Build an OKR plan for the next quarter", route: "planning", domain: "goal", action: "plan", operation: "planning" },
  { id: "fa-team-analysis", text: "ظرفیت اعضای تیم رو تحلیل کن", route: "workspace_insight", domain: "team", action: "analyze", operation: "read" },
  { id: "en-team-analysis", text: "Analyze team capacity for next week", route: "workspace_insight", domain: "team", action: "analyze", operation: "read" },
  { id: "fa-project-date", text: "پروژه من کی تموم میشه؟", route: "workspace_insight", domain: "project", action: "inspect", operation: "read" },
  { id: "en-project-date", text: "When will my project finish?", route: "workspace_insight", domain: "project", action: "inspect", operation: "read" },
  { id: "fa-how-to", text: "چطور توی تقویم زمان مطالعه ثبت کنم؟", route: "general_assistance", domain: "calendar", action: "explain", operation: "read" },
  { id: "en-how-to", text: "How can I add a meeting to the calendar?", route: "general_assistance", domain: "calendar", action: "explain", operation: "read" },
  { id: "mixed-task-calendar", text: "Create a task to study English and schedule it tomorrow from 3 to 4", route: "workspace_change", domain: "mixed", action: "create", operation: "mixed" },
  { id: "mixed-task-needs-title", text: "Create a task and schedule it tomorrow", route: "workspace_change", domain: "mixed", action: "create", operation: "mixed", requiresClarification: true },
  { id: "fa-goal-feasibility", text: "آیا هدفم واقع بینانه است؟", route: "workspace_insight", domain: "goal", action: "analyze", operation: "read" },
  { id: "en-goal-feasibility", text: "Is my goal realistic and on track?", route: "workspace_insight", domain: "goal", action: "analyze", operation: "read" },
  { id: "fa-project-risk", text: "ریسک تأخیر پروژه را تحلیل کن", route: "workspace_insight", domain: "project", action: "analyze", operation: "read" },
  { id: "en-project-risk", text: "Analyze project delivery risk", route: "workspace_insight", domain: "project", action: "analyze", operation: "read" },
  { id: "fa-task-complete", text: "تسک گزارش فروش رو تکمیل کن", route: "workspace_change", domain: "task", action: "complete", operation: "write" },
  { id: "en-task-delete", text: "Delete the task called Review contract", route: "workspace_change", domain: "task", action: "delete", operation: "write" },
  { id: "show-my-goal-plan", text: "Show my goal plan", route: "workspace_insight", domain: "goal", action: "inspect", operation: "read" },
  { id: "show-weekly-schedule", text: "Show my weekly schedule", route: "workspace_insight", domain: "calendar", action: "inspect", operation: "read" },
  { id: "goal-behind-schedule", text: "Why is my goal behind schedule?", route: "workspace_insight", domain: "goal", action: "analyze", operation: "read" },
  { id: "what-are-my-tasks", text: "What are my tasks?", route: "workspace_insight", domain: "task", action: "inspect", operation: "read" },
];

const failures = cases.flatMap((scenario) => {
  const actual = classifySemanticIntent(scenario.text);
  const mismatches = (["route", "domain", "action", "operation", "requiresClarification"] as const)
    .filter((key) => scenario[key] !== undefined && actual[key] !== scenario[key])
    .map((key) => ({ field: key, expected: scenario[key], actual: actual[key] }));
  return mismatches.length ? [{ id: scenario.id, text: scenario.text, mismatches }] : [];
});
const total = cases.length;
const passed = total - failures.length;
const report = {
  benchmark: "semantic-intent-v1",
  total,
  passed,
  failed: failures.length,
  accuracy: Number((passed / total * 100).toFixed(1)),
  failures,
};
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
if (failures.length > 0) process.exitCode = 1;
