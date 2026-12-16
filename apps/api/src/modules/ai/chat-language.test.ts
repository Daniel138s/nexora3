import { describe, expect, it } from "vitest";
import { resolveChatLocale } from "./chat-language.js";

describe("resolveChatLocale", () => {
  it("follows a clear English request even when the saved UI preference is Persian", () => {
    expect(resolveChatLocale("Create a task for me.", "fa")).toBe("en");
  });

  it("follows a clear Persian request even when the saved UI preference is English", () => {
    expect(resolveChatLocale("یه تسک برام درست کن", "en")).toBe("fa");
  });

  it("uses the dominant language in a mixed-language request", () => {
    expect(resolveChatLocale("برای فردا یک task بساز", "en")).toBe("fa");
    expect(resolveChatLocale("Create a task برای فردا", "fa")).toBe("en");
  });

  it("keeps short names and titles in the previous assistant language", () => {
    expect(resolveChatLocale("Maya", "fa", "Sure. What should I call the task?")).toBe("en");
    expect(resolveChatLocale("Maya Chen", "en", "حتماً. عنوان تسک چی باشه؟")).toBe("fa");
  });

  it("keeps numeric short answers in the previous assistant language", () => {
    expect(resolveChatLocale("19:00–21:00", "fa", "What time should I use?")).toBe("en");
    expect(resolveChatLocale("۱۹ تا ۲۱", "en", "چه ساعتی مدنظرت است؟")).toBe("fa");
  });

  it("falls back to the saved preference when neither turn has a clear language", () => {
    expect(resolveChatLocale("Maya", "fa")).toBe("fa");
    expect(resolveChatLocale("Maya", "en")).toBe("en");
  });
});
