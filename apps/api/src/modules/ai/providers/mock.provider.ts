import { randomUUID } from "node:crypto";
import { AppError } from "../../../common/errors/app-error.js";
import type {
  AiProvider,
  ConverseRequest,
  ConverseResult,
  StructuredRequest,
  StructuredResult,
} from "../provider.js";

/**
 * Deterministic provider for local development and tests. It needs no API
 * key and never calls the network. It must not be used in production.
 */
export class MockProvider implements AiProvider {
  readonly name = "mock";

  async generateStructured(request: StructuredRequest): Promise<StructuredResult> {
    const context = (request.context ?? {}) as Record<string, unknown>;

    switch (request.name) {
      case "clarify_goal":
        return { value: {
          questions: [
            { id: "q1", question: "What is your current level or starting point?", why: "To pick a realistic first milestone." },
            { id: "q2", question: "How many hours per week can you reliably spend?", why: "To size the plan to your real capacity." },
            { id: "q3", question: "What would count as success for you?", why: "To define a measurable finish line." },
          ],
        } };
      case "goal_plan":
        return { value: buildGoalPlan(context, request.prompt) };
      case "replan":
        return { value: buildReplan(context) };
      case "understand_conversation":
        return { value: {
          turnKind: "casual",
          route: "general_assistance",
          domains: [],
          action: "unknown",
          operation: "unknown",
          confidence: 0.9,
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
        } };
      default:
        throw new AppError(`Mock provider cannot produce "${request.name}"`, 502, { code: "AI_BAD_RESPONSE" });
    }
  }

  async converse(request: ConverseRequest): Promise<ConverseResult> {
    const last = request.messages[request.messages.length - 1];

    if (last?.role === "tool") {
      const queued = last.results.some((r) => r.content.includes("approval"));
      return {
        text: queued
          ? "I prepared that change. Please review and approve it."
          : "Here is what I found.",
        toolCalls: [],
      };
    }

    // Honor a forced tool choice exactly like a real provider honoring the
    // tool_choice parameter; the gateway rejects text-only replies here.
    if (request.toolChoice && request.tools.some((tool) => tool.name === request.toolChoice!.name)) {
      return { text: "", toolCalls: [{ id: randomUUID(), name: request.toolChoice.name, input: {} }] };
    }

    // Without tool schemas (e.g. server-side prefetched read-only requests) the model can only answer.
    if (request.tools.length === 0 && /list tasks|schedule|calendar|plan my day|available time|progress|goal|milestone|next steps|focus|task|workload|overdue|priorit/i.test(last?.role === "user" ? last.text : "")) {
      return { text: "Here is what I found.", toolCalls: [] };
    }

    const text = last?.role === "user" ? last.text.toLowerCase() : "";
    if (text.includes("list tasks") || text.includes("my tasks")) {
      const availableTools = new Set(request.tools.map((tool) => tool.name));
      const toolName = availableTools.has("list_my_work_tasks") ? "list_my_work_tasks" : "list_tasks";
      return { text: "", toolCalls: [{ id: randomUUID(), name: toolName, input: {} }] };
    }
    const add = /^add task:\s*(.+)$/i.exec(last?.role === "user" ? last.text.trim() : "");
    if (add?.[1]) {
      return {
        text: "",
        toolCalls: [{ id: randomUUID(), name: "create_task", input: { title: add[1].trim() } }],
      };
    }
    const goalPlan = /(?:plan|create)\s+(?:a\s+)?goal\s*:?\s*(.+?)\s+(?:by|deadline\s*:?|due\s+on)\s+(\d{4}-\d{2}-\d{2})/i.exec(last?.role === "user" ? last.text.trim() : "");
    if (goalPlan && request.tools.some((tool) => tool.name === "propose_goal_plan")) {
      return { text: "", toolCalls: [{ id: randomUUID(), name: "propose_goal_plan", input: { goal: goalPlan[1]!.trim(), deadline: goalPlan[2] } }] };
    }
    if (/schedule|calendar|plan my day|available time/i.test(text)) {
      return { text: "", toolCalls: [{ id: randomUUID(), name: "propose_schedule", input: { horizonDays: 7 } }] };
    }
    if (/progress|goal|milestone|next steps|focus/i.test(text)) {
      return { text: "", toolCalls: [{ id: randomUUID(), name: "get_progress", input: {} }] };
    }
    if (/task|workload|overdue|priority|prioriti[sz]e/i.test(text)) {
      return { text: "", toolCalls: [{ id: randomUUID(), name: "list_tasks", input: { limit: 20 } }] };
    }
    return { text: "I am running in local mock mode. Try asking me to review your workload, inspect goal progress, suggest a schedule, or create a task. A real provider is needed for open-ended mission reasoning.", toolCalls: [] };
  }
}

function dayNumber(isoDate: string): number {
  return Math.floor(Date.parse(`${isoDate}T00:00:00Z`) / 86_400_000);
}

function fromDayNumber(day: number): string {
  return new Date(day * 86_400_000).toISOString().slice(0, 10);
}

function buildGoalPlan(context: Record<string, unknown>, prompt = "") {
  const goalText = String(context.goalText ?? "Goal").slice(0, 80);
  const today = String(context.today);
  const deadline = String(context.deadline);
  const span = Math.max(3, dayNumber(deadline) - dayNumber(today));
  // The draft service asks for an exact weekly-milestone count in the prompt;
  // mirror it so validated drafts succeed offline.
  const requestedWeeks = Number(/exactly (\d+) consecutive weekly milestones/.exec(prompt)?.[1] ?? 0);
  const milestoneCount = requestedWeeks >= 1 && requestedWeeks <= 12 ? requestedWeeks : 3;
  const stageNames = ["Foundations", "Practice", "Mastery"];
  const names = Array.from({ length: milestoneCount }, (_, i) => milestoneCount === 3 ? stageNames[i]! : `Stage ${i + 1}`);
  const estimates = [45, 60, 90];

  return {
    title: goalText,
    successCriteria: `You can demonstrate: ${goalText}`,
    deadline,
    assumptions: ["Plan drafted by the offline mock provider.", "Availability matches your saved preferences."],
    uncertainties: ["Your starting level is unknown."],
    keyResults: [{ title: "Complete the defined outcome", description: "Track measurable completion against the agreed success criteria.", unit: "%", direction: "increase", startValue: 0, currentValue: 0, targetValue: 100, weight: 1 }],
    milestones: names.map((name, i) => {
      const due = i === names.length - 1 ? deadline : fromDayNumber(dayNumber(today) + Math.round((span * (i + 1)) / names.length));
      return {
        title: `${name}`,
        description: `Stage ${i + 1} of ${names.length}`,
        dueDate: due,
        tasks: estimates.map((minutes, j) => ({
          title: `${name}: step ${j + 1}`,
          estimatedMinutes: minutes,
          priority: j === 0 ? "high" : "medium",
          ...(j === estimates.length - 1 ? { dueDate: due } : {}),
        })),
      };
    }),
  };
}

function buildReplan(context: Record<string, unknown>) {
  const today = String(context.today);
  const deadline = String(context.deadline);
  const tasks = (context.tasks as { id: string; title: string }[] | undefined) ?? [];
  const span = Math.max(1, dayNumber(deadline) - dayNumber(today));

  return {
    summary: "Remaining tasks were spread evenly between today and the deadline.",
    assumptions: ["Remaining effort is unchanged."],
    adjustments: tasks.map((task, i) => ({
      taskId: task.id,
      newDueDate: fromDayNumber(dayNumber(today) + Math.max(1, Math.round((span * (i + 1)) / tasks.length))),
      reason: "Evenly redistributed over the remaining time.",
    })),
  };
}
