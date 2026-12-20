import { describe, expect, it } from "vitest";
import { isApprovalToolAuthorized, isDraftToolAuthorized } from "../../src/modules/ai/ai-tool-authorization.js";
import { classifySemanticIntent } from "../../src/modules/ai/semantic-intent.js";
import { blocksDraftAuthorization } from "../../src/modules/ai/chat-context-router.js";

describe("AI draft authorization", () => {
  const authorize = (tool: string, text: string, flags: { activeGoalPlanRequest?: boolean; activeGoalScheduleRequest?: boolean } = {}) => isDraftToolAuthorized(tool, {
    intent: classifySemanticIntent(text),
    requestText: text,
    blockedByUserRestriction: blocksDraftAuthorization(text),
    ...flags,
  });

  it("requires a request for the matching draft operation, not merely model tool availability", () => {
    expect(authorize("propose_schedule", "Plan my week")).toBe(true);
    expect(authorize("propose_goal_plan", "Build an OKR plan for next quarter")).toBe(true);
    expect(authorize("propose_reschedule", "Help me catch up on overdue tasks")).toBe(true);
    expect(authorize("propose_schedule", "Build a plan for my goals")).toBe(false);
  });

  it("does not treat read requests or explicit no-write/hypothetical requests as draft authorization", () => {
    expect(authorize("propose_reschedule", "Show my overdue tasks")).toBe(false);
    expect(authorize("propose_schedule", "Do not save a schedule draft; only preview it")).toBe(false);
    expect(authorize("propose_reschedule", "What if I reschedule my overdue tasks?")).toBe(false);
  });

  it("does not authorize approval writes from read intent or a mismatched action", () => {
    const readContext = {
      intent: classifySemanticIntent("Show my tasks"),
      requestText: "Show my tasks",
      blockedByUserRestriction: false,
    };
    expect(isApprovalToolAuthorized("create_task", readContext)).toBe(false);
    expect(isApprovalToolAuthorized("delete_task", {
      intent: classifySemanticIntent("Create a task called Prepare notes"),
      requestText: "Create a task called Prepare notes",
      blockedByUserRestriction: false,
    })).toBe(false);
    expect(isApprovalToolAuthorized("create_task", {
      intent: classifySemanticIntent("Create a task called Prepare notes"),
      requestText: "Create a task called Prepare notes",
      blockedByUserRestriction: false,
    })).toBe(true);
    expect(isApprovalToolAuthorized("commit_schedule", {
      intent: classifySemanticIntent("Schedule study tomorrow from 3 PM to 4 PM"),
      requestText: "Schedule study tomorrow from 3 PM to 4 PM",
      blockedByUserRestriction: false,
    })).toBe(true);
    expect(isApprovalToolAuthorized("commit_schedule", {
      intent: classifySemanticIntent("Plan my week"),
      requestText: "Plan my week",
      blockedByUserRestriction: false,
    })).toBe(false);
  });

  it("authorizes calendar-block changes only for explicit calendar update commands", () => {
    const authorizeCalendarUpdate = (text: string) => isApprovalToolAuthorized("update_calendar_block", {
      intent: classifySemanticIntent(text),
      requestText: text,
      blockedByUserRestriction: false,
    });
    expect(authorizeCalendarUpdate("Move my meeting to tomorrow")).toBe(true);
    expect(authorizeCalendarUpdate("Show my meetings tomorrow")).toBe(false);
    expect(authorizeCalendarUpdate("What if I moved my meeting to tomorrow?")).toBe(false);
  });

  it("uses separately verified active-goal workflow flags without relaxing user restrictions", () => {
    expect(authorize("propose_goal_plan", "continue", { activeGoalPlanRequest: true })).toBe(true);
    expect(authorize("propose_schedule", "continue", { activeGoalScheduleRequest: true })).toBe(true);
    expect(authorize("propose_schedule", "Do not save; only preview", { activeGoalScheduleRequest: true })).toBe(false);
  });
});
