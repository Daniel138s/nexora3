import { describe, expect, it } from "vitest";
import { classifySemanticIntent } from "../../src/modules/ai/semantic-intent.js";

describe("semantic intent analysis", () => {
  it.each([
    ["Create a task called Prepare launch brief", "workspace_change", "task", "create", "write"],
    ["یه تسک برای نوشتن گزارش فروش بساز", "workspace_change", "task", "create", "write"],
    ["یک تسک برام درست کن", "workspace_change", "task", "create", "write"],
    ["برام برای امروز ساعت ۹ تا ۱۰ تسک بزار برای مطالعه", "workspace_change", "task", "create", "write"],
    ["برای فردا از ساعت ۱۵ تا ۱۶ زمان مطالعه بگذارید", "workspace_change", "calendar", "schedule", "write"],
    ["Schedule study tomorrow from 3 PM to 4 PM", "workspace_change", "calendar", "schedule", "write"],
    ["Create a team meeting tomorrow from 3 PM to 4 PM", "workspace_change", "calendar", "create", "write"],
    ["Show my overdue tasks", "workspace_insight", "task", "inspect", "read"],
    ["کارهای عقب افتاده من رو نشون بده", "workspace_insight", "task", "inspect", "read"],
    ["کارهای انجام نشده رو دوباره برنامه ریزی کن", "workspace_change", "task", "reschedule", "write"],
    ["Help me catch up on overdue tasks", "workspace_change", "task", "reschedule", "write"],
    ["برای هدف سه ماهه ام برنامه اجرایی بساز", "planning", "goal", "plan", "planning"],
    ["Build an OKR plan for the next quarter", "planning", "goal", "plan", "planning"],
    ["Analyze team capacity for next week", "workspace_insight", "team", "analyze", "read"],
    ["ظرفیت اعضای تیم رو تحلیل کن", "workspace_insight", "team", "analyze", "read"],
    ["When will my project finish?", "workspace_insight", "project", "inspect", "read"],
    ["پروژه من کی تموم میشه؟", "workspace_insight", "project", "inspect", "read"],
    ["How do I create a task in NEXORA?", "general_assistance", "task", "explain", "read"],
    ["چطور توی تقویم زمان مطالعه ثبت کنم؟", "general_assistance", "calendar", "explain", "read"],
  ] as const)("classifies %s", (text, route, domain, action, operation) => {
    const result = classifySemanticIntent(text);
    expect(result.route).toBe(route);
    expect(result.domain).toBe(domain);
    expect(result.action).toBe(action);
    expect(result.operation).toBe(operation);
  });

  it("recognizes a Persian calendar move as rescheduling rather than deletion", () => {
    const result = classifySemanticIntent("از تقویم حذفش کن بزارش برای پس فردا خواب");
    expect(result.route).toBe("workspace_change");
    expect(result.domain).toBe("calendar");
    expect(result.action).toBe("reschedule");
    expect(result.operation).toBe("write");
  });

  it("flags incomplete task creation for clarification rather than inventing a title", () => {
    const result = classifySemanticIntent("یه تسک برام بساز");
    expect(result.explicitMutation).toBe(true);
    expect(result.requiresClarification).toBe(true);
  });

  it("detects a mixed mission that creates a task and schedules time", () => {
    const result = classifySemanticIntent("Create a task to study English and schedule it tomorrow from 3 to 4");
    expect(result.domains).toEqual(expect.arrayContaining(["task", "calendar"]));
    expect(result.domain).toBe("mixed");
    expect(result.operation).toBe("mixed");
    expect(result.explicitMutation).toBe(true);
  });

  it("requires a title before a mixed task-and-calendar mission can proceed", () => {
    const result = classifySemanticIntent("Create a task and schedule it tomorrow");
    expect(result.operation).toBe("mixed");
    expect(result.requiresClarification).toBe(true);
  });

  it("does not treat a plain status question as a rescheduling request", () => {
    expect(classifySemanticIntent("Show overdue tasks").action).toBe("inspect");
  });

  it("does not treat a how-to question as authorization to write", () => {
    const result = classifySemanticIntent("How can I add a meeting to the calendar?");
    expect(result.route).toBe("general_assistance");
    expect(result.explicitMutation).toBe(false);
    expect(result.instructional).toBe(true);
  });

  it("normalizes Persian and Arabic numerals and detects time references", () => {
    const result = classifySemanticIntent("برای فردا ساعت ۱۵ تا ۱۶ زمان مطالعه بگذار");
    expect(result.hasTemporalReference).toBe(true);
    expect(result.confidence).toBeGreaterThanOrEqual(0.7);
  });
});
