import { describe, expect, it } from "vitest";
import { buildDialogueFrame } from "../../src/modules/ai/dialogue-intelligence.js";
import {
  buildIntentContextText,
  chatOutputBudget,
  resolveChatContextIntent,
  requiredToolForChatTurn,
  hasExplicitTaskTitle,
  hasAmbiguousClockRange,
  hasConflictingNoonRange,
  selectChatToolNames,
  selectModelHistory,
  shouldLoadDecisionBriefing,
  shouldLoadMemories,
  shouldLoadSituation,
} from "../../src/modules/ai/chat-context-router.js";
import type { ChatMessage } from "../../src/modules/ai/chat.service.js";
import { recallKind } from "../../src/modules/ai/memory-language.js";

function route(messages: ChatMessage[]) {
  return resolveChatContextIntent(messages, buildDialogueFrame(messages));
}

describe("chat context routing", () => {
  it("keeps general questions on the lightweight path", () => {
    const messages: ChatMessage[] = [{ role: "user", content: "Explain how TCP congestion control works." }];
    expect(route(messages)).toBe("general_assistance");
    expect(selectChatToolNames("general_assistance", messages[0]!.content)).toEqual([]);
    expect(shouldLoadSituation("general_assistance", messages[0]!.content)).toBe(false);
    expect(shouldLoadMemories("general_assistance", messages[0]!.content)).toBe(false);
    expect(shouldLoadDecisionBriefing("general_assistance", messages[0]!.content)).toBe(false);
    expect(chatOutputBudget("general_assistance", 1200)).toBe(640);
    expect(chatOutputBudget("general_assistance", 1200, "Explain in detail")).toBe(940);
    expect(chatOutputBudget("workspace_insight", 1200, "خلاصه بگو")).toBe(620);
  });

  it("routes a standalone colloquial personal-agenda question to live task and calendar reads", () => {
    const text = "ببین برنامه من چیه";
    const messages: ChatMessage[] = [{ role: "user", content: text }];
    const intent = route(messages);
    expect(intent).toBe("workspace_insight");
    const names = selectChatToolNames(intent, text);
    expect(names).toEqual(expect.arrayContaining(["list_my_work_tasks", "get_my_work_calendar"]));
    expect(requiredToolForChatTurn(intent, text, names, [])).toBe("get_my_work_calendar");
    const calendarResult = [{ role: "tool" as const, results: [{ callId: "agenda-calendar", name: "get_my_work_calendar", content: JSON.stringify({ items: [] }) }] }];
    expect(requiredToolForChatTurn(intent, text, names, calendarResult)).toBe("list_my_work_tasks");
  });

  it("routes a request about the previous chat to prior-conversation recall", () => {
    for (const text of ["موضوع چت قبلي چي بوده", "موضوع گفتگوی قبلی چی بود؟", "What was the topic of my previous chat?", "What was the last conversation about?"]) {
      expect(recallKind(text), text).toBe("previous_conversation");
    }
  });

  it("routes a personal agenda request and a terse 'both' follow-up to both tasks and calendar", () => {
    const messages: ChatMessage[] = [
      { role: "user", content: "برنامه من چیه؟" },
      { role: "assistant", content: "منظورت تقویمه یا کارهای انجام‌نشده؟" },
      { role: "user", content: "هر دو رو بیار" },
    ];
    const intent = route(messages);
    const frame = buildDialogueFrame(messages);
    const context = buildIntentContextText(messages, frame);
    expect(intent).toBe("workspace_insight");
    expect(selectChatToolNames(intent, context)).toEqual(expect.arrayContaining(["list_my_work_tasks", "get_my_work_calendar"]));
  });

  it("uses the selected workspace for generic task lists and My Work for personal cross-workspace lists", () => {
    const messages: ChatMessage[] = [{ role: "user", content: "please list tasks" }];
    expect(route(messages)).toBe("workspace_insight");
    expect(selectChatToolNames("workspace_insight", messages[0]!.content)).toEqual(["list_tasks"]);
    const personal = "Show my tasks across all teams";
    expect(selectChatToolNames("workspace_insight", personal)).toContain("list_my_work_tasks");
    expect(selectChatToolNames("workspace_insight", personal)).not.toContain("list_tasks");
    expect(selectChatToolNames("workspace_insight", "How many tasks do I have?")).toContain("list_my_work_tasks");
  });


  it("routes personal recommendations to read-only workspace context", () => {
    const examples = [
      "به نظرت امروز روی چی کار کنم؟",
      "با توجه به کارهام امروز چی پیشنهاد می‌کنی؟",
      "چه کاری رو اول انجام بدم؟",
      "برای امروز پیشنهادت چیه؟",
      "What should I focus on today?",
      "Based on my tasks, what do you recommend I do next?",
      "Can you suggest what to work on?",
    ];
    const writeTools = new Set([
      "commit_schedule", "create_task", "create_routine", "propose_schedule",
      "propose_reschedule", "update_task", "delete_task", "complete_task",
      "update_calendar_block", "delete_calendar_block",
    ]);

    for (const text of examples) {
      const messages: ChatMessage[] = [{ role: "user", content: text }];
      const intent = route(messages);
      const frame = buildDialogueFrame(messages);
      const tools = selectChatToolNames(intent, buildIntentContextText(messages, frame));
      expect(intent, text).toBe("workspace_insight");
      expect(tools, text).toContain("get_my_work_next_actions");
      expect(tools.some((tool) => writeTools.has(tool)), text).toBe(false);
      expect(shouldLoadMemories(intent, text), text).toBe(true);
      expect(shouldLoadSituation(intent, text), text).toBe(true);
      expect(shouldLoadDecisionBriefing(intent, text), text).toBe(false);
      const providerHistory = messages.map((message) => message.role === "user"
        ? { role: "user" as const, text: message.content }
        : { role: "assistant" as const, text: message.content });
      expect(requiredToolForChatTurn(intent, buildIntentContextText(messages, frame), tools, providerHistory), text)
        .toBe("get_my_work_next_actions");
    }
  });

  it("carries an advisory recommendation through follow-ups without authorizing writes", () => {
    const messages: ChatMessage[] = [
      { role: "user", content: "به نظرت امروز روی چی کار کنم؟" },
      { role: "assistant", content: "بهتر است اول گزارش را تمام کنی." },
      { role: "user", content: "چرا این یکی؟" },
    ];
    const intent = route(messages);
    const frame = buildDialogueFrame(messages);
    const tools = selectChatToolNames(intent, buildIntentContextText(messages, frame));

    expect(intent).toBe("workspace_insight");
    expect(tools).toContain("get_my_work_next_actions");
    expect(tools).not.toContain("create_task");
    expect(tools).not.toContain("commit_schedule");

    const explicitWrite: ChatMessage[] = [
      ...messages.slice(0, 2),
      { role: "user", content: "در واقع برای این کار یک تسک بساز" },
    ];
    expect(route(explicitWrite)).toBe("workspace_change");
    expect(selectChatToolNames("workspace_change", buildIntentContextText(explicitWrite, buildDialogueFrame(explicitWrite))))
      .toContain("create_task");
  });

  it("keeps team recommendations read-only and scoped to the team", () => {
    const text = "What should our team focus on next?";
    const messages: ChatMessage[] = [{ role: "user", content: text }];
    const intent = route(messages);
    const frame = buildDialogueFrame(messages);
    const tools = selectChatToolNames(intent, buildIntentContextText(messages, frame));

    expect(intent).toBe("workspace_insight");
    expect(tools).toContain("list_tasks");
    expect(tools).toContain("get_team_analytics");
    expect(tools).not.toContain("list_my_work_tasks");
    expect(tools).not.toContain("commit_schedule");
  });

  it("does not confuse an explicit create command with an advisory recommendation", () => {
    const text = "Create a task to focus on today";
    const messages: ChatMessage[] = [{ role: "user", content: text }];
    expect(route(messages)).toBe("workspace_change");
    expect(selectChatToolNames("workspace_change", text)).toContain("create_task");
  });

  it("recognizes Persian planning requests", () => {
    const text = "برای امتحان برنامه می‌خواهم.";
    expect(route([{ role: "user", content: text }])).toBe("planning");
  });

  it("does not load personal context for a general definition question", () => {
    const text = "What is a task in project management?";
    expect(route([{ role: "user", content: text }])).toBe("general_assistance");
    expect(selectChatToolNames("general_assistance", text)).toEqual([]);
  });

  it("exposes only the relevant write schema for create requests", () => {
    const taskText = "add task: Buy a notebook";
    expect(route([{ role: "user", content: taskText }])).toBe("workspace_change");
    expect(selectChatToolNames("workspace_change", taskText)).toEqual(["create_task"]);

    const projectText = "create a project called Demo";
    expect(route([{ role: "user", content: projectText }])).toBe("workspace_change");
    expect(selectChatToolNames("workspace_change", projectText)).toEqual(["create_project"]);
  });

  it("routes a planning follow-up back to the earlier planning intent", () => {
    const messages: ChatMessage[] = [
      { role: "user", content: "برای امتحان برنامه می‌خواهم." },
      { role: "assistant", content: "چند ساعت در هفته وقت داری؟" },
      { role: "user", content: "حدود شش ساعت." },
    ];
    expect(route(messages)).toBe("planning");
    expect(shouldLoadSituation("planning", "About six hours.")).toBe(true);
    expect(shouldLoadMemories("planning", "About six hours.")).toBe(true);
    expect(shouldLoadDecisionBriefing("planning", "About six hours.")).toBe(false);
    const routingText = buildIntentContextText(messages, buildDialogueFrame(messages));
    expect(selectChatToolNames("planning", routingText)).toEqual(["list_my_work_tasks", "list_goals"]);
  });

  it("uses the dedicated focus tool instead of loading a duplicate situation snapshot", () => {
    const text = "Show my focus history";
    expect(route([{ role: "user", content: text }])).toBe("workspace_insight");
    expect(selectChatToolNames("workspace_insight", text)).toEqual(["get_focus_insights"]);
    expect(shouldLoadSituation("workspace_insight", text)).toBe(false);
  });

  it("loads a saved-memory lookup only for explicit memory questions", () => {
    const text = "What do you remember about me?";
    expect(route([{ role: "user", content: text }])).toBe("general_assistance");
    expect(shouldLoadMemories("general_assistance", text)).toBe(true);
    expect(shouldLoadMemories("general_assistance", "Explain how DNS works.")).toBe(false);
  });

  it("loads situation context for capacity questions but not generic focus definitions", () => {
    const text = "How much time do I have available this week?";
    expect(route([{ role: "user", content: text }])).toBe("workspace_insight");
    expect(shouldLoadSituation("workspace_insight", text)).toBe(true);
    expect(selectChatToolNames("workspace_insight", text)).toEqual([]);
    expect(shouldLoadSituation("general_assistance", "What is deep work focus?")).toBe(false);
  });

  it("does not carry workspace data across a clear new informational question", () => {
    const messages: ChatMessage[] = [
      { role: "user", content: "please list tasks" },
      { role: "assistant", content: "You have three tasks." },
      { role: "user", content: "New topic: explain my project structure." },
    ];
    expect(route(messages)).toBe("general_assistance");
    expect(selectChatToolNames("general_assistance", messages.at(-1)!.content)).toEqual([]);
  });

  it("keeps planning schemas focused and adds specialist tools only when requested", () => {
    const tools = selectChatToolNames("planning", "Help me plan my week");
    expect(tools).toEqual(expect.arrayContaining(["list_my_work_tasks", "list_goals", "get_my_work_calendar", "propose_schedule"]));
    expect(tools).not.toContain("create_task");
    expect(tools).not.toContain("list_routines");
    expect(tools).not.toContain("list_projects");
    expect(tools).not.toContain("get_focus_insights");
    expect(selectChatToolNames("planning", "Plan my exam")).toEqual(["list_my_work_tasks", "list_goals"]);
    expect(selectChatToolNames("planning", "Plan my week and add tasks to my workspace")).toContain("create_task");
    expect(selectChatToolNames("planning", "Plan my project with focus history")).toEqual(expect.arrayContaining(["list_projects", "get_focus_insights"]));
  });


  it("keeps weekly planning grounded in cross-workspace tasks, capacity and existing calendar commitments", () => {
    const text = "Plan my upcoming week from my tasks and actual calendar availability, without duplicating already scheduled work";
    const messages: ChatMessage[] = [{ role: "user", content: text }];
    const intent = route(messages);
    const tools = selectChatToolNames(intent, text);
    expect(intent).toBe("planning");
    expect(tools).toEqual(expect.arrayContaining(["list_my_work_tasks", "get_my_work_calendar", "propose_schedule"]));
    expect(tools).not.toContain("commit_schedule");
    expect(tools).not.toContain("create_task");
  });

  it("routes requests to recover missed or overdue work to the dedicated rescheduler", () => {
    const persianRecovery = selectChatToolNames("planning", "کارهای انجام‌نشده رو دوباره برنامه‌ریزی کن");
    expect(persianRecovery).toContain("propose_reschedule");
    expect(persianRecovery).not.toContain("commit_schedule");
    expect(selectChatToolNames("planning", "I missed several tasks; replan my week")).toContain("propose_reschedule");
    expect(selectChatToolNames("workspace_insight", "Help me catch up on overdue tasks")).toContain("propose_reschedule");
    const workspaceRecovery = selectChatToolNames("workspace_change", "برنامه‌ام عقب افتاده، دوباره بچین");
    expect(workspaceRecovery).toContain("propose_reschedule");
    expect(workspaceRecovery).toContain("get_my_work_calendar");
    expect(selectChatToolNames("planning", "Plan my week")).toContain("propose_schedule");
  });

  it("selects read-only tools for insights and never exposes write tools", () => {
    const text = "Show my goals and calendar";
    const tools = selectChatToolNames("workspace_insight", text);
    expect(tools).toContain("list_goals");
    expect(tools).toContain("get_my_work_calendar");
    expect(tools).not.toContain("get_calendar");
    expect(tools).not.toContain("get_progress");
    expect(tools).not.toContain("create_task");
    expect(tools).not.toContain("update_task");
    expect(tools).not.toContain("create_project");
  });
  it("selects project timeline and recurring-task tools only for matching requests", () => {
    const timeline = "Show the Gantt timeline and milestones for my project";
    expect(route([{ role: "user", content: timeline }])).toBe("workspace_insight");
    expect(selectChatToolNames("workspace_insight", timeline)).toEqual(expect.arrayContaining(["list_projects", "get_project_timeline"]));

    const recurrence = "Make this task repeat every week";
    expect(route([{ role: "user", content: recurrence }])).toBe("workspace_change");
    expect(selectChatToolNames("workspace_change", recurrence)).toEqual(expect.arrayContaining(["list_tasks", "create_task_recurrence"]));
  });

  it("routes repeated personal calendar activities to recurring routines instead of one-off tasks", () => {
    const recurring = "برای همه این هفته یک تسک بزار به عنوان مطالعه ساعت ۱۰ تا ۱۱ شب";
    expect(route([{ role: "user", content: recurring }])).toBe("workspace_change");
    const tools = selectChatToolNames("workspace_change", recurring);
    expect(tools).toContain("create_routine");
    expect(tools).not.toContain("create_task");
    expect(tools).not.toContain("create_task_recurrence");
  });

  it("routes recurring lunch to a personal routine rather than one-off calendar blocks", () => {
    const recurring = "برای کل این هفته من از ساعت 3 تا 4 ظهر برنامه ناهار بزار";
    expect(route([{ role: "user", content: recurring }])).toBe("workspace_change");
    const tools = selectChatToolNames("workspace_change", recurring);
    expect(tools).toContain("create_routine");
    expect(tools).not.toContain("list_routines");
    expect(tools).not.toContain("commit_schedule");
    expect(tools).not.toContain("get_calendar");
  });

  it("uses semantic signals for natural mixed-domain and colloquial requests", () => {
    const goalPlan = "برای هدف سه ماهه‌ام برنامه اجرایی بساز";
    expect(route([{ role: "user", content: goalPlan }])).toBe("planning");
    expect(selectChatToolNames("planning", goalPlan)).toContain("propose_goal_plan");

    const mixed = "Create a task to study English and schedule it tomorrow from 3 to 4";
    expect(route([{ role: "user", content: mixed }])).toBe("workspace_change");
    expect(selectChatToolNames("workspace_change", mixed)).toContain("create_task");
    expect(selectChatToolNames("workspace_change", mixed)).not.toContain("commit_schedule");
    expect(selectChatToolNames("workspace_change", mixed)).not.toContain("update_calendar_block");

    const overdueRead = "کارهای عقب افتاده من رو نشون بده";
    expect(route([{ role: "user", content: overdueRead }])).toBe("workspace_insight");
    expect(selectChatToolNames("workspace_insight", overdueRead)).toContain("list_my_work_tasks");
    expect(selectChatToolNames("workspace_insight", overdueRead)).not.toContain("propose_reschedule");

    const meeting = "Create a team meeting tomorrow from 3 PM to 4 PM";
    expect(route([{ role: "user", content: meeting }])).toBe("workspace_change");
    expect(selectChatToolNames("workspace_change", meeting)).toEqual(expect.arrayContaining(["get_calendar", "commit_schedule"]));
    expect(selectChatToolNames("workspace_change", meeting)).not.toContain("get_my_work_calendar");
  });

  it("forces exact task lookup before completing a naturally phrased named task", () => {
    const completion = "Mark my task called Review contract as complete.";
    const tools = selectChatToolNames("workspace_change", completion);
    expect(tools).toEqual(expect.arrayContaining(["list_my_work_tasks", "update_task"]));
    expect(tools).not.toContain("delete_task");
    expect(requiredToolForChatTurn("workspace_change", completion, tools, [])).toBe("list_my_work_tasks");
    const lookup = [{
      role: "tool" as const,
      results: [{ callId: "task-lookup-1", name: "list_my_work_tasks", content: JSON.stringify({ items: [{ id: "task-1", title: "Review contract" }] }) }],
    }];
    expect(requiredToolForChatTurn("workspace_change", completion, tools, lookup)).toBe("update_task");
  });

  it("routes team workload, member assignment and document operations to scoped tools", () => {
    const insight = "Show team capacity and members";
    expect(route([{ role: "user", content: insight }])).toBe("workspace_insight");
    expect(selectChatToolNames("workspace_insight", insight)).toEqual(expect.arrayContaining(["get_team_analytics", "list_workspace_members"]));
    expect(selectChatToolNames("workspace_insight", "Search for the launch project")).toContain("search_workspace");

    const assignment = "Create a task and assign it to a teammate";
    expect(route([{ role: "user", content: assignment }])).toBe("workspace_change");
    const assignmentTools = selectChatToolNames("workspace_change", assignment);
    expect(assignmentTools).toEqual(expect.arrayContaining(["create_task", "list_workspace_members"]));
    expect(assignmentTools).not.toContain("update_task");
    expect(requiredToolForChatTurn("workspace_change", assignment, assignmentTools, [])).toBeUndefined();

    const titledAssignment = "Create a task called Launch brief and assign it to a teammate";
    const titledAssignmentTools = selectChatToolNames("workspace_change", titledAssignment);
    const memberLookup = [
      { role: "user" as const, text: titledAssignment },
      { role: "tool" as const, results: [{ callId: "members-1", name: "list_workspace_members", content: JSON.stringify({ items: [{ id: "member-1", name: "Alex" }] }) }] },
    ];
    expect(requiredToolForChatTurn("workspace_change", titledAssignment, titledAssignmentTools, [])).toBe("list_workspace_members");
    expect(requiredToolForChatTurn("workspace_change", titledAssignment, titledAssignmentTools, memberLookup)).toBe("create_task");
    const staleMemberLookup = [
      { role: "user" as const, text: titledAssignment },
      { role: "tool" as const, results: [{ callId: "old-members", name: "list_workspace_members", content: JSON.stringify({ items: [{ id: "member-1", name: "Alex" }] }) }] },
      { role: "user" as const, text: "Create a task called Launch brief and assign it to Maya" },
    ];
    expect(requiredToolForChatTurn("workspace_change", "Create a task called Launch brief and assign it to Maya", titledAssignmentTools, staleMemberLookup)).toBe("list_workspace_members");
    expect(requiredToolForChatTurn("workspace_change", titledAssignment, titledAssignmentTools, [
      { role: "tool", results: [{ callId: "orphan-members", name: "list_workspace_members", content: JSON.stringify({ items: [{ id: "member-1", name: "Alex" }] }) }] },
    ])).toBe("list_workspace_members");

    const persianAssignment = "یه تسک بساز و به یکی از اعضای تیم بده";
    expect(selectChatToolNames("workspace_change", persianAssignment)).toEqual(expect.arrayContaining(["create_task", "list_workspace_members"]));

    const titledPersianAssignment = "یه تسک با عنوان آماده‌سازی گزارش بساز و به مایا واگذار کن";
    const titledPersianAssignmentTools = selectChatToolNames("workspace_change", titledPersianAssignment);
    expect(titledPersianAssignmentTools).toEqual(expect.arrayContaining(["create_task", "list_workspace_members"]));
    expect(titledPersianAssignmentTools).not.toContain("update_task");
    expect(requiredToolForChatTurn("workspace_change", titledPersianAssignment, titledPersianAssignmentTools, [])).toBe("list_workspace_members");

    const existingTaskAssignment = "Assign my task Launch brief to Maya";
    const existingTaskAssignmentTools = selectChatToolNames("workspace_change", existingTaskAssignment);
    expect(existingTaskAssignmentTools).toContain("update_task");
    expect(existingTaskAssignmentTools).toContain("list_my_work_tasks");

    const document = "Create a document with the launch brief";
    expect(route([{ role: "user", content: document }])).toBe("workspace_change");
    expect(selectChatToolNames("workspace_change", document)).toContain("create_document");
  });

  it("keeps instructional how-to questions away from workspace write tools", () => {
    const text = "How do I create a task in project management?";
    expect(route([{ role: "user", content: text }])).toBe("general_assistance");
    expect(selectChatToolNames("general_assistance", text)).toEqual([]);
    expect(route([{ role: "user", content: "How do I create a task for me?" }])).toBe("general_assistance");
    expect(route([{ role: "user", content: "How do I prioritize my overdue tasks?" }])).toBe("workspace_insight");
    expect(route([{ role: "user", content: "چطور کارهای عقب‌افتاده من رو اولویت‌بندی کنم؟" }])).toBe("workspace_insight");
  });

  it("does not expose broad write tools for an underspecified change request", () => {
    expect(selectChatToolNames("workspace_change", "delete this")).toEqual([]);
  });

  it("builds routing context from user turns, not assistant wording", () => {
    const messages: ChatMessage[] = [
      { role: "user", content: "How do I create a task?" },
      { role: "assistant", content: "I can create a task, update a project, or explain the workflow." },
      { role: "user", content: "Explain the workflow." },
    ];
    const frame = buildDialogueFrame(messages);
    expect(buildIntentContextText(messages, frame)).toBe("Explain the workflow.");
  });

  it("retains the previous user request for a genuine follow-up", () => {
    const messages: ChatMessage[] = [
      { role: "user", content: "Show my overdue tasks." },
      { role: "assistant", content: "You have two overdue tasks. Which one should I explain?" },
      { role: "user", content: "The second one." },
    ];
    const frame = buildDialogueFrame(messages);
    expect(buildIntentContextText(messages, frame)).toBe("Show my overdue tasks.\nThe second one.");
  });

  it("preserves explicit action intent across imperative clarification turns", () => {
    const messages: ChatMessage[] = [
      { role: "user", content: "بیا بزارش توی تقویم و برنامم" },
      { role: "assistant", content: "برای برنامهٔ تکرارشونده، بازهٔ شروع و پایان را دقیق بگو؛ مثلاً هر شب از ۲۲:۰۰ تا ۲۳:۰۰." },
      { role: "user", content: "ببین خودت برنامه‌مو تاییمشو خودت تعیین کن" },
      { role: "assistant", content: "می‌خواهی یادآوری کوتاه داشته باشی یا کل هفته را یکجا؟" },
      { role: "user", content: "یکجا برام درستش کن" },
      { role: "assistant", content: "تسک یا بلوک تقویم؟ از فردا؟" },
      { role: "user", content: "هر دو و آره از فردا باشه" },
    ];
    const frame = buildDialogueFrame(messages);
    const context = buildIntentContextText(messages, frame);
    expect(context).toContain("بیا بزارش توی تقویم و برنامم");
    expect(context).toContain("هر دو و آره از فردا باشه");
    expect(selectChatToolNames("workspace_change", context)).toContain("commit_schedule");
  });

  it("checks the My Work calendar when the user delegates a flexible time choice", () => {
    for (const text of [
      "از فردا شروع می‌کنم اما زمانش رو ببین کی آزاده بزار",
      "خودت کی خوبه بزارش",
      "Find a free slot and put it on my calendar",
    ]) {
      const intent = route([{ role: "user", content: text }]);
      expect(intent, text).toBe("workspace_change");
      const tools = selectChatToolNames(intent, text);
      expect(tools, text).toEqual(expect.arrayContaining(["get_my_work_calendar", "commit_schedule"]));
      expect(requiredToolForChatTurn(intent, text, tools, [])).toBe("get_my_work_calendar");
    }

    const conversation: ChatMessage[] = [
      { role: "user", content: "برای یادگیری زبان از فردا یک برنامه برام بچین." },
      { role: "assistant", content: "برنامهٔ یادگیری آماده است؛ می‌خواهی در تقویمت هم ثبتش کنم؟" },
      { role: "user", content: "بله، صبح‌ها ترجیح می‌دم." },
      { role: "assistant", content: "ساعت ۸ مناسب است؟" },
      { role: "user", content: "بله، و روزی یک ساعت." },
      { role: "assistant", content: "مدت یک ساعت در روز تأیید شد؛ زمان خالی را از تقویمت بررسی می‌کنم." },
      { role: "user", content: "از فردا شروع کن، زمانش رو ببین کی آزاده بگذار." },
    ];
    const intent = route(conversation);
    const finalText = conversation.at(-1)!.content;
    expect(intent).toBe("workspace_change");
    const tools = selectChatToolNames(intent, finalText);
    expect(tools).toEqual(expect.arrayContaining(["get_my_work_calendar", "commit_schedule"]));
    expect(requiredToolForChatTurn(intent, finalText, tools, [])).toBe("get_my_work_calendar");
  });

  it("routes colloquial calendar placement in the user's program to the approval-gated calendar path", () => {
    for (const text of ["بزارش تو برنامم", "بزارش تو برننامم", "Put it in my schedule"]) {
      const intent = route([{ role: "user", content: text }]);
      expect(intent, text).toBe("workspace_change");
      const tools = selectChatToolNames(intent, text);
      expect(tools, text).toEqual(expect.arrayContaining(["get_my_work_calendar", "commit_schedule"]));
      expect(requiredToolForChatTurn(intent, text, tools, [])).toBe("get_my_work_calendar");
    }
  });

  it("routes Persian overdue and count questions to the right read path", () => {
    const overdue = "کارهای عقب‌افتاده من کدام‌اند؟";
    expect(route([{ role: "user", content: overdue }])).toBe("workspace_insight");
    expect(selectChatToolNames("workspace_insight", overdue)).toContain("list_my_work_tasks");

    const count = "چند تسک دارم؟";
    expect(route([{ role: "user", content: count }])).toBe("workspace_insight");
    const countTools = selectChatToolNames("workspace_insight", count);
    expect(countTools).toContain("get_progress");
    expect(countTools).not.toContain("list_tasks");

    const urgentText = "How many urgent tasks do I have?";
    expect(route([{ role: "user", content: urgentText }])).toBe("workspace_insight");
    const priorityCount = selectChatToolNames("workspace_insight", urgentText);
    expect(priorityCount).toContain("list_my_work_tasks");
    expect(priorityCount).not.toContain("get_progress");

    expect(route([{ role: "user", content: "How many projects do I have?" }])).toBe("workspace_insight");
    expect(selectChatToolNames("workspace_insight", "How many projects do I have?")).toContain("list_projects");
    expect(route([{ role: "user", content: "چند عضو تیم دارم؟" }])).toBe("workspace_insight");
    expect(selectChatToolNames("workspace_insight", "چند عضو تیم دارم؟")).toContain("list_workspace_members");
  });

  it("resolves follow-up change commands using the prior user entity, not assistant wording", () => {
    const messages: ChatMessage[] = [
      { role: "user", content: "Show my overdue tasks." },
      { role: "assistant", content: "I can create a task, update a project, or mark one done. Which task?" },
      { role: "user", content: "Mark the second one done." },
    ];
    const frame = buildDialogueFrame(messages);
    expect(route(messages)).toBe("workspace_change");
    const politeMessages: ChatMessage[] = [
      { role: "user", content: "Show my overdue tasks." },
      { role: "assistant", content: "There are two overdue tasks." },
      { role: "user", content: "Can you mark the second one done?" },
    ];
    expect(route(politeMessages)).toBe("workspace_change");
    const tools = selectChatToolNames("workspace_change", buildIntentContextText(messages, frame));
    expect(tools).toContain("list_my_work_tasks");
    expect(tools).toContain("update_task");
  });

  it("routes a standalone Persian deep-work block to the personal calendar, not task creation", () => {
    const text = "برای فردا ساعت ۱۱ تا ۱۲ زمان کار عمیق قرار بده";
    const tools = selectChatToolNames("workspace_change", text);
    expect(tools).toContain("get_my_work_calendar");
    expect(tools).toContain("commit_schedule");
    expect(tools).not.toContain("create_task");
  });

  it("does not mistake the Persian word منتقل for a personal-work reference", () => {
    const tools = selectChatToolNames("workspace_change", "تسک طراحی را به فردا منتقل کن");
    expect(tools).toContain("list_tasks");
    expect(tools).not.toContain("list_my_work_tasks");
    expect(tools).toContain("update_task");
  });

  it("drops old-topic history from the model payload after an explicit topic switch", () => {
    const messages: ChatMessage[] = [
      { role: "user", content: "Show my overdue tasks." },
      { role: "assistant", content: "You have two overdue tasks." },
      { role: "user", content: "New topic: explain OAuth refresh tokens." },
    ];
    const frame = buildDialogueFrame(messages);
    expect(selectModelHistory(messages, frame)).toEqual([messages[2]]);
  });

  it("routes natural Persian task creation to the task write tool", () => {
    const text = "یه تسک درست کن برای مطالعه ریاضی";
    expect(route([{ role: "user", content: text }])).toBe("workspace_change");
    expect(selectChatToolNames("workspace_change", text)).toContain("create_task");
  });

  it("routes polite Persian task creation with an intervening object pronoun to create_task", () => {
    const text = "یک تسک برام درست کن";
    expect(route([{ role: "user", content: text }])).toBe("workspace_change");
    expect(selectChatToolNames("workspace_change", text)).toEqual(["create_task"]);
  });

  it("recognizes a Persian work item request even when the user says کار instead of تسک", () => {
    const text = "یه کار برام درست کن برای مطالعه ریاضی";
    expect(route([{ role: "user", content: text }])).toBe("workspace_change");
    expect(selectChatToolNames("workspace_change", text)).toEqual(["create_task"]);
  });

  it("resolves a colloquial Persian task-title answer and forces create_task", () => {
    const messages: ChatMessage[] = [
      { role: "user", content: "می‌تونی برام تسک بسازی؟" },
      { role: "assistant", content: "حتماً. عنوان تسک چیست؟" },
      { role: "user", content: "طراحی دیجیتال" },
    ];
    const frame = buildDialogueFrame(messages);
    const context = buildIntentContextText(messages, frame);
    const intent = route(messages);
    const tools = selectChatToolNames(intent, context);

    expect(context).toBe("می‌تونی برام تسک بسازی؟\nطراحی دیجیتال");
    expect(intent).toBe("workspace_change");
    expect(tools).toContain("create_task");
    expect(tools).not.toContain("list_tasks");
    expect(hasExplicitTaskTitle(context)).toBe(true);
    expect(requiredToolForChatTurn(intent, context, tools, [])).toBe("create_task");
  });

  it("preserves a task title through a second clarification and does not treat a date-only answer as a title", () => {
    const messages: ChatMessage[] = [
      { role: "user", content: "می‌تونی برام تسک بسازی؟" },
      { role: "assistant", content: "عنوان تسک چیست؟" },
      { role: "user", content: "طراحی دیجیتال" },
      { role: "assistant", content: "برای چه زمانی؟" },
      { role: "user", content: "فردا" },
    ];
    const context = buildIntentContextText(messages, buildDialogueFrame(messages));
    expect(context).toBe("می‌تونی برام تسک بسازی؟\nطراحی دیجیتال\nفردا");
    expect(hasExplicitTaskTitle(context)).toBe(true);

    const dateOnly = [
      { role: "user", content: "می‌تونی برام تسک بسازی؟" },
      { role: "assistant", content: "عنوان تسک چیست؟" },
      { role: "user", content: "فردا" },
    ] satisfies ChatMessage[];
    expect(hasExplicitTaskTitle(buildIntentContextText(dateOnly, buildDialogueFrame(dateOnly)))).toBe(false);
  });

  it("requires AM/PM clarification for ambiguous 12-hour ranges but accepts explicit day-parts and 24-hour times", () => {
    expect(hasAmbiguousClockRange("امروز ساعت ۹ تا ۱۰ تسک بزار برای مطالعه")).toBe(true);
    expect(hasAmbiguousClockRange("برای فردا ساعت 3 تا 4 وقت مطالعه بزار")).toBe(true);
    expect(hasAmbiguousClockRange("برای فردا ساعت ۱۵ تا ۱۶ زمان مطالعه بگذار")).toBe(false);
    expect(hasAmbiguousClockRange("برای فردا از ساعت 09:00 تا 10:00 زمان مطالعه بگذار")).toBe(false);
    expect(hasAmbiguousClockRange("برای فردا ساعت ۳ تا ۴ بعد از ظهر زمان مطالعه بگذار")).toBe(false);
    expect(hasAmbiguousClockRange("Schedule study tomorrow from 3 PM to 4 PM")).toBe(false);
    expect(hasAmbiguousClockRange("برای تاریخ 2026-12-05 از ساعت 15:00 تا 16:00 زمان مطالعه بگذار")).toBe(false);
    expect(hasAmbiguousClockRange("امروز ساعت ۹ تا ۱۰ تسک بزار برای مطالعه\nشب")).toBe(false);
    expect(hasAmbiguousClockRange("Task title: migrate module 9-10")).toBe(false);
  });

  it("resumes task creation after the user answers an AM/PM clarification", () => {
    const messages: ChatMessage[] = [
      { role: "user", content: "برام برای امروز ساعت ۹ تا ۱۰ تسک بزار برای مطالعه" },
      { role: "assistant", content: "این بازه صبح است یا بعدازظهر/شب؟" },
      { role: "user", content: "شب" },
    ];
    const frame = buildDialogueFrame(messages);
    const context = buildIntentContextText(messages, frame);
    const intent = route(messages);
    const tools = selectChatToolNames(intent, context);
    expect(intent).toBe("workspace_change");
    expect(hasAmbiguousClockRange(context)).toBe(false);
    expect(tools).toContain("create_task");
    expect(requiredToolForChatTurn(intent, context, tools, [])).toBe("create_task");
  });

  it("retains the original date and time for a Persian same-time follow-up with a new task title", () => {
    const messages: ChatMessage[] = [
      { role: "user", content: "برای فردا ساعت ۹ شب تا ۱۰ یک تسک با موضوع فیزیک بزار" },
      { role: "assistant", content: "تسک فیزیک برای فردا آمادهٔ تأیید است." },
      { role: "user", content: "همین طور برای پس فردا همین ساعت بزار خواب" },
    ];
    const frame = buildDialogueFrame(messages);
    const context = buildIntentContextText(messages, frame);
    expect(frame.referencesPreviousContext).toBe(true);
    expect(context).toContain("ساعت ۹ شب تا ۱۰");
    expect(context).toContain("پس فردا همین ساعت بزار خواب");
    expect(selectChatToolNames(route(messages), context)).toContain("create_task");
  });

  it("routes colloquial Persian task placement to task creation instead of searching existing tasks", () => {
    const text = "برام برای امروز ساعت ۹ تا ۱۰ تسک بزار برای مطالعه";
    const intent = route([{ role: "user", content: text }]);
    const tools = selectChatToolNames(intent, text);
    expect(intent).toBe("workspace_change");
    expect(tools).toContain("create_task");
    expect(tools).not.toContain("list_tasks");
    expect(hasExplicitTaskTitle(text)).toBe(true);
    expect(requiredToolForChatTurn(intent, text, tools, [])).toBe("create_task");
  });

  it("routes a natural Persian timed activity placement to calendar read and write tools", () => {
    const text = "برای فردا، 2026-12-05، از ساعت 15:00 تا 16:00 زمان مطالعه بگذارید";
    const intent = route([{ role: "user", content: text }]);
    expect(intent).toBe("workspace_change");
    const tools = selectChatToolNames(intent, text);
    expect(tools).toEqual(expect.arrayContaining(["get_my_work_calendar", "commit_schedule"]));
    expect(tools).not.toContain("get_calendar");
    expect(tools).not.toContain("create_task");
  });

  it("routes a timed English focus block to calendar read and write tools", () => {
    const text = "Schedule study tomorrow from 3 PM to 4 PM";
    const intent = route([{ role: "user", content: text }]);
    expect(intent).toBe("workspace_change");
    expect(selectChatToolNames(intent, text)).toEqual(expect.arrayContaining(["get_my_work_calendar", "commit_schedule"]));
  });

  it("routes Persian calendar placement to a real calendar write tool", () => {
    const text = "این تسک رو فردا ساعت ۹ تا ۱۰ توی تقویم بزار";
    const tools = selectChatToolNames(route([{ role: "user", content: text }]), text);
    expect(tools).toEqual(expect.arrayContaining(["list_tasks", "get_my_work_calendar", "commit_schedule"]));
    expect(tools).not.toContain("propose_schedule");
  });

  it("routes colloquial 'put it in my schedule' wording to an approval-gated calendar write", () => {
    const text = "من شنبه ساعت 7 تا 8 شب کلاس شنا دارم، بیا توی برنامم بزارش";
    const intent = route([{ role: "user", content: text }]);
    const tools = selectChatToolNames(intent, text);
    expect(intent).toBe("workspace_change");
    expect(tools).toContain("commit_schedule");
    expect(tools).not.toContain("propose_schedule");
  });

  it("uses the adaptive scheduler when an existing task has no requested slot", () => {
    const text = "این تسک رو توی تقویم بزار";
    const tools = selectChatToolNames(route([{ role: "user", content: text }]), text);
    expect(tools).toEqual(expect.arrayContaining(["list_tasks", "get_my_work_calendar", "propose_schedule", "commit_schedule"]));
  });

  it("does not mistake adding an existing task to the calendar for creating a new task", () => {
    const text = "Add this task to the calendar tomorrow at 9";
    const tools = selectChatToolNames(route([{ role: "user", content: text }]), text);
    expect(tools).toEqual(expect.arrayContaining(["list_tasks", "get_my_work_calendar", "commit_schedule"]));
    expect(tools).not.toContain("create_task");
  });

  it("routes task placement and meeting creation to the calendar writer", () => {
    const taskText = "Put task Review the launch brief on my calendar tomorrow at 9";
    expect(selectChatToolNames(route([{ role: "user", content: taskText }]), taskText)).toContain("commit_schedule");
    const meetingText = "Create a meeting tomorrow at 3 PM";
    const meetingTools = selectChatToolNames(route([{ role: "user", content: meetingText }]), meetingText);
    expect(meetingTools).toContain("commit_schedule");
    expect(meetingTools).toContain("get_calendar");
    expect(meetingTools).not.toContain("get_my_work_calendar");
  });

  it("stages new task creation before scheduling the not-yet-created task", () => {
    const text = "Create a task and put it on the calendar";
    const tools = selectChatToolNames(route([{ role: "user", content: text }]), text);
    expect(tools).toContain("create_task");
    expect(tools).not.toContain("commit_schedule");
  });

  it("forces the create-task tool only when a title is supplied", () => {
    const titleless = "یک تسک برام درست کن";
    const titled = "یه تسک درست کن برای مطالعه ریاضی";
    const titlelessIntent = route([{ role: "user", content: titleless }]);
    const titledIntent = route([{ role: "user", content: titled }]);
    expect(selectChatToolNames(titlelessIntent, titleless)).toContain("create_task");
    expect(hasExplicitTaskTitle(titleless)).toBe(false);
    expect(hasExplicitTaskTitle("Create a task for me.")).toBe(false);
    expect(hasExplicitTaskTitle("Create a task and assign it to Maya.")).toBe(false);
    expect(hasExplicitTaskTitle("Create a task to review the contract.")).toBe(true);
    expect(hasExplicitTaskTitle("Create a task for me to review the contract and assign it to Maya.")).toBe(true);
    expect(requiredToolForChatTurn(titlelessIntent, titleless, ["create_task"], [])).toBeUndefined();
    expect(requiredToolForChatTurn(titlelessIntent, "Create a task for me.", ["create_task"], [])).toBeUndefined();
    const titlelessAssignment = "Create a task and assign it to Maya";
    expect(requiredToolForChatTurn("workspace_change", titlelessAssignment, ["create_task", "list_workspace_members"], [])).toBeUndefined();
    expect(hasExplicitTaskTitle(titled)).toBe(true);
    expect(hasExplicitTaskTitle("یه تسک برام درست کن مطالعه ریاضی")).toBe(true);
    expect(requiredToolForChatTurn(titledIntent, titled, ["create_task"], [])).toBe("create_task");
    const queuedCreate = [{ role: "tool" as const, results: [{ callId: "create-1", name: "create_task", content: "Queued for user approval" }] }];
    expect(requiredToolForChatTurn(titledIntent, titled, ["create_task"], queuedCreate)).toBeUndefined();
  });

  it("routes date-qualified Persian work creation without treating the date as the task title", () => {
    const text = "یه کار برای فردا برام بساز";
    const intent = route([{ role: "user", content: text }]);
    expect(intent).toBe("workspace_change");
    expect(selectChatToolNames(intent, text)).toContain("create_task");
    expect(hasExplicitTaskTitle(text)).toBe(false);
  });

  it("forces the calendar read then the calendar write for a fully specified Persian time block", () => {
    const text = "برای فردا، 2026-12-05، از ساعت 15:00 تا 16:00 زمان مطالعه بگذارید";
    const intent = route([{ role: "user", content: text }]);
    const names = selectChatToolNames(intent, text);
    expect(requiredToolForChatTurn(intent, text, names, [])).toBe("get_my_work_calendar");
    const readResult = [{ role: "tool" as const, results: [{ callId: "read-1", name: "get_my_work_calendar", content: JSON.stringify({ items: [] }) }] }];
    expect(requiredToolForChatTurn(intent, text, names, readResult)).toBe("commit_schedule");
    const queuedCommit = [...readResult, { role: "tool" as const, results: [{ callId: "write-1", name: "commit_schedule", content: "Queued for user approval" }] }];
    expect(requiredToolForChatTurn(intent, text, names, queuedCommit)).toBeUndefined();
  });

  it("resolves an existing task across My Work before checking its calendar and committing a block", () => {
    const text = "این تسک رو فردا ساعت ۹ تا ۱۰ توی تقویم بزار";
    const intent = route([{ role: "user", content: text }]);
    const names = selectChatToolNames(intent, text);
    expect(requiredToolForChatTurn(intent, text, names, [])).toBe("list_my_work_tasks");
    const listed = [{ role: "tool" as const, results: [{ callId: "work-list", name: "list_my_work_tasks", content: JSON.stringify({ items: [{ id: "task-1", title: "Study" }] }) }] }];
    expect(requiredToolForChatTurn(intent, text, names, listed)).toBe("get_my_work_calendar");
    const calendar = [...listed, { role: "tool" as const, results: [{ callId: "work-calendar", name: "get_my_work_calendar", content: JSON.stringify({ items: [] }) }] }];
    expect(requiredToolForChatTurn(intent, text, names, calendar)).toBe("commit_schedule");
  });

  it("uses My Work lookup for a personal task request while a team workspace is selected", () => {
    const text = "تسک من را حذف کن";
    const intent = route([{ role: "user", content: text }]);
    const names = selectChatToolNames(intent, text);
    expect(names).toEqual(expect.arrayContaining(["list_my_work_tasks", "delete_task"]));
    expect(requiredToolForChatTurn(intent, text, names, [])).toBe("list_my_work_tasks");
    const oneMatch = [{ role: "tool" as const, results: [{ callId: "work-list", name: "list_my_work_tasks", content: JSON.stringify({ items: [{ id: "task-1", title: "Personal study" }] }) }] }];
    expect(requiredToolForChatTurn(intent, text, names, oneMatch)).toBe("delete_task");
  });

  it("routes task deletion through a read and only forces delete for one exact match", () => {
    const text = "این تسک را حذف کن";
    const intent = route([{ role: "user", content: text }]);
    const names = selectChatToolNames(intent, text);
    expect(names).toEqual(expect.arrayContaining(["list_tasks", "delete_task"]));
    expect(names).not.toContain("update_task");
    expect(requiredToolForChatTurn(intent, text, names, [])).toBe("list_tasks");
    const oneMatch = [{ role: "tool" as const, results: [{ callId: "list-1", name: "list_tasks", content: JSON.stringify({ items: [{ id: "task-1", title: "Study" }] }) }] }];
    expect(requiredToolForChatTurn(intent, text, names, oneMatch)).toBe("delete_task");
    const queuedDelete = [...oneMatch, { role: "tool" as const, results: [{ callId: "delete-1", name: "delete_task", content: "Queued for user approval" }] }];
    expect(requiredToolForChatTurn(intent, text, names, queuedDelete)).toBeUndefined();
    const ambiguous = [{ role: "tool" as const, results: [{ callId: "list-1", name: "list_tasks", content: JSON.stringify({ items: [{ id: "1" }, { id: "2" }] }) }] }];
    expect(requiredToolForChatTurn(intent, text, names, ambiguous)).toBeUndefined();
  });

  it("keeps new task-plus-calendar creation on the single atomic create_task path", () => {
    const text = "بيا تو تقويم براي فردا ساعت 9 شب تا 10 يک تسک با موضوع فيزيک بزار";
    const intent = route([{ role: "user", content: text }]);
    const names = selectChatToolNames(intent, text);
    expect(names).toContain("create_task");
    expect(names).not.toContain("commit_schedule");
    expect(names).not.toContain("update_calendar_block");
    expect(names).not.toContain("delete_calendar_block");
    expect(requiredToolForChatTurn(intent, text, names, [])).toBe("create_task");
  });

  it("routes calendar moves to an update action and never to delete-and-recreate", () => {
    const text = "از تقویم حذفش کن بزارش برای پس فردا خواب";
    const intent = route([{ role: "user", content: text }]);
    const names = selectChatToolNames(intent, text);
    expect(intent).toBe("workspace_change");
    expect(names).toEqual(expect.arrayContaining(["get_my_work_calendar", "update_calendar_block"]));
    expect(names).not.toContain("delete_calendar_block");
    expect(names).not.toContain("commit_schedule");
    expect(names).not.toContain("propose_schedule");
    expect(requiredToolForChatTurn(intent, text, names, [])).toBe("get_my_work_calendar");

    const calendar = [{ role: "tool" as const, results: [{
      callId: "calendar-1",
      name: "get_my_work_calendar",
      content: JSON.stringify({ items: [{ kind: "schedule_block", id: "block-sleep", title: "خواب", startsAt: "2026-12-06T17:30:00.000Z", endsAt: "2026-12-06T18:30:00.000Z" }] }),
    }] }];
    expect(requiredToolForChatTurn(intent, text, names, calendar)).toBe("update_calendar_block");

    const taskWording = "تسک خواب را از تقویم حذف کن و برای پس فردا بزارش";
    const taskIntent = route([{ role: "user", content: taskWording }]);
    const taskNames = selectChatToolNames(taskIntent, taskWording);
    expect(taskNames).toContain("update_calendar_block");
    expect(taskNames).not.toContain("create_task");
    expect(taskNames).not.toContain("propose_reschedule");
    expect(taskNames).not.toContain("commit_schedule");
  });

  it("uses My Work calendar data for personal class and lesson availability questions", () => {
    for (const text of ["What classes do I have next week?", "Which lessons do I have this week?", "کلاس هفته بعدم چه روزیه؟"]) {
      const messages: ChatMessage[] = [{ role: "user", content: text }];
      const intent = route(messages);
      const tools = selectChatToolNames(intent, text);
      expect(intent, text).toBe("workspace_insight");
      expect(tools, text).toContain("get_my_work_calendar");
      expect(tools, text).not.toContain("update_calendar_block");
    }
  });

  it("routes calendar title corrections, including contextual rename follow-ups, through verified reads and approval-gated updates", () => {
    const firstTurn: ChatMessage[] = [{ role: "user", content: "Change the title of my class next week to Music" }];
    const firstIntent = route(firstTurn);
    const firstTools = selectChatToolNames(firstIntent, buildIntentContextText(firstTurn, buildDialogueFrame(firstTurn)));
    expect(firstIntent).toBe("workspace_change");
    expect(firstTools).toContain("get_my_work_calendar");
    expect(firstTools).toContain("update_calendar_block");
    expect(firstTools).not.toContain("commit_schedule");
    expect(requiredToolForChatTurn(firstIntent, "Change the title of my class next week to Music", firstTools, [])).toBe("get_my_work_calendar");

    const followUp: ChatMessage[] = [
      { role: "user", content: "What classes do I have next week?" },
      { role: "assistant", content: "You have Chemistry next Tuesday." },
      { role: "user", content: "Rename it to Music" },
    ];
    const followUpIntent = route(followUp);
    const followUpText = buildIntentContextText(followUp, buildDialogueFrame(followUp));
    const followUpTools = selectChatToolNames(followUpIntent, followUpText);
    expect(followUpIntent).toBe("workspace_change");
    expect(followUpTools).toContain("get_my_work_calendar");
    expect(followUpTools).toContain("update_calendar_block");
    expect(followUpTools).not.toContain("commit_schedule");
  });

  it("routes calendar deletion to a dedicated delete action only when no move is requested", () => {
    const text = "رویداد خواب را از تقویم حذف کن";
    const intent = route([{ role: "user", content: text }]);
    const names = selectChatToolNames(intent, text);
    expect(names).toEqual(expect.arrayContaining(["get_my_work_calendar", "delete_calendar_block"]));
    expect(names).not.toContain("update_calendar_block");
    expect(requiredToolForChatTurn(intent, text, names, [])).toBe("get_my_work_calendar");
    const calendar = [{ role: "tool" as const, results: [{
      callId: "calendar-1",
      name: "get_my_work_calendar",
      content: JSON.stringify({ items: [{ kind: "schedule_block", id: "block-sleep", title: "خواب" }] }),
    }] }];
    expect(requiredToolForChatTurn(intent, text, names, calendar)).toBe("delete_calendar_block");
  });

  it("does not force a calendar mutation when multiple blocks match", () => {
    const text = "از تقویم حذفش کن بزارش برای پس فردا خواب";
    const intent = route([{ role: "user", content: text }]);
    const names = selectChatToolNames(intent, text);
    const calendar = [{ role: "tool" as const, results: [{
      callId: "calendar-1",
      name: "get_my_work_calendar",
      content: JSON.stringify({ items: [
        { kind: "schedule_block", id: "block-1", title: "خواب" },
        { kind: "schedule_block", id: "block-2", title: "خواب" },
      ] }),
    }] }];
    expect(requiredToolForChatTurn(intent, text, names, calendar)).toBeUndefined();
  });

  it("rejects a noon label attached to an incompatible 6–7 clock range but accepts afternoon", () => {
    expect(hasConflictingNoonRange("برای فردا ساعت ۳ تا ۴ ظهر برنامه ناهار بگذار")).toBe(false);
    expect(hasConflictingNoonRange("برای فردا ساعت ۶ تا ۷ تسک بساز\nظهر")).toBe(true);
    expect(hasConflictingNoonRange("برای فردا ساعت ۶ تا ۷ تسک بساز\n۱۲:۰۰ تا ۱۳:۰۰")).toBe(false);
    expect(hasConflictingNoonRange("برای فردا ساعت ۱۸ تا ۱۹ شب")).toBe(false);
    expect(hasConflictingNoonRange("برای فردا ساعت ۶ بعدازظهر تا ۷ بعدازظهر")).toBe(false);
    expect(hasConflictingNoonRange("برای فردا ساعت ۶ بعد از ظهر تا ۷ بعد از ظهر")).toBe(false);
  });


});
