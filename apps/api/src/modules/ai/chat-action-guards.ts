import { normalizeDialogueText } from "./dialogue-intelligence.js";
import {
  containsTimeRange,
  extractCalendarBlockTitle,
  extractTaskTitle,
  isExplicitCalendarRequest,
  isTaskCreationCommand,
} from "./chat-action-planner.js";

export type DeterministicChatGuard = "missing_task_title" | "deterministic_task_create" | "deterministic_recurring_routine";

export function isRecurringScheduleRequest(text: string): boolean {
  const value = normalizeDialogueText(text);
  return /(?:\b(?:every\s+day|every\s+night|daily|all\s+(?:of\s+)?this\s+week|throughout\s+this\s+week|each\s+night\s+this\s+week)\b|هر\s*(?:روز|شب)|شب\s*ها|روزانه|هر\s*شب|تمام\s*(?:روزهای|شبهای|شب‌های)\s*این\s*هفته|همه\s*(?:روزهای\s*)?این\s*هفته|کل\s*این\s*هفته|برای\s*(?:همه|کل)\s*این\s*هفته|این\s*هفته\s*هر\s*(?:روز|شب))/iu.test(value);
}

export function isPersonalRecurringActivity(text: string): boolean {
  return /(?:\b(?:study|studying|reading|exercise|workout|focus|deep work|break|habit|routine|breakfast|lunch|dinner|meal|snack)\b|مطالعه|درس\s*خواندن|کتاب.?خوانی|ورزش|تمرین|تمرکز|استراحت|کار\s*عمیق|روتین|عادت|ناهار|صبحانه|شام|میان.?وعده|وعده\s*غذایی)/iu.test(normalizeDialogueText(text));
}

/** The same production predicate is used by chat execution and benchmark guards. */
export function isDeterministicRecurringRoutineRequest(text: string): boolean {
  return isRecurringScheduleRequest(text)
    && isPersonalRecurringActivity(text)
    && (isTaskCreationCommand(text) || isExplicitCalendarRequest(text));
}

export function shouldPrepareTaskCreationDeterministically(input: {
  blocksUnconfirmedWrite: boolean;
  hasPendingTaskAction: boolean;
  taskAssignmentNeedsVerifiedMember: boolean;
  taskAssignmentMissingTitle: boolean;
  createTaskToolAvailable: boolean;
  isTaskTitleClarification: boolean;
  /** The current turn asks to delete/cancel work; a create proposal would be wrong. */
  latestTurnDeletes?: boolean;
  /**
   * In an English "task called X" frame, X is a name. When X itself starts with
   * an imperative verb ("Prepare release checklist") the sentence is ambiguous —
   * it reads as a command too — so the deterministic path defers to the model
   * instead of inventing a task from the phrase.
   */
  titledNameLooksLikeCommand?: boolean;
}): boolean {
  return !input.latestTurnDeletes
    && !input.titledNameLooksLikeCommand
    && !input.blocksUnconfirmedWrite
    && !input.hasPendingTaskAction
    && (!input.taskAssignmentNeedsVerifiedMember || input.taskAssignmentMissingTitle)
    && (input.createTaskToolAvailable || input.isTaskTitleClarification);
}

/**
 * True when the user typed an English "task called/named/titled X" frame and X
 * begins with an imperative verb, which makes the sentence ambiguous.
 */
export function titledNameReadsAsCommand(text: string): boolean {
  const frame = normalizeDialogueText(text).match(/\btasks?\s+(?:called|named|titled)\s+(.+)$/iu);
  const title = frame?.[1]?.trim();
  if (!title) return false;
  return /^(?:prepare|create|add|make|update|edit|change|move|delete|remove|schedule|plan|book|put|place|send|write|draft|review|fix|build|set)\b/iu.test(title);
}

export function evaluateDeterministicChatGuard(
  guard: DeterministicChatGuard,
  text: string,
): { passed: boolean; action: "create_task" | "create_routine" | "clarify_task_title"; reason: string } {
  if (guard === "missing_task_title") {
    const passed = isTaskCreationCommand(text) && !extractTaskTitle(text);
    return { passed, action: "clarify_task_title", reason: passed ? "required_task_title_missing" : "task_title_guard_mismatch" };
  }
  if (guard === "deterministic_task_create") {
    const passed = isTaskCreationCommand(text) && Boolean(extractTaskTitle(text));
    return { passed, action: "create_task", reason: passed ? "explicit_task_title_grounded" : "task_create_guard_mismatch" };
  }
  const title = extractTaskTitle(text) ?? extractCalendarBlockTitle(text);
  const passed = isDeterministicRecurringRoutineRequest(text) && Boolean(title) && containsTimeRange(text);
  return { passed, action: "create_routine", reason: passed ? "recurring_activity_and_time_grounded" : "recurring_routine_guard_mismatch" };
}
