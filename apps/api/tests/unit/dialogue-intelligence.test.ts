import { describe, expect, it } from "vitest";
import { buildDialogueFrame, isInstructionalQuestion } from "../../src/modules/ai/dialogue-intelligence.js";

describe("dialogue intelligence", () => {
  it("recognizes a short Persian confirmation as a contextual reply", () => {
    const frame = buildDialogueFrame([
      { role: "user", content: "برای فردا یک برنامه سبک پیشنهاد بده." },
      { role: "assistant", content: "می‌خواهی برنامه را از ساعت ۹ شروع کنیم؟" },
      { role: "user", content: "آره" },
    ]);

    expect(frame.turnKind).toBe("confirmation");
    expect(frame.intentHint).toBe("follow_up");
    expect(frame.actionRisk).toBe("may_change_data");
    expect(frame.assistantAskedQuestion).toBe(true);
    expect(frame.referencesPreviousContext).toBe(true);
    expect(frame.requiresContextResolution).toBe(true);
    expect(frame.actionRisk).toBe("may_change_data");
  });

  it("keeps a short answer attached when a clarification question is followed by an explanation", () => {
    const frame = buildDialogueFrame([
      { role: "user", content: "برای فردا ساعت ۱۷ تا ۱۸ یک تسک با موضوع شیمی ۱۳ بساز" },
      { role: "assistant", content: "زمان فعلی تسک مشخص است. زمان جدید را برای چه روز و چه ساعتی می‌خواهی؟ ساعت شروع و پایان را بگو؛ اگر روزی مشخص نکنی، تاریخ فعلی حفظ می‌شود." },
      { role: "user", content: "۱۹ تا ۲۱" },
    ]);

    expect(frame.assistantAskedQuestion).toBe(true);
    expect(frame.turnKind).toBe("short_reply");
    expect(frame.referencesPreviousContext).toBe(true);
  });

  it("recognizes corrections and makes the latest statement authoritative", () => {
    const frame = buildDialogueFrame([
      { role: "user", content: "جلسه را سه‌شنبه بگذار." },
      { role: "assistant", content: "سه‌شنبه را در نظر می‌گیرم." },
      { role: "user", content: "نه، منظورم چهارشنبه بود." },
    ]);

    expect(frame.turnKind).toBe("correction");
    expect(frame.referencesPreviousContext).toBe(true);
    expect(frame.requiresContextResolution).toBe(true);
  });

  it("recognizes a short negative title correction without requiring a full sentence", () => {
    const frame = buildDialogueFrame([
      { role: "user", content: "یک تسک برام بساز" },
      { role: "assistant", content: "عنوان تسک چی باشه؟" },
      { role: "user", content: "نه، فیزیک ۴" },
    ]);
    expect(frame.turnKind).toBe("correction");
    expect(frame.referencesPreviousContext).toBe(true);
  });

  it("recognizes Persian referential follow-ups", () => {
    const frame = buildDialogueFrame([
      { role: "user", content: "دو روش برای شروع مطالعه پیشنهاد بده." },
      { role: "assistant", content: "روش اول مرور کوتاه و روش دوم حل تمرین است." },
      { role: "user", content: "دومی رو بیشتر توضیح بده" },
    ]);

    expect(frame.turnKind).toBe("continuation");
    expect(frame.referencesPreviousContext).toBe(true);
    expect(frame.referenceCues).toContain("ordinal_reference");
  });

  it("does not carry an explicit new topic into the previous subject", () => {
    const frame = buildDialogueFrame([
      { role: "user", content: "برای امتحان شبکه کمکم کن." },
      { role: "assistant", content: "از کدام فصل شروع کنیم؟" },
      { role: "user", content: "موضوع جدید: می‌خواهم درباره طراحی سایت صحبت کنیم." },
    ]);

    expect(frame.turnKind).toBe("new_topic");
    expect(frame.intentHint).toBe("general_assistance");
    expect(frame.referencesPreviousContext).toBe(false);
  });

  it("uses the immediately preceding question to interpret short replies", () => {
    const frame = buildDialogueFrame([
      { role: "user", content: "می‌خواهم عادت مطالعه بسازم." },
      { role: "assistant", content: "روزانه چقدر زمان داری؟" },
      { role: "user", content: "حدود نیم ساعت" },
    ]);

    expect(frame.turnKind).toBe("short_reply");
    expect(frame.requiresContextResolution).toBe(true);
  });

  it("keeps independent requests independent", () => {
    const frame = buildDialogueFrame([
      { role: "user", content: "برای امروز برنامه بده." },
      { role: "assistant", content: "حتماً. چه کارهایی در اولویت هستند؟" },
      { role: "user", content: "چطور PostgreSQL را روی ویندوز نصب کنم؟" },
    ]);

    expect(frame.turnKind).toBe("standalone_request");
    expect(frame.intentHint).toBe("general_assistance");
    expect(frame.referencesPreviousContext).toBe(false);
  });
});


describe("dialogue intent hints", () => {
  it("marks planning requests without assuming they are write actions", () => {
    const frame = buildDialogueFrame([{ role: "user", content: "برای هفته بعد یک برنامه مطالعه بچین." }]);
    expect(frame.intentHint).toBe("planning");
    expect(frame.actionRisk).toBe("read_only");
  });

  it("flags possible workspace changes for the model and approval layer", () => {
    const frame = buildDialogueFrame([{ role: "user", content: "برای فردا یک یادآور اضافه کن." }]);
    expect(frame.intentHint).toBe("workspace_change");
    expect(frame.actionRisk).toBe("may_change_data");
  });

  it("marks workspace questions as insight requests", () => {
    const frame = buildDialogueFrame([{ role: "user", content: "وضعیت کارهای عقب‌افتاده من چیه؟" }]);
    expect(frame.intentHint).toBe("workspace_insight");
  });
});


describe("ambiguous dialogue safety", () => {
  it("does not guess what a confirmation refers to without an antecedent", () => {
    const frame = buildDialogueFrame([{ role: "user", content: "آره" }]);
    expect(frame.turnKind).toBe("confirmation");
    expect(frame.intentHint).toBe("general_assistance");
    expect(frame.requiresContextResolution).toBe(true);
    expect(frame.actionRisk).toBe("unclear");
  });

  it("does not misclassify a standalone question as a short reply", () => {
    const frame = buildDialogueFrame([
      { role: "user", content: "برای امروز برنامه بده." },
      { role: "assistant", content: "چه کارهایی در اولویت هستند؟" },
      { role: "user", content: "چطور PostgreSQL را روی ویندوز نصب کنم؟" },
    ]);
    expect(frame.turnKind).toBe("standalone_request");
    expect(frame.intentHint).toBe("general_assistance");
  });
});


describe("dialogue intelligence v2 regressions (false positives found in review)", () => {
  const prior = [
    { role: "user" as const, content: "سلام" },
    { role: "assistant" as const, content: "سلام! چه کمکی می‌تونم بکنم؟" },
  ];
  const frameFor = (text: string) => buildDialogueFrame([...prior, { role: "user", content: text }]);

  it.each([
    ["این هفته برنامه‌ام رو بچین", "planning"],
    ["please plan this week for me", "planning"],
    ["این ماه برنامه ریزی کن", "planning"],
  ])("does not treat a time determiner as a reference: %s", (text, intent) => {
    const frame = frameFor(text);
    expect(frame.turnKind).toBe("standalone_request");
    expect(frame.referencesPreviousContext).toBe(false);
    expect(frame.intentHint).toBe(intent);
  });

  it.each([
    "فردا ساعت ۵ جلسه با علی بذار",
    "یه کار جدید اضافه کن: خرید نان",
    "add a task: buy bread",
  ])("treats a self-contained command as a workspace change, not a short reply: %s", (text) => {
    const frame = frameFor(text);
    expect(frame.turnKind).toBe("standalone_request");
    expect(frame.intentHint).toBe("workspace_change");
    expect(frame.actionRisk).toBe("may_change_data");
    expect(frame.referencesPreviousContext).toBe(false);
  });


  it.each([
    "این دوشنبه برنامه‌ام رو بچین",
    "this Friday plan my schedule",
  ])("does not treat a weekday as a conversational reference: %s", (text) => {
    const frame = frameFor(text);
    expect(frame.turnKind).toBe("standalone_request");
    expect(frame.referencesPreviousContext).toBe(false);
  });

  it("does not classify an ordinal as a continuation when no prior turn exists", () => {
    const frame = buildDialogueFrame([{ role: "user", content: "اولی رو انتخاب کن" }]);
    expect(frame.turnKind).toBe("standalone_request");
    expect(frame.referencesPreviousContext).toBe(false);
    expect(frame.referenceCues).toEqual([]);
  });

  it("does not match a pronoun inside another word (آنلاین)", () => {
    const frame = frameFor("آنلاین کلاس دارم پنجشنبه");
    expect(frame.turnKind).not.toBe("continuation");
    expect(frame.referenceCues).toEqual([]);
  });

  it("does not turn a long sentence containing 'it' into a continuation", () => {
    const frame = frameFor("it is due friday, add a task for the report");
    expect(frame.turnKind).toBe("standalone_request");
    expect(frame.intentHint).toBe("workspace_change");
  });

  it("matches Persian patterns written with a half-space (ZWNJ)", () => {
    expect(buildDialogueFrame([{ role: "user", content: "این کار را جابه‌جا کن" }]).intentHint).toBe("workspace_change");
    expect(buildDialogueFrame([{ role: "user", content: "برای فردا برنامه‌ریزی کن" }]).intentHint).toBe("planning");
  });

  it("normalizes Persian digits and Arabic letters", () => {
    const frame = frameFor("فردا ساعت ۹ یادآور بذار");
    expect(frame.intentHint).toBe("workspace_change");
  });

  it("still resolves a genuine pronoun reference that is also a change", () => {
    const frame = buildDialogueFrame([
      { role: "user", content: "یک جلسه با علی ثبت کن" },
      { role: "assistant", content: "جلسه با علی برای دوشنبه پیشنهاد شد." },
      { role: "user", content: "اینو بنداز سه‌شنبه" },
    ]);
    expect(frame.referencesPreviousContext).toBe(true);
    expect(frame.requiresContextResolution).toBe(true);
    expect(frame.intentHint).toBe("workspace_change");
    expect(frame.actionRisk).toBe("may_change_data");
  });

  it("preserves the referenced event for Persian calendar move commands", () => {
    const frame = buildDialogueFrame([
      { role: "user", content: "برای فردا ساعت ۹ شب تا ۱۰ یک تسک با موضوع خواب بزار" },
      { role: "assistant", content: "رویداد خواب را پیدا کردم؛ منظورت همین رویداد است؟" },
      { role: "user", content: "از تقویم حذفش کن بزارش برای پس فردا" },
    ]);
    expect(frame.referencesPreviousContext).toBe(true);
    expect(frame.intentHint).toBe("workspace_change");
    expect(frame.actionRisk).toBe("may_change_data");
  });

  it("preserves the referenced event for long English move-it follow-ups", () => {
    const frame = buildDialogueFrame([
      { role: "user", content: "Put the sleep block on my calendar tomorrow from 9 PM to 10 PM." },
      { role: "assistant", content: "I found the sleep block. Do you mean this event?" },
      { role: "user", content: "Please remove it from the calendar and move it to the day after tomorrow." },
    ]);
    expect(frame.referencesPreviousContext).toBe(true);
    expect(frame.intentHint).toBe("workspace_change");
  });

  it("recognizes a short reference to the same previous task", () => {
    const frame = buildDialogueFrame([
      { role: "user", content: "یک تسک با موضوع مطالعه بساز" },
      { role: "assistant", content: "تسک مطالعه آمادهٔ تأیید نهایی است." },
      { role: "user", content: "همین تسک قبلی رو می‌شناسی؟" },
    ]);
    expect(frame.turnKind).toBe("continuation");
    expect(frame.referencesPreviousContext).toBe(true);
  });

  it("preserves the prior time range for Persian same-time follow-ups that create a new item", () => {
    const frame = buildDialogueFrame([
      { role: "user", content: "برای فردا ساعت ۹ شب تا ۱۰ یک تسک با موضوع فیزیک بزار" },
      { role: "assistant", content: "تسک فیزیک برای فردا آمادهٔ تأیید است." },
      { role: "user", content: "همین طور برای پس فردا همین ساعت بزار خواب" },
    ]);
    expect(frame.referencesPreviousContext).toBe(true);
    expect(frame.intentHint).toBe("workspace_change");
    expect(frame.actionRisk).toBe("may_change_data");
  });

  it("treats 'move it to friday' as a change that references earlier context", () => {
    const frame = buildDialogueFrame([
      { role: "user", content: "a call with Sam on Monday" },
      { role: "assistant", content: "Added a call with Sam on Monday." },
      { role: "user", content: "move it to friday" },
    ]);
    expect(frame.referencesPreviousContext).toBe(true);
    expect(frame.intentHint).toBe("workspace_change");
    expect(frame.actionRisk).toBe("may_change_data");
  });

  it("does not read 'what's my next task' as a follow-up", () => {
    const frame = frameFor("what's my next task?");
    expect(frame.referencesPreviousContext).toBe(false);
  });

  it("keeps a bare 'this one' reference after a question", () => {
    const frame = buildDialogueFrame([
      { role: "user", content: "give me two options" },
      { role: "assistant", content: "Option one is short, option two is detailed. Which one?" },
      { role: "user", content: "this one" },
    ]);
    expect(frame.turnKind).toBe("continuation");
    expect(frame.referencesPreviousContext).toBe(true);
  });
});

describe("instructional guidance questions (v18.89)", () => {
  it("treats trailing «باید چی کار کنم» life-planning asks as guidance, not execution", () => {
    expect(isInstructionalQuestion("من ميخواهم براي زنندگيم هدف بزارم و برنامه ريزي بکنم بايد چي کار بکنم")).toBe(true);
    expect(isInstructionalQuestion("می‌خواهم برای زندگیم هدف بگذارم و برنامه‌ریزی کنم، باید چیکار کنم؟")).toBe(true);
  });

  it("does not turn concrete workspace commands into guidance questions", () => {
    expect(isInstructionalQuestion("برای فردا ساعت ۱۵ تا ۱۶ زمان مطالعه بگذار")).toBe(false);
    expect(isInstructionalQuestion("تسک «گزارش ماهانه» را بساز")).toBe(false);
  });
});
