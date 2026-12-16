import { describe, expect, it } from "vitest";
import { findContradictoryMemories } from "../../src/modules/ai/memory-conflicts.js";

describe("explicit memory contradiction handling", () => {
  it("does not treat a negated name as a positive correction, but accepts an explicit replacement", () => {
    const existing = [{ id: "sara", content: "My name is Sara" }];
    expect(findContradictoryMemories("یادت باشه اسمم سارا نیست", existing)).toEqual([]);
    expect(findContradictoryMemories("My name isn't Sara", existing)).toEqual([]);
    expect(findContradictoryMemories("اسمم سارا نیست، اسمم مریم است", existing).map((item) => item.id)).toEqual(["sara"]);
    expect(findContradictoryMemories("My name isn't Sara, it's Mary", existing).map((item) => item.id)).toEqual(["sara"]);
  });

  it("detects opposite response-style preferences in English and Persian", () => {
    expect(findContradictoryMemories("I prefer detailed answers", [
      { id: "old", content: "I prefer concise answers" },
      { id: "unrelated", content: "My favorite color is blue" },
    ]).map((item) => item.id)).toEqual(["old"]);

    expect(findContradictoryMemories("جواب‌های کوتاه رو ترجیح می‌دم", [
      { id: "old-fa", content: "جواب‌های مفصل رو ترجیح می‌دم" },
    ]).map((item) => item.id)).toEqual(["old-fa"]);
  });

  it("detects opposite response-language and work-arrangement preferences", () => {
    expect(findContradictoryMemories("I prefer English answers", [
      { id: "persian", content: "I prefer Persian answers" },
    ]).map((item) => item.id)).toEqual(["persian"]);
    expect(findContradictoryMemories("I prefer remote work", [
      { id: "office", content: "I prefer working at the office" },
    ]).map((item) => item.id)).toEqual(["office"]);
  });

  it("recognizes selected work-rhythm and environment opposites, not unrelated facts", () => {
    expect(findContradictoryMemories("I focus best at night", [
      { id: "morning", content: "I focus best in the morning" },
      { id: "goal", content: "I want to learn German" },
    ]).map((item) => item.id)).toEqual(["morning"]);
    expect(findContradictoryMemories("I prefer a noisy workspace", [
      { id: "quiet", content: "I prefer a quiet workspace" },
    ]).map((item) => item.id)).toEqual(["quiet"]);
  });

  it("does not infer conflicts without a clear preference slot or through negation", () => {
    expect(findContradictoryMemories("I like detailed blueprints", [
      { id: "brief", content: "I prefer concise answers" },
      { id: "color", content: "I like blue" },
    ])).toEqual([]);
    expect(findContradictoryMemories("I don't prefer detailed answers", [
      { id: "brief", content: "I prefer concise answers" },
    ])).toEqual([]);
  });
});
