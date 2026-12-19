import { describe, expect, it } from "vitest";
import { isGroundedActionClarification } from "./action-clarification.js";

describe("grounded action clarifications", () => {
  it("recognizes concrete missing fields in Persian and English", () => {
    expect(isGroundedActionClarification("عنوان برنامه چیست؟", ["title"])).toBe(true);
    expect(isGroundedActionClarification("چه روز و ساعت شروع و پایانی مدنظرت است؟", ["date", "time"])).toBe(true);
    expect(isGroundedActionClarification("Which task should I move?", ["entity"])).toBe(true);
    expect(isGroundedActionClarification("How many weeks should the plan cover?", ["duration"])).toBe(true);
  });

  it("does not treat generic confirmation, offers, or capability refusals as a clarification", () => {
    expect(isGroundedActionClarification("می‌خواهی همین الان همه‌اش را ثبت کنم؟")).toBe(false);
    expect(isGroundedActionClarification("می‌خواهی عنوان برنامه را همین‌طور ثبت کنم؟", ["title"])).toBe(false);
    expect(isGroundedActionClarification("Shall I put it on your calendar?", ["date", "time"])).toBe(false);
    expect(isGroundedActionClarification("من ابزار مستقیمی برای تقویم ندارم.")).toBe(false);
    expect(isGroundedActionClarification("I cannot directly access your calendar.")).toBe(false);
  });

  it("requires the question to match the missing field instead of any question mark", () => {
    expect(isGroundedActionClarification("چه عنوانی برای برنامه انتخاب کنم؟", ["time"])).toBe(false);
    expect(isGroundedActionClarification("Would you like to proceed?")).toBe(false);
  });
});
