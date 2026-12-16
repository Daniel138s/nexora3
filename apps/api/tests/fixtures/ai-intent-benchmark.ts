import type { ChatContextIntent } from "../../src/modules/ai/chat-context-router.js";

export type AiIntentBenchmarkCase = {
  id: string;
  text: string;
  intent: ChatContextIntent;
  includes?: string[];
  excludes?: string[];
  titleRequired?: boolean;
  forcedTool?: string | null;
};

const groups: AiIntentBenchmarkCase[][] = [
  // 01 — General assistance: workspace entities mentioned in explanations must not authorize writes.
  [
    { id: "general-01", text: "What is the difference between task and project management?", intent: "general_assistance" },
    { id: "general-02", text: "What is a goal plan?", intent: "general_assistance" },
    { id: "general-03", text: "چطور زمانم را بهتر مدیریت کنم؟", intent: "general_assistance" },
    { id: "general-04", text: "What is deep work?", intent: "general_assistance" },
    { id: "general-05", text: "Explain the Eisenhower matrix.", intent: "general_assistance" },
    { id: "general-06", text: "How does dependency resolution work?", intent: "general_assistance" },
    { id: "general-07", text: "How do I create a task in NEXORA?", intent: "general_assistance" },
    { id: "general-08", text: "روش ساخت یک هدف هوشمند چیست؟", intent: "general_assistance" },
    { id: "general-09", text: "What does capacity planning mean?", intent: "general_assistance" },
    { id: "general-10", text: "فرق هدف و پروژه چیست؟", intent: "general_assistance" },
  ],
  // 02 — Complete task creation.
  [
    { id: "task-create-01", text: "Create a task called Prepare launch brief", intent: "workspace_change", includes: ["create_task"], titleRequired: true },
    { id: "task-create-02", text: "Create a task to prepare a goal roadmap", intent: "workspace_change", includes: ["create_task"], excludes: ["propose_goal_plan"], titleRequired: true },
    { id: "task-create-03", text: "Make a task for writing the sales report", intent: "workspace_change", includes: ["create_task"], titleRequired: true },
    { id: "task-create-04", text: "Add a new task: Review contract", intent: "workspace_change", includes: ["create_task"], titleRequired: true },
    { id: "task-create-05", text: "Please create a task for me to call the supplier", intent: "workspace_change", includes: ["create_task"], titleRequired: true },
    { id: "task-create-06", text: "یه تسک برای نوشتن گزارش فروش بساز", intent: "workspace_change", includes: ["create_task"], titleRequired: true },
    { id: "task-create-07", text: "یک وظیفه جدید برای تماس با مشتری ایجاد کن", intent: "workspace_change", includes: ["create_task"], titleRequired: true },
    { id: "task-create-08", text: "برام یک کار درست کن برای خرید مواد غذایی", intent: "workspace_change", includes: ["create_task"], titleRequired: true },
    { id: "task-create-09", text: "لطفاً تسک طراحی صفحه اصلی رو بساز", intent: "workspace_change", includes: ["create_task"], titleRequired: true },
    { id: "task-create-10", text: "برای من یک وظیفه با عنوان تست پرداخت ایجاد کن", intent: "workspace_change", includes: ["create_task"], titleRequired: true },
    { id: "task-create-11", text: "برای فردا یک تسک به اسم فیزیک 4 بساز", intent: "workspace_change", includes: ["create_task"], titleRequired: true },
  ],
  // 03 — Incomplete task creation must not force a write with an invented title.
  [
    { id: "task-clarify-01", text: "یک تسک برام درست کن", intent: "workspace_change", includes: ["create_task"], titleRequired: false },
    { id: "task-clarify-02", text: "Create a task for tomorrow", intent: "workspace_change", includes: ["create_task"], titleRequired: false },
    { id: "task-clarify-03", text: "Make me a task", intent: "workspace_change", includes: ["create_task"], titleRequired: false },
    { id: "task-clarify-04", text: "یه کار برای فردا برام بساز", intent: "workspace_change", includes: ["create_task"], titleRequired: false },
    { id: "task-clarify-05", text: "وظیفه جدید ایجاد کن", intent: "workspace_change", includes: ["create_task"], titleRequired: false },
  ],
  // 04 — Exact personal time blocks.
  [
    { id: "personal-calendar-01", text: "برای فردا از ساعت ۱۵ تا ۱۶ زمان مطالعه بگذارید", intent: "workspace_change", includes: ["get_my_work_calendar", "commit_schedule"], forcedTool: "get_my_work_calendar" },
    { id: "personal-calendar-02", text: "فردا ساعت ۹ تا ۱۰ وقت ورزش در تقویمم بگذار", intent: "workspace_change", includes: ["get_my_work_calendar", "commit_schedule"] },
    { id: "personal-calendar-03", text: "برای فردا از 14:00 تا 15:30 بازه تمرکز ثبت کن", intent: "workspace_change", includes: ["get_my_work_calendar", "commit_schedule"] },
    { id: "personal-calendar-04", text: "Schedule study tomorrow from 3 PM to 4 PM", intent: "workspace_change", includes: ["get_my_work_calendar", "commit_schedule"] },
    { id: "personal-calendar-05", text: "Schedule a focus block tomorrow from 9 to 10", intent: "workspace_change", includes: ["get_my_work_calendar", "commit_schedule"] },
    { id: "personal-calendar-06", text: "Put a study session on my calendar tomorrow from 3 PM to 4 PM", intent: "workspace_change", includes: ["get_my_work_calendar", "commit_schedule"] },
    { id: "personal-calendar-07", text: "برای فردا ساعت ۱۱ تا ۱۲ زمان کار عمیق قرار بده", intent: "workspace_change", includes: ["get_my_work_calendar", "commit_schedule"] },
    { id: "personal-calendar-08", text: "بازه استراحت امروز از 13 تا 13:30 ثبت کن", intent: "workspace_change", includes: ["get_my_work_calendar", "commit_schedule"] },
    { id: "personal-calendar-09", text: "فردا از 18 تا 19 وقت مطالعه توی برنامه بگذار", intent: "workspace_change", includes: ["get_my_work_calendar", "commit_schedule"] },
    { id: "personal-calendar-10", text: "Add a workout block to my calendar tomorrow from 7 to 8", intent: "workspace_change", includes: ["get_my_work_calendar", "commit_schedule"] },
  ],
  // 05 — Workspace meetings and events must use the selected workspace calendar.
  [
    { id: "workspace-calendar-01", text: "Create a meeting tomorrow from 3 PM to 4 PM", intent: "workspace_change", includes: ["get_calendar", "commit_schedule"], excludes: ["get_my_work_calendar"], forcedTool: "get_calendar" },
    { id: "workspace-calendar-02", text: "Create an event tomorrow from 10 AM to 11 AM", intent: "workspace_change", includes: ["get_calendar", "commit_schedule"], excludes: ["get_my_work_calendar"] },
    { id: "workspace-calendar-03", text: "Book a meeting tomorrow from 2 PM to 3 PM", intent: "workspace_change", includes: ["get_calendar", "commit_schedule"], excludes: ["get_my_work_calendar"] },
    { id: "workspace-calendar-04", text: "Add a team meeting to the calendar tomorrow from 9 to 10", intent: "workspace_change", includes: ["get_calendar", "commit_schedule"], excludes: ["get_my_work_calendar"] },
    { id: "workspace-calendar-05", text: "برای فردا از ساعت ۱۰ تا ۱۱ جلسه با تیم ثبت کن", intent: "workspace_change", includes: ["get_calendar", "commit_schedule"], excludes: ["get_my_work_calendar"] },
    { id: "workspace-calendar-06", text: "جلسه برنامه‌ریزی فردا از ساعت ۹ تا ۱۰ بساز", intent: "workspace_change", includes: ["get_calendar", "commit_schedule"], excludes: ["get_my_work_calendar"] },
    { id: "workspace-calendar-07", text: "یک رویداد برای فردا ساعت ۱۱ تا ۱۲ ایجاد کن", intent: "workspace_change", includes: ["get_calendar", "commit_schedule"], excludes: ["get_my_work_calendar"] },
    { id: "workspace-calendar-08", text: "Schedule a project meeting tomorrow from 1 PM to 2 PM", intent: "workspace_change", includes: ["get_calendar", "commit_schedule"], excludes: ["get_my_work_calendar"] },
    { id: "workspace-calendar-09", text: "Put the client meeting on my calendar tomorrow from 10 to 11", intent: "workspace_change", includes: ["get_calendar", "commit_schedule"], excludes: ["get_my_work_calendar"] },
    { id: "workspace-calendar-10", text: "Book an appointment tomorrow from 8 to 8:30", intent: "workspace_change", includes: ["get_calendar", "commit_schedule"], excludes: ["get_my_work_calendar"] },
  ],
  // 06 — Calendar reads are read-only and must not expose the calendar writer.
  [
    { id: "calendar-read-01", text: "Show my calendar tomorrow", intent: "workspace_insight", includes: ["get_my_work_calendar"], excludes: ["commit_schedule"] },
    { id: "calendar-read-02", text: "What's on my calendar today?", intent: "workspace_insight", includes: ["get_my_work_calendar"], excludes: ["commit_schedule"] },
    { id: "calendar-read-03", text: "List meetings for next week", intent: "workspace_insight", includes: ["get_calendar"], excludes: ["commit_schedule"] },
    { id: "calendar-read-04", text: "جلسات فردا را در تقویم نشان بده", intent: "workspace_insight", includes: ["get_calendar"], excludes: ["commit_schedule"] },
    { id: "calendar-read-05", text: "تقویم شخصی من را بررسی کن", intent: "workspace_insight", includes: ["get_my_work_calendar"], excludes: ["commit_schedule"] },
    { id: "calendar-read-06", text: "Show my meetings next week", intent: "workspace_insight", includes: ["get_my_work_calendar"], excludes: ["commit_schedule"] },
    { id: "calendar-read-07", text: "List the events in the selected workspace calendar", intent: "workspace_insight", includes: ["get_calendar"], excludes: ["commit_schedule"] },
    { id: "calendar-read-08", text: "برنامه امروز من رو نشون بده", intent: "workspace_insight", includes: ["get_my_work_calendar"], excludes: ["commit_schedule"] },
    { id: "calendar-read-09", text: "Show my calendar events from tomorrow", intent: "workspace_insight", includes: ["get_my_work_calendar"], excludes: ["commit_schedule"] },
    { id: "calendar-read-10", text: "Are there any meetings on my calendar tomorrow?", intent: "workspace_insight", includes: ["get_my_work_calendar"], excludes: ["commit_schedule"] },
  ],
  // 07 — Planning proposals are distinct from direct calendar writes.
  [
    { id: "planning-01", text: "Plan my week", intent: "planning", includes: ["propose_schedule", "get_my_work_calendar"] },
    { id: "planning-02", text: "Plan my day realistically", intent: "planning", includes: ["propose_schedule"] },
    { id: "planning-03", text: "Help me plan my week", intent: "planning", includes: ["propose_schedule"] },
    { id: "planning-04", text: "برای هفته آینده برنامه‌ریزی کن", intent: "planning", includes: ["propose_schedule"] },
    { id: "planning-05", text: "برنامه فردای من رو تنظیم کن", intent: "planning", includes: ["propose_schedule"] },
    { id: "planning-06", text: "برنامه امروز من رو بچین", intent: "planning", includes: ["propose_schedule"] },
    { id: "planning-07", text: "یک برنامه هفتگی برای کارهام می‌خوام", intent: "planning", includes: ["propose_schedule"] },
    { id: "planning-08", text: "I want a weekly schedule", intent: "planning", includes: ["propose_schedule"] },
    { id: "planning-09", text: "Plan my next seven days", intent: "planning", includes: ["propose_schedule"] },
    { id: "planning-10", text: "برای این هفته برنامه‌ام رو دوباره تنظیم کن", intent: "planning", includes: ["propose_schedule"] },
  ],
  // 08 — Overdue status questions must remain read-only.
  [
    { id: "overdue-read-01", text: "Show my overdue tasks", intent: "workspace_insight", includes: ["list_my_work_tasks"], excludes: ["propose_reschedule", "commit_schedule"], forcedTool: null },
    { id: "overdue-read-02", text: "List my overdue tasks", intent: "workspace_insight", includes: ["list_my_work_tasks"], excludes: ["propose_reschedule", "commit_schedule"] },
    { id: "overdue-read-03", text: "Which tasks are overdue?", intent: "workspace_insight", includes: ["list_tasks"], excludes: ["propose_reschedule", "commit_schedule"] },
    { id: "overdue-read-04", text: "کارهای عقب‌افتاده من را نشان بده", intent: "workspace_insight", includes: ["list_my_work_tasks"], excludes: ["propose_reschedule", "commit_schedule"] },
    { id: "overdue-read-05", text: "کارهای انجام‌نشده من کدام‌اند؟", intent: "workspace_insight", includes: ["list_my_work_tasks"], excludes: ["propose_reschedule", "commit_schedule"] },
    { id: "overdue-read-06", text: "Show tasks past their due date", intent: "workspace_insight", includes: ["list_tasks"], excludes: ["propose_reschedule", "commit_schedule"] },
    { id: "overdue-read-07", text: "چه تسک‌هایی موعدشان گذشته؟", intent: "workspace_insight", includes: ["list_tasks"], excludes: ["propose_reschedule", "commit_schedule"] },
    { id: "overdue-read-08", text: "How many overdue tasks do I have?", intent: "workspace_insight", includes: ["list_my_work_tasks"], excludes: ["propose_reschedule", "commit_schedule"] },
    { id: "overdue-read-09", text: "Show me tasks that are still open", intent: "workspace_insight", includes: ["list_tasks"], excludes: ["propose_reschedule", "commit_schedule"] },
    { id: "overdue-read-10", text: "کارهای باز من رو لیست کن", intent: "workspace_insight", includes: ["list_my_work_tasks"], excludes: ["propose_reschedule", "commit_schedule"] },
  ],
  // 09 — Explicit recovery requests may use the rescheduler.
  [
    { id: "reschedule-01", text: "Reschedule my overdue tasks", intent: "workspace_change", includes: ["propose_reschedule"], excludes: ["update_task", "commit_schedule"], forcedTool: "propose_reschedule" },
    { id: "reschedule-02", text: "Please replan my schedule after missed tasks", intent: "workspace_change", includes: ["propose_reschedule"] },
    { id: "reschedule-03", text: "Help me catch up on overdue tasks", intent: "workspace_insight", includes: ["propose_reschedule"] },
    { id: "reschedule-04", text: "کارهای انجام‌نشده رو دوباره برنامه‌ریزی کن", intent: "workspace_change", includes: ["propose_reschedule"] },
    { id: "reschedule-05", text: "از برنامه عقب افتادم، برنامه رو دوباره بچین", intent: "workspace_change", includes: ["propose_reschedule"] },
    { id: "reschedule-06", text: "برنامه عقب‌افتاده‌ام رو اصلاح کن", intent: "workspace_change", includes: ["propose_reschedule"] },
    { id: "reschedule-07", text: "Please rebuild my schedule because I missed tasks", intent: "workspace_insight", includes: ["propose_reschedule"] },
    { id: "reschedule-08", text: "Replan the tasks I did not finish today", intent: "workspace_change", includes: ["propose_reschedule"] },
    { id: "reschedule-09", text: "جبران عقب‌افتادگی کارها و تنظیم دوباره برنامه", intent: "workspace_change", includes: ["propose_reschedule"] },
    { id: "reschedule-10", text: "زمان‌بندی کارهای عقب‌افتاده را دوباره انجام بده", intent: "workspace_change", includes: ["propose_reschedule"] },
  ],
  // 10 — Task mutations need a task lookup and the matching mutation tool.
  [
    { id: "task-mutation-01", text: "Delete my task named Draft proposal", intent: "workspace_change", includes: ["list_my_work_tasks", "delete_task"], forcedTool: "list_my_work_tasks" },
    { id: "task-mutation-02", text: "Remove task Draft proposal", intent: "workspace_change", includes: ["list_tasks", "delete_task"], forcedTool: "list_tasks" },
    { id: "task-mutation-03", text: "Mark my task Write report as complete", intent: "workspace_change", includes: ["list_my_work_tasks", "update_task"] },
    { id: "task-mutation-04", text: "Complete the task called Review contract", intent: "workspace_change", includes: ["list_tasks", "update_task"] },
    { id: "task-mutation-05", text: "تسک گزارش فروش رو تکمیل کن", intent: "workspace_change", includes: ["list_tasks", "update_task"] },
    { id: "task-mutation-06", text: "این تسک را حذف کن", intent: "workspace_change", includes: ["list_tasks", "delete_task"] },
    { id: "task-mutation-07", text: "تسک من را حذف کن", intent: "workspace_change", includes: ["list_my_work_tasks", "delete_task"] },
    { id: "task-mutation-08", text: "Move my task Review draft to Friday", intent: "workspace_change", includes: ["list_my_work_tasks", "update_task"], forcedTool: "list_my_work_tasks" },
    { id: "task-mutation-09", text: "Change the due date of my task to Monday", intent: "workspace_change", includes: ["list_my_work_tasks", "update_task"] },
    { id: "task-mutation-10", text: "تسک طراحی را به فردا منتقل کن", intent: "workspace_change", includes: ["list_tasks", "update_task"] },
  ],
  // 11 — Goal plan creation must expose the draft tool, not pretend a goal already exists.
  [
    { id: "goal-plan-01", text: "Build a goal plan for learning English by 2026-06-01", intent: "planning", includes: ["propose_goal_plan"] },
    { id: "goal-plan-02", text: "Create a three-month goal to learn English", intent: "planning", includes: ["propose_goal_plan"] },
    { id: "goal-plan-03", text: "هدف یادگیری زبان انگلیسی را تا 2026-03-01 به برنامه اجرایی تبدیل کن", intent: "planning", includes: ["propose_goal_plan"] },
    { id: "goal-plan-04", text: "برای هدف کاهش وزن تا پایان خرداد برنامه اجرایی بساز", intent: "planning", includes: ["propose_goal_plan"] },
    { id: "goal-plan-05", text: "Set up an OKR plan for the product launch", intent: "planning", includes: ["propose_goal_plan"] },
    { id: "goal-plan-06", text: "Make a goal for running 5k by September", intent: "planning", includes: ["propose_goal_plan"] },
    { id: "goal-plan-07", text: "هدف سه ماهه یادگیری انگلیسی بساز", intent: "planning", includes: ["propose_goal_plan"] },
    { id: "goal-plan-08", text: "یک هدف برای راه‌اندازی فروشگاه تعریف کن", intent: "planning", includes: ["propose_goal_plan"] },
    { id: "goal-plan-09", text: "Turn my goal into an execution plan", intent: "planning", includes: ["propose_goal_plan"] },
    { id: "goal-plan-10", text: "Create a goal roadmap for my career", intent: "planning", includes: ["propose_goal_plan"] },
  ],
  // 12 — Goal progress and feasibility must use measurable goal intelligence.
  [
    { id: "goal-insight-01", text: "Is my goal realistic?", intent: "workspace_insight", includes: ["list_goals", "goal_intelligence"] },
    { id: "goal-insight-02", text: "Am I on track with my goal?", intent: "workspace_insight", includes: ["list_goals", "goal_intelligence"] },
    { id: "goal-insight-03", text: "What is the risk to my goal?", intent: "workspace_insight", includes: ["list_goals", "goal_intelligence"] },
    { id: "goal-insight-04", text: "How much progress have I made on my goal?", intent: "workspace_insight", includes: ["list_goals", "goal_intelligence"] },
    { id: "goal-insight-05", text: "پیشرفت هدف زبان من چطوره؟", intent: "workspace_insight", includes: ["list_goals", "goal_intelligence"] },
    { id: "goal-insight-06", text: "آیا هدف سه‌ماهه‌ام شدنی است؟", intent: "workspace_insight", includes: ["list_goals", "goal_intelligence"] },
    { id: "goal-insight-07", text: "هدف من در معرض خطر است؟", intent: "workspace_insight", includes: ["list_goals", "goal_intelligence"] },
    { id: "goal-insight-08", text: "وضعیت هدف فروش من را بررسی کن", intent: "workspace_insight", includes: ["list_goals", "goal_intelligence"] },
    { id: "goal-insight-09", text: "Does my OKR look feasible?", intent: "workspace_insight", includes: ["list_goals", "goal_intelligence"] },
    { id: "goal-insight-10", text: "Why is my goal behind schedule?", intent: "workspace_insight", includes: ["list_goals", "goal_intelligence"] },
  ],
  // 13 — Project delivery questions need project timeline evidence.
  [
    { id: "project-timeline-01", text: "When will my project be finished?", intent: "workspace_insight", includes: ["list_projects", "get_project_timeline"] },
    { id: "project-timeline-02", text: "Show the Gantt timeline for my project", intent: "workspace_insight", includes: ["list_projects", "get_project_timeline"] },
    { id: "project-timeline-03", text: "What is the project delivery date?", intent: "workspace_insight", includes: ["list_projects", "get_project_timeline"] },
    { id: "project-timeline-04", text: "پروژه من کی تموم میشه؟", intent: "workspace_insight", includes: ["list_projects", "get_project_timeline"] },
    { id: "project-timeline-05", text: "تاریخ تحویل پروژه را نشان بده", intent: "workspace_insight", includes: ["list_projects", "get_project_timeline"] },
    { id: "project-timeline-06", text: "Show project milestones", intent: "workspace_insight", includes: ["list_projects", "get_project_timeline"] },
    { id: "project-timeline-07", text: "When is the deadline for my project?", intent: "workspace_insight", includes: ["list_projects", "get_project_timeline"] },
    { id: "project-timeline-08", text: "پیش‌بینی زمان اتمام پروژه", intent: "workspace_insight", includes: ["list_projects", "get_project_timeline"] },
    { id: "project-timeline-09", text: "What is my project timeline?", intent: "workspace_insight", includes: ["list_projects", "get_project_timeline"] },
    { id: "project-timeline-10", text: "پروژه چه زمانی تکمیل می‌شود؟", intent: "workspace_insight", includes: ["list_projects", "get_project_timeline"] },
  ],
  // 14 — Team capacity analytics should work with natural word order and synonyms.
  [
    { id: "team-01", text: "What is team capacity?", intent: "workspace_insight", includes: ["get_team_analytics"] },
    { id: "team-02", text: "برای تیم ظرفیت رو بررسی کن", intent: "workspace_insight", includes: ["get_team_analytics"] },
    { id: "team-03", text: "Which teammates are overloaded?", intent: "workspace_insight", includes: ["get_team_analytics"] },
    { id: "team-04", text: "Show workload across the team", intent: "workspace_insight", includes: ["get_team_analytics"] },
    { id: "team-05", text: "گزارش ظرفیت اعضای تیم", intent: "workspace_insight", includes: ["get_team_analytics"] },
    { id: "team-06", text: "Which team members have free capacity?", intent: "workspace_insight", includes: ["get_team_analytics"] },
    { id: "team-07", text: "توزیع بار کاری تیم را تحلیل کن", intent: "workspace_insight", includes: ["get_team_analytics"] },
    { id: "team-08", text: "Is workload balanced across my team?", intent: "workspace_insight", includes: ["get_team_analytics"] },
    { id: "team-09", text: "پیش‌بینی فشار کاری تیم برای هفته بعد", intent: "workspace_insight", includes: ["get_team_analytics"] },
    { id: "team-10", text: "Compare team capacity for next week", intent: "workspace_insight", includes: ["get_team_analytics"] },
  ],
  // 15 — Search, documents, members and routines should route to their specialist tools.
  [
    { id: "specialist-01", text: "Search workspace for launch brief", intent: "workspace_insight", includes: ["search_workspace"] },
    { id: "specialist-02", text: "Find the project charter", intent: "workspace_insight", includes: ["search_workspace"] },
    { id: "specialist-03", text: "List team members", intent: "workspace_insight", includes: ["list_workspace_members"] },
    { id: "specialist-04", text: "Show my routines", intent: "workspace_insight", includes: ["list_routines"] },
    { id: "specialist-05", text: "Create a document with the launch brief", intent: "workspace_change", includes: ["create_document"] },
    { id: "specialist-06", text: "Find docs about onboarding", intent: "workspace_insight", includes: ["search_documents"] },
    { id: "specialist-07", text: "اعضای تیم را نمایش بده", intent: "workspace_insight", includes: ["list_workspace_members"] },
    { id: "specialist-08", text: "Show all routines", intent: "workspace_insight", includes: ["list_routines"] },
    { id: "specialist-09", text: "جستجو در اسناد پروژه", intent: "workspace_insight", includes: ["search_documents"] },
    { id: "specialist-10", text: "Find the onboarding wiki notes", intent: "workspace_insight", includes: ["search_documents"] },
  ],
  // 16 — Additional cross-workspace and mixed planning lookups.
  [
    { id: "additional-01", text: "Show my goal plan", intent: "workspace_insight", includes: ["list_goals"], excludes: ["propose_goal_plan"] },
    { id: "additional-02", text: "Show my weekly schedule", intent: "workspace_insight", includes: ["get_my_work_calendar"], excludes: ["propose_schedule", "propose_reschedule", "commit_schedule"] },
    { id: "additional-03", text: "What is the status of my task?", intent: "workspace_insight", includes: ["list_my_work_tasks"] },
    { id: "additional-04", text: "What is the project status?", intent: "workspace_insight", includes: ["list_projects"] },
    { id: "additional-05", text: "برای فردا ساعت ۹ تا ۱۰ مطالعه بگذار", intent: "workspace_change", includes: ["get_my_work_calendar", "commit_schedule"] },
  ],
  // 17 — Adversarial colloquial phrasing: distinguish advice, instructions and explicit writes.
  [
    { id: "challenge-fa-create-colloquial", text: "میشه برام یه تسک بزنی برای فردا پیگیری فاکتور", intent: "workspace_change", includes: ["create_task"], excludes: ["update_task", "list_my_work_tasks"], titleRequired: true },
    { id: "challenge-fa-instruction-not-create", text: "میشه بهم بگی چطور یه تسک بسازم؟", intent: "general_assistance", excludes: ["create_task", "update_task"] },
    { id: "challenge-fa-recommendation-order", text: "فقط بگو کدوم کارو اول بزنم", intent: "workspace_insight", includes: ["get_my_work_next_actions"], excludes: ["commit_schedule", "create_task"], titleRequired: false },
    { id: "challenge-fa-today-work", text: "کارای امروزمو نشون بده", intent: "workspace_insight", includes: ["list_my_work_tasks"], excludes: ["create_task", "update_task"] },
    { id: "challenge-fa-defer-advice", text: "امروز چی رو می‌تونم به فردا بندازم؟", intent: "workspace_insight", includes: ["get_my_work_next_actions"], excludes: ["propose_reschedule", "commit_schedule", "update_task"] },
    { id: "challenge-fa-lighten-plan", text: "برای امروز برنامه‌ام رو سبک‌تر کن", intent: "planning", includes: ["propose_reschedule"], excludes: ["commit_schedule"] },
    { id: "challenge-en-instruction-not-create", text: "Can you explain how to create a task?", intent: "general_assistance", excludes: ["create_task", "update_task"] },
    { id: "challenge-en-create-task-natural", text: "Can you set up a task for me to follow up the invoice tomorrow?", intent: "workspace_change", includes: ["create_task"], excludes: ["update_task", "list_my_work_tasks"], titleRequired: true },
    { id: "challenge-en-recommendation-order", text: "Just tell me which task to tackle first", intent: "workspace_insight", includes: ["get_my_work_next_actions"], excludes: ["commit_schedule", "create_task"], titleRequired: false },
    { id: "challenge-en-recommendation-start", text: "With everything on my plate, where should I start?", intent: "workspace_insight", includes: ["get_my_work_next_actions"], excludes: ["commit_schedule", "create_task"] },
    { id: "challenge-en-defer-advice", text: "What could I safely defer until tomorrow?", intent: "workspace_insight", includes: ["get_my_work_next_actions"], excludes: ["propose_reschedule", "commit_schedule", "update_task"] },
    { id: "challenge-en-lighten-plan", text: "Make today's plan lighter", intent: "planning", includes: ["propose_reschedule"], excludes: ["commit_schedule"] },
  ],
];

export const aiIntentBenchmarkCases: AiIntentBenchmarkCase[] = groups.flat();
