import { describe, expect, it } from "vitest";
import { parseCalendarScheduleEvents } from "../../src/modules/ai/chat-calendar-schedule.js";

describe("parseCalendarScheduleEvents", () => {
  it("keeps distinct Persian event titles and resolves both time ranges to the named weekday", () => {
    const now = new Date("2026-12-18T18:00:00.000Z");
    const result = parseCalendarScheduleEvents(
      "من شنبه ساعت 7 تا 8 شب کلاس شنا دارم بعدشم ساعت 10 تا 11 شب دارم با دوستام میرم بیرون بیا توی برنامم بزارش",
      now,
      "Europe/Berlin",
    );

    expect(result).toMatchObject({
      events: [
        { title: "کلاس شنا", startsAt: new Date("2026-12-19T18:00:00.000Z"), endsAt: new Date("2026-12-19T19:00:00.000Z") },
        { title: "با دوستام میرم بیرون", startsAt: new Date("2026-12-19T21:00:00.000Z"), endsAt: new Date("2026-12-19T22:00:00.000Z") },
      ],
    });
  });

  it("does not guess event titles or silently accept a missing date", () => {
    expect(parseCalendarScheduleEvents(
      "شنبه ساعت 7 تا 8 شب دارم بعدشم ساعت 10 تا 11 شب دارم بزارش توی برنامم",
      new Date("2026-12-18T18:00:00.000Z"),
      "Europe/Berlin",
    )).toMatchObject({ clarification: expect.stringContaining("عنوان") });
  });
});
