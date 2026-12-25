import { describe, expect, it } from "vitest";
import {
  evaluateDeterministicChatGuard,
  isDeterministicRecurringRoutineRequest,
  shouldPrepareTaskCreationDeterministically,
} from "../../src/modules/ai/chat-action-guards.js";

describe("deterministic chat action guards", () => {
  it("recognizes a fully specified Persian task creation", () => {
    expect(evaluateDeterministicChatGuard(
      "deterministic_task_create",
      "یه کار برام درست کن با عنوان مطالعه ریاضی",
    )).toMatchObject({ passed: true, action: "create_task" });
  });

  it("recognizes missing task titles without treating generic pronouns as titles", () => {
    expect(evaluateDeterministicChatGuard("missing_task_title", "Create a task for me."))
      .toMatchObject({ passed: true, action: "clarify_task_title" });
  });

  it("routes recurring personal study through the deterministic routine path", () => {
    const request = "برای همه این هفته یک تسک بزار به عنوان مطالعه ساعت ۱۰ تا ۱۱ شب";
    expect(isDeterministicRecurringRoutineRequest(request)).toBe(true);
    expect(evaluateDeterministicChatGuard("deterministic_recurring_routine", request))
      .toMatchObject({ passed: true, action: "create_routine" });
  });

  it("routes recurring meals through the deterministic routine path", () => {
    const request = "برای کل این هفته من از ساعت 3 تا 4 ظهر برنامه ناهار بزار";
    expect(isDeterministicRecurringRoutineRequest(request)).toBe(true);
    expect(evaluateDeterministicChatGuard("deterministic_recurring_routine", request))
      .toMatchObject({ passed: true, action: "create_routine" });
  });

  it("does not bypass model understanding for assigned tasks with a grounded title", () => {
    expect(shouldPrepareTaskCreationDeterministically({
      blocksUnconfirmedWrite: false,
      hasPendingTaskAction: false,
      taskAssignmentNeedsVerifiedMember: true,
      taskAssignmentMissingTitle: false,
      createTaskToolAvailable: true,
      isTaskTitleClarification: false,
      isTaskCreationTurn: true,
    })).toBe(false);
  });

  it("asks for the title before attempting member resolution when it is missing", () => {
    expect(shouldPrepareTaskCreationDeterministically({
      blocksUnconfirmedWrite: false,
      hasPendingTaskAction: false,
      taskAssignmentNeedsVerifiedMember: true,
      taskAssignmentMissingTitle: true,
      createTaskToolAvailable: true,
      isTaskTitleClarification: false,
      isTaskCreationTurn: true,
    })).toBe(true);

    // Agent-first (v18.91): availability in the full catalog must not hijack
    // goal/reminder/draft turns into deterministic task creation.
    expect(shouldPrepareTaskCreationDeterministically({
      blocksUnconfirmedWrite: false,
      hasPendingTaskAction: false,
      taskAssignmentNeedsVerifiedMember: false,
      taskAssignmentMissingTitle: false,
      createTaskToolAvailable: true,
      isTaskTitleClarification: false,
      isTaskCreationTurn: false,
    })).toBe(false);
  });
});
