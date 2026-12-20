import { describe, expect, it } from "vitest";
import {
  applyCalendarDayPartClarification,
  containsTimeRange,
  detectCalendarMutationKind,
  extractCalendarBlockTitle,
  extractTaskTitle,
  isExplicitCalendarRequest,
  isTaskCreationCommand,
  normalizeCalendarDayPartAnswer,
  parseCalendarWindow,
  parseDateOnlyDueAt,
} from "../../src/modules/ai/chat-action-planner.js";

describe("deterministic chat action parsing", () => {
  it.each([
    ["بيا تو تقويم براي فردا ساعت 9 شب تا 10 يک تسک با موضوع فيزيک بزار", "فیزیک"],
    ["برای فردا ساعت ۹ تا ۱۰ تسک بزار برای مطالعه", "مطالعه"],
    ["برای فردا ساعت ۶ تا ۷ یک تسک درست کن با موضوع مطالعه درس شیمی ۱", "مطالعه درس شیمی ۱"],
    ["برای فردا یک تسک بساز ساعت ۶ تا ۸ به عنوان فیزیک ۲", "فیزیک ۲"],
    ["برای فردا یک تسک به اسم «فیزیک 4 - تست تقویم» بساز، از ساعت ۶ تا ۸", "فیزیک 4 - تست تقویم"],
    ["یه تسک واسه فردا با اسم فیزیک ۴ بذار", "فیزیک ۴"],
    ["بيا براي فردا ساعت 6 تا 7 عصر برام تسک بزار به عهوان تنيس", "تنیس"],
    ["Create a task to study English and schedule it tomorrow from 3 to 4", "study English"],
    ["Can you set up a task for me to follow up the invoice tomorrow?", "follow up the invoice"],
    ["میشه برام یه تسک بزنی برای فردا پیگیری فاکتور", "پیگیری فاکتور"],
    ["Create a task titled 'Prepare the product demo' for tomorrow at 9 PM", "Prepare the product demo"],
    ["Add task: Buy a notebook", "Buy a notebook"],
  ])("extracts an explicit task title from %s", (text, expected) => {
    expect(extractTaskTitle(text)).toBe(expected);
  });



  it("preserves Persian and Arabic-Indic numerals in task titles", () => {
    expect(extractTaskTitle("برای تاریخ 2026-12-09 از ساعت ۱۵:۰۰ تا ۱۶:۰۰ تسک بساز برای مطالعه درس شیمی ۱"))
      .toBe("مطالعه درس شیمی ۱");
    expect(extractTaskTitle("یک تسک با موضوع فصل شیمی ١ بساز"))
      .toBe("فصل شیمی ١");
  });

  it("extracts meal calendar titles and interprets early-afternoon Persian noon ranges", () => {
    const request = "برای کل این هفته من از ساعت 3 تا 4 ظهر برنامه ناهار بزار";
    expect(isExplicitCalendarRequest(request)).toBe(true);
    expect(extractCalendarBlockTitle(request)).toBe("ناهار");
    const now = new Date("2026-12-13T10:00:00.000Z");
    const parsed = parseCalendarWindow(request, now, "Asia/Tehran", now);
    expect(parsed).toHaveProperty("startsAt");
    if (parsed && "startsAt" in parsed) {
      const local = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Tehran", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
      expect(local.format(parsed.startsAt)).toBe("15:00");
      expect(local.format(parsed.endsAt)).toBe("16:00");
    }
  });

  it("prefers a new title in a same-time follow-up instead of reusing the previous task title", () => {
    const context = "برای فردا ساعت ۹ شب تا ۱۰ یک تسک با موضوع فیزیک بزار\nهمین طور برای پس فردا همین ساعت بزار خواب";
    expect(extractTaskTitle(context)).toBe("خواب");
    const parsed = parseCalendarWindow(context, new Date("2026-12-05T20:00:00.000Z"), "Asia/Tehran");
    expect(parsed).toMatchObject({
      startsAt: new Date("2026-12-07T17:30:00.000Z"),
      endsAt: new Date("2026-12-07T18:30:00.000Z"),
    });
  });

  it("recognizes a new task command even when its title is still missing", () => {
    expect(isTaskCreationCommand("برای فردا ساعت ۶ تا ۷ یک تسک بساز")).toBe(true);
    expect(isTaskCreationCommand("Create a new task for tomorrow")).toBe(true);
    expect(isTaskCreationCommand("Can you set up a task for me to follow up the invoice tomorrow?")).toBe(true);
    expect(isTaskCreationCommand("میشه برام یه تسک بزنی برای فردا پیگیری فاکتور")).toBe(true);
    expect(isTaskCreationCommand("عصر")).toBe(false);
  });

  it("uses a short answer after a title clarification without inventing a title", () => {
    expect(extractTaskTitle("یک تسک برام درست کن\nطراحی دیجیتال")).toBe("طراحی دیجیتال");
    expect(extractTaskTitle("یک تسک برام درست کن\nفردا ساعت ۹ تا ۱۰")).toBeUndefined();
    expect(extractTaskTitle("Create a task for tomorrow")).toBeUndefined();
    expect(extractTaskTitle("Create a task for me.")).toBeUndefined();
    expect(extractTaskTitle("Create a task for myself.")).toBeUndefined();
    expect(extractTaskTitle("Create a task for me to review the contract.")).toBe("review the contract");
    expect(extractTaskTitle("Just tell me which task to tackle first.")).toBeUndefined();
    expect(extractTaskTitle("How do I create a task called Review the contract?")).toBeUndefined();
    expect(isTaskCreationCommand("Just tell me which task to tackle first.")).toBe(false);
    expect(isTaskCreationCommand("How do I create a task called Review the contract?")).toBe(false);
  });

  it("extracts standalone calendar block titles", () => {
    expect(extractCalendarBlockTitle("Put study on my calendar tomorrow from 9 PM to 10 PM")).toBe("study");
    expect(extractCalendarBlockTitle("توی تقویم برای فردا ساعت ۹ تا ۱۰ خواب بزار")).toBe("خواب");
    expect(extractCalendarBlockTitle("برای فردا ساعت ۱۵:۰۰ تا ۱۶:۰۰ زمان مطالعه بگذارید")).toBe("مطالعه");
    expect(extractCalendarBlockTitle("دیپ لرنینگ رو بزار دیگه")).toBe("دیپ لرنینگ");
    expect(extractCalendarBlockTitle("خوبه")).toBeUndefined();
    expect(isExplicitCalendarRequest("برای تاریخ 2026-12-08، از ساعت 15:00 تا 16:00 زمان مطالعه بگذارید")).toBe(true);
  });

  it("keeps the requested Saturday date and parses Persian decimal minutes in a time range", () => {
    const now = new Date("2026-12-18T12:00:00.000Z");
    const input = "عنوان پیشنهادی: مطالعه Deep Learning\nخوبه\nهمین موضوع قبلی\nدیپ لرنینگ رو بزار دیگه\n۹ تا ۱۰.۳۰ شب\nبرای فردا بزارش\nاولا فردا شنبه هست دوما بزارش توي برنامم";
    expect(extractCalendarBlockTitle(input)).toBe("دیپ لرنینگ");
    expect(isExplicitCalendarRequest(input)).toBe(true);
    expect(containsTimeRange(input)).toBe(true);
    const parsed = parseCalendarWindow(input, now, "Europe/Berlin");
    expect(parsed).toMatchObject({
      startsAt: new Date("2026-12-19T20:00:00.000Z"),
      endsAt: new Date("2026-12-19T21:30:00.000Z"),
    });
  });

  it("does not mistake an ISO date for the calendar time range when extracting the block title", () => {
    expect(extractCalendarBlockTitle("برای تاریخ 2026-12-09 از ساعت ۳ تا ۴ زمان مطالعه بگذار")).toBe("مطالعه");
    expect(extractCalendarBlockTitle("برای تاریخ 2026-12-09 از ساعت ۱۵:۰۰ تا ۱۶:۰۰ زمان مطالعه بگذارید")).toBe("مطالعه");
  });

  it("never interprets ISO date separators as a clock range", () => {
    const now = new Date("2026-12-05T20:00:00.000Z");
    expect(containsTimeRange("برای تاریخ 2026-12-09 برنامه مطالعه می‌خواهم")).toBe(false);
    expect(parseCalendarWindow("برای ساعت ۱۵:۰۰ تا ۱۶:۰۰ در تاریخ 2026-12-09", now, "Asia/Tehran")).toMatchObject({
      startsAt: new Date("2026-12-09T11:30:00.000Z"),
      endsAt: new Date("2026-12-09T12:30:00.000Z"),
    });
    expect(applyCalendarDayPartClarification("برای تاریخ 2026-12-09 ساعت ۳ تا ۴", "عصر"))
      .toContain("۳ عصر تا ۴ عصر");
  });

  it("detects a calendar request even when the calendar verb is far from the noun", () => {
    expect(isExplicitCalendarRequest("بيا تو تقويم براي فردا ساعت 9 شب تا 10 يک تسک با موضوع فيزيک بزار")).toBe(true);
    expect(isExplicitCalendarRequest("اولا فردا شنبه هست دوما بزارش توي برنامم")).toBe(true);
    expect(isExplicitCalendarRequest("توی تقویم هم بزارش")).toBe(true);
    expect(isExplicitCalendarRequest("بیا توی برنامم بزارش")).toBe(true);
    expect(isExplicitCalendarRequest("بیا توی برنامه‌م بزارش")).toBe(true);
    expect(isExplicitCalendarRequest("Show my calendar tomorrow")).toBe(false);
    expect(isExplicitCalendarRequest("از تقویم حذفش کن بزارش برای پس فردا")).toBe(false);
    expect(isExplicitCalendarRequest("برای فردا ساعت ۱۵:۰۰ تا ۱۶:۰۰ زمان مطالعه بگذارید")).toBe(true);
  });

  it("applies an explicit day-part answer to the latest ambiguous range", () => {
    const source = "برای فردا ساعت ۳ تا ۴ زمان مطالعه بگذار\nبعدازظهر";
    expect(applyCalendarDayPartClarification(source, "بعدازظهر")).toContain("۳ بعد از ظهر تا ۴ بعد از ظهر");
    expect(applyCalendarDayPartClarification("برای فردا ساعت ۶ تا ۷", "عصر")).toContain("۶ عصر تا ۷ عصر");
    expect(applyCalendarDayPartClarification("فردا ساعت 15:00 تا 16:00", "عصر")).toBe("فردا ساعت 15:00 تا 16:00");
  });

  it("resolves terse, prefixed and common-typo day-part answers for a meeting on the following week", () => {
    expect(normalizeCalendarDayPartAnswer("صبخ")).toBe("صبح");
    expect(normalizeCalendarDayPartAnswer("برای صبح")).toBe("صبح");
    const request = "من شنبه هفته دیگه ساعت 8 تا 10 جلسه دارم بزارش تو برنامم";
    expect(isExplicitCalendarRequest(request)).toBe(true);
    expect(extractCalendarBlockTitle(request)).toBe("جلسه");
    const clarified = applyCalendarDayPartClarification(request, "برای صبح");
    const parsed = parseCalendarWindow(clarified, new Date("2026-12-16T05:12:00.000Z"), "Asia/Tehran");
    expect(parsed).toMatchObject({
      startsAt: new Date("2026-12-26T04:30:00.000Z"),
      endsAt: new Date("2026-12-26T06:30:00.000Z"),
    });
  });

  it("recognizes Persian day-part time ranges", () => {
    expect(containsTimeRange("فردا ساعت ۹ شب تا ۱۰")).toBe(true);
    expect(containsTimeRange("tomorrow from 9 PM to 10")).toBe(true);
    expect(containsTimeRange("فردا ساعت ۱۸:۰۰ تا ۱۹:۰۰")).toBe(true);
    expect(containsTimeRange("فردا ساعت ۹ شب")).toBe(false);
    expect(containsTimeRange("Task title: migrate module 9-10")).toBe(false);
  });

  it("distinguishes calendar moves from calendar deletion", () => {
    expect(detectCalendarMutationKind("از تقویم حذفش کن بزارش برای پس فردا خواب")).toBe("move");
    expect(detectCalendarMutationKind("رویداد خواب را از تقویم حذف کن")).toBe("delete");
    expect(detectCalendarMutationKind("توی تقویم یک تسک برای فردا بساز")).toBeUndefined();
  });

  it("parses Persian night ranges and resolves them in the user's timezone", () => {
    const now = new Date("2026-12-05T20:00:00.000Z");
    const parsed = parseCalendarWindow("برای فردا ساعت 9 شب تا 10 یک تسک با موضوع فیزیک بزار", now, "Asia/Tehran");
    expect(parsed).toMatchObject({
      startsAt: new Date("2026-12-06T17:30:00.000Z"),
      endsAt: new Date("2026-12-06T18:30:00.000Z"),
    });
  });

  it("resolves named Persian and English weekdays to the next matching local date", () => {
    const now = new Date("2026-12-18T18:00:00.000Z"); // Friday evening in Europe/Berlin.
    expect(parseCalendarWindow("شنبه ساعت ۷ تا ۸ شب", now, "Europe/Berlin")).toMatchObject({
      startsAt: new Date("2026-12-19T18:00:00.000Z"),
      endsAt: new Date("2026-12-19T19:00:00.000Z"),
    });
    expect(parseCalendarWindow("Saturday 7 to 8 PM", now, "Europe/Berlin")).toMatchObject({
      startsAt: new Date("2026-12-19T18:00:00.000Z"),
      endsAt: new Date("2026-12-19T19:00:00.000Z"),
    });
  });

  it("parses an afternoon clarification without confusing after-noon with noon", () => {
    const now = new Date("2026-12-05T20:00:00.000Z");
    const clarified = applyCalendarDayPartClarification("برای فردا یک تسک به اسم فیزیک بساز از ساعت ۶ تا ۸", "بعدازظهر");
    expect(clarified).toContain("۶ بعد از ظهر تا ۸ بعد از ظهر");
    expect(parseCalendarWindow(clarified, now, "Asia/Tehran")).toMatchObject({
      startsAt: new Date("2026-12-06T14:30:00.000Z"),
      endsAt: new Date("2026-12-06T16:30:00.000Z"),
    });
  });

  it("does not guess a noon range and uses the latest relative date reference", () => {
    const now = new Date("2026-12-05T20:00:00.000Z");
    const ambiguous = parseCalendarWindow("فردا ساعت ۶ تا ۷ ظهر", now, "Asia/Tehran");
    expect(ambiguous).toMatchObject({ clarification: expect.stringContaining("ظهر") });
    const movedContext = parseCalendarWindow("فردا ساعت 9 شب تا 10؛ پس فردا ساعت 9 شب تا 10", now, "Asia/Tehran");
    expect(movedContext).toMatchObject({
      startsAt: new Date("2026-12-07T17:30:00.000Z"),
      endsAt: new Date("2026-12-07T18:30:00.000Z"),
    });
  });

  it("sets date-only task deadlines at the end of the user's local day", () => {
    const now = new Date("2026-12-05T20:00:00.000Z");
    const due = parseDateOnlyDueAt("برای فردا یک تسک بساز", now, "Asia/Tehran");
    expect(due?.toISOString()).toBe("2026-12-06T20:29:00.000Z");
  });
});
