import { describe, expect, it } from "vitest";
import {
  createGoalContext,
  extractDailyCapacityMinutes,
  extractGoalDuration,
  extractLearningObjective,
  extractSkillLevel,
  goalContextFromPlanDraft,
  isGoalExecutionRequest,
  isGoalPlanningFollowUp,
  isLearningPlanRequest,
  parsePersistedGoals,
  resolveActiveGoalReference,
  updateGoalDailyCapacity,
  updateGoalDuration,
} from "../../src/modules/ai/goal-context.js";

const now = new Date("2026-12-16T12:00:00.000Z");

describe("persistent active goal context", () => {
  it("extracts a two-month ML/DL goal without inventing the user's skill level", () => {
    const text = "I want to learn the fundamentals of Machine Learning and Deep Learning over the next two months. Tell me what to do and how to organize my learning.";
    const goal = createGoalContext({ text, now, conversationId: "conversation-a" });
    expect(goal).toMatchObject({ planWeeks: 8, targetDurationDays: 60, currentSkillLevel: null, sourceConversationId: "conversation-a" });
    expect(goal?.subject).toMatch(/Machine Learning and Deep Learning/i);
    expect(isLearningPlanRequest(text)).toBe(true);
  });

  it("parses explicit duration and daily capacity in Persian and English", () => {
    expect(extractGoalDuration("eight weeks")).toEqual({ durationDays: 56, planWeeks: 8 });
    expect(extractGoalDuration("دو ماه")).toEqual({ durationDays: 60, planWeeks: 8 });
    expect(extractDailyCapacityMinutes("I have two hours available every day.")).toBe(120);
    expect(extractDailyCapacityMinutes("روزانه دو ساعت وقت دارم")).toBe(120);
    expect(extractDailyCapacityMinutes("1 ساعت هر روز")).toBe(60);
    expect(extractLearningObjective("می‌خواهم یادگیری مبانی یادگیری عمیق را در هشت هفته انجام بدهم")?.planWeeks).toBe(8);
  });

  it("updates only user-supported goal constraints and invalidates outdated plans", () => {
    const goal = createGoalContext({ text: "I want to learn Deep Learning.", now })!;
    const updatedDuration = updateGoalDuration({ ...goal, plan: { title: "old" }, planDraftId: "draft-old", planStatus: "draft" }, "eight weeks", now);
    const updatedCapacity = updateGoalDailyCapacity(updatedDuration, "I have two hours available every day.", now);
    expect(updatedCapacity).toMatchObject({ targetDurationDays: 56, planWeeks: 8, availableDailyMinutes: 120, plan: null, planStatus: "not_generated" });
    expect(updatedCapacity.provenance.duration?.source).toBe("user");
    expect(updatedCapacity.provenance.availableDailyMinutes?.source).toBe("user");
  });

  it("parses Persian season deadlines such as «تا آخر تابستان»", () => {
    expect(extractGoalDuration("یادگیری زبان انگلیسی تا آخر تابستان", new Date("2026-06-01T00:00:00Z")))
      .toEqual({ durationDays: 113, planWeeks: 17 });
    expect(extractGoalDuration("end of summer", new Date("2026-06-01T00:00:00Z"))?.durationDays).toBe(113);
    const goal = createGoalContext({ text: "یادگیری زبان انگلیسی تا آخر تابستان", now: new Date("2026-06-01T00:00:00Z") })!;
    expect(goal.targetDurationDays).toBe(113);
    expect(goal.targetDate?.slice(0, 10)).toBe("2026-09-22");
  });

  it("recognizes colloquial possessive planning follow-ups («برنامم رو بچینی»)", () => {
    expect(isGoalPlanningFollowUp("ميخواهم برنامم رو بچيني و توي تقويم باشه")).toBe(true);
    expect(isGoalPlanningFollowUp("برنامه‌ام را بساز")).toBe(true);
    expect(isGoalPlanningFollowUp("بچین برنامم رو")).toBe(true);
    expect(isGoalPlanningFollowUp("برنامه رو بچین")).toBe(true);
    const goal = createGoalContext({ text: "یادگیری زبان انگلیسی تا آخر تابستان", now })!;
    expect(resolveActiveGoalReference([goal], "ميخواهم برنامم رو بچيني و توي تقويم باشه").goal?.id).toBe(goal.id);
  });

  it("extracts one-word skill-level answers into the active-goal chain", () => {
    expect(extractSkillLevel("مبتدي")).toBe("مبتدی");
    expect(extractSkillLevel("I am a beginner")).toBe("beginner");
    expect(extractSkillLevel("برنامم رو بچین")).toBeNull();
    const goal = createGoalContext({ text: "یادگیری زبان انگلیسی تا آخر تابستان", now })!;
    expect(resolveActiveGoalReference([goal], "مبتدي").goal?.id).toBe(goal.id);
  });

  it("resolves specific subjects and clarifies generic references across several goals", () => {
    const ml = createGoalContext({ text: "I want to learn Machine Learning over eight weeks.", now })!;
    const spanish = createGoalContext({ text: "I want to learn Spanish over eight weeks.", now })!;
    expect(isGoalPlanningFollowUp("Let's make a plan for me.")).toBe(true);
    expect(isGoalExecutionRequest("Now create tasks for me and put them into my schedule.")).toBe(true);
    expect(resolveActiveGoalReference([ml], "Let's make a plan for me.").goal?.id).toBe(ml.id);
    expect(resolveActiveGoalReference([ml, spanish], "Let's make a plan for me.")).toEqual({ goal: null, ambiguous: true });
    expect(resolveActiveGoalReference([ml, spanish], "The same thing, Deep Learning.").goal?.id).toBe(ml.id);
  });

  it("restores applied plan task and schedule metadata from the existing draft record", () => {
    const restored = goalContextFromPlanDraft({
      id: "draft-1", status: "applied", goalId: "goal-1", createdAt: now,
      input: {
        goal: "I want to learn Machine Learning over eight weeks.", workspaceId: "workspace-1",
        goalContextId: "goal-context-1", milestoneWeeks: 8, associatedTasks: ["task-1", "task-2"],
        scheduleProposalId: "proposal-1", associatedCalendarEvents: ["event-1"],
        schedulingStatus: "scheduled", userApprovalStatus: "approved",
      },
      plan: { title: "Eight week plan", milestones: Array.from({ length: 8 }, (_, index) => ({ week: index + 1 })) },
    });
    expect(restored).toMatchObject({
      id: "goal-context-1", appliedGoalId: "goal-1", planStatus: "applied",
      associatedTasks: ["task-1", "task-2"], scheduleProposalId: "proposal-1",
      associatedCalendarEvents: ["event-1"], schedulingStatus: "scheduled", userApprovalStatus: "approved",
    });
  });

  it("bounds malformed persisted context and provenance values", () => {
    const goal = createGoalContext({ text: "I want to learn Deep Learning over eight weeks.", now })!;
    const [restored] = parsePersistedGoals([{
      ...goal,
      availableDailyMinutes: 99_999,
      confidence: 4,
      provenance: { description: { source: "user", evidence: "grounded", confidence: 1.5, updatedAt: now.toISOString() } },
    }]);
    expect(restored).toMatchObject({ availableDailyMinutes: 1440, confidence: 1 });
    expect(restored?.provenance.description?.confidence).toBe(1);
    expect(parsePersistedGoals([{ id: "invalid", title: "not a goal" }])).toEqual([]);
  });
});
