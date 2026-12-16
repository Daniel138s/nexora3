import { describe, expect, it } from "vitest";
import { explicitFact, keywords, looksSensitive, namesUser, personalizedQuery, recallKind, relevance } from "../../src/modules/ai/memory-language.js";
import { projectReference } from "../../src/modules/ai/continuity-context.js";

describe("bilingual context cues", () => {
  it("captures only explicit facts", () => {
    expect(explicitFact("لطفاً، یادت بمونه که رنگ قرمز رو دوست دارم")).toBe("رنگ قرمز رو دوست دارم");
    expect(explicitFact("Please remember that I study at night")).toBe("I study at night");
    expect(explicitFact("Could you remember when we met?")).toBeNull();
    expect(explicitFact("Would you please remember what we decided last week?")).toBeNull();
    for (const phrase of ["یادته چی گفتم؟", "یادت باشه اینو ذخیره نکن", "remember when we met", "Please don't remember this", "اسمم سارا است"]) {
      expect(explicitFact(phrase)).toBeNull();
    }
  });
  it("recognizes sensitive data without blocking color preferences", () => {
    for (const phrase of ["API_KEY=test", "Bearer example", "رمز من", "کد تأیید ورود", "پسورد نمونه"]) expect(looksSensitive(phrase)).toBe(true);
    expect(looksSensitive("رنگ قرمز رو دوست دارم")).toBe(false);
  });
  it("distinguishes personal memory from earlier messages", () => {
    expect(recallKind("چی از من یادت هست؟")).toBe("overview");
    expect(recallKind("what was my first message?")).toBe("first");
    expect(recallKind("یادته بهت گفتم؟")).toBe("thread");
    expect(recallKind("اسمم چیه ؟")).toBe("name");
    expect(namesUser("My name is Alex")).toBe(true);
    expect(personalizedQuery("طبق سلیقه‌م چی پیشنهاد می‌کنی؟")).toBe(true);
    expect(relevance(keywords("درباره فيزيك چی گفتم"), "فیزیک فیزیک")).toBe(1);
  });
  it("needs a project cue and does not carry it through an unrelated question", () => {
    expect(projectReference("چی ازش مونده؟", "پروژه سپهر چطوره؟")).toBe("پروژه سپهر چطوره");
    expect(projectReference("چی ازش مونده؟", "هوا چطوره؟")).toBeNull();
    expect(projectReference("What is a rainbow?", "project Mars status")).toBeNull();
  });
});
