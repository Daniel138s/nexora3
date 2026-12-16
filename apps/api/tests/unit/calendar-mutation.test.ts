import { describe, expect, it } from "vitest";
import { inferCalendarMutationTargetDate } from "../../src/modules/ai/calendar-mutation.js";

const now = new Date("2026-12-05T18:00:00.000Z");

describe("calendar mutation target date", () => {
  it("resolves a current-turn Persian day-after-tomorrow move in the user's timezone", () => {
    expect(inferCalendarMutationTargetDate({
      contextText: "رویداد خواب برای فردا ساعت ۹ تا ۱۰ ساخته شده. از تقویم حذفش کن بزارش برای پس فردا",
      lastUserText: "از تقویم حذفش کن بزارش برای پس فردا",
      now,
      timezone: "Asia/Tehran",
      affirmativeReply: false,
    })).toBe("2026-12-07");
  });

  it("recovers the target date when the user confirms a prior move clarification", () => {
    expect(inferCalendarMutationTargetDate({
      contextText: "برای فردا ساعت ۹ شب رویداد خواب بساز. از تقویم حذفش کن بزارش برای پس فردا",
      lastUserText: "اره",
      now,
      timezone: "Asia/Tehran",
      affirmativeReply: true,
    })).toBe("2026-12-07");
  });

  it("does not reuse an unrelated event-creation date from context", () => {
    expect(inferCalendarMutationTargetDate({
      contextText: "رویداد خواب برای فردا ساعت ۹ تا ۱۰ ساخته شده",
      lastUserText: "اره",
      modelTargetDay: "day_after_tomorrow",
      now,
      timezone: "Asia/Tehran",
      affirmativeReply: true,
    })).toBe("2026-12-07");
  });

  it("uses an explicit target date in the current request instead of the old event date", () => {
    expect(inferCalendarMutationTargetDate({
      contextText: "رویداد خواب برای 2026-12-06 ساخته شده. Move it to 2026-12-10",
      lastUserText: "Move it to 2026-12-10",
      now,
      timezone: "Asia/Tehran",
      affirmativeReply: false,
    })).toBe("2026-12-10");
  });

  it("preserves a model-resolved date for non-relative wording such as next Monday", () => {
    expect(inferCalendarMutationTargetDate({
      contextText: "Move the sleep event to next Monday",
      lastUserText: "Move the sleep event to next Monday",
      modelTargetDate: "2026-12-14",
      now,
      timezone: "Asia/Tehran",
      affirmativeReply: false,
    })).toBe("2026-12-14");
  });

  it("does not invent a target date when neither the user nor model supplied one", () => {
    expect(inferCalendarMutationTargetDate({
      contextText: "رویداد خواب را جابه‌جا کن",
      lastUserText: "رویداد خواب را جابه‌جا کن",
      now,
      timezone: "Asia/Tehran",
      affirmativeReply: false,
    })).toBeUndefined();
  });
});
