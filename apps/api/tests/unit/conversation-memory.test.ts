import { describe, expect, it } from "vitest";
import { rankConversationMemories } from "../../src/modules/ai/conversation-memory.js";
import { semanticSimilarity } from "../../src/modules/ai/memory-language.js";

const date = new Date("2026-12-16T12:00:00.000Z");
const row = (id: string, content: string) => ({
  id,
  conversationId: `conversation-${id}`,
  title: `Chat ${id}`,
  content,
  createdAt: date,
});

describe("cross-conversation memory retrieval", () => {
  it("ranks matching excerpts from other chats over unrelated recent messages", () => {
    const result = rankConversationMemories([
      row("recent", "What is the weather in Frankfurt today?"),
      row("match", "I prefer quiet mornings for focused study."),
      row("other", "My project deadline is next Thursday."),
    ], "What kind of environment helps me focus?", 3);

    expect(result.map((item) => item.id)).toEqual(["match"]);
  });

  it("supports explicit name recall and cross-concept time/place paraphrases", () => {
    const name = rankConversationMemories([
      row("biology", "I am studying biology this semester"),
      row("name", "My name is Alex"),
    ], "Who am I?", 3);
    expect(name.map((item) => item.id)).toEqual(["name"]);

    const setting = rankConversationMemories([
      row("quiet-mornings", "I prefer quiet mornings without meetings"),
    ], "When and where do I focus best?", 3);
    expect(setting.map((item) => item.id)).toEqual(["quiet-mornings"]);
  });

  it("retrieves paraphrased memories across English and Persian wording", () => {
    const persian = rankConversationMemories([
      row("fa-setting", "صبح‌های آرام و بدون جلسه را برای تمرکز ترجیح می‌دهم"),
    ], "What environment helps my focus?", 3);
    const english = rankConversationMemories([
      row("en-setting", "I prefer a quiet workspace and focus best in the morning"),
    ], "چه جور محیطی برای تمرکز خوبه؟", 3);
    expect(persian.map((item) => item.id)).toEqual(["fa-setting"]);
    expect(english.map((item) => item.id)).toEqual(["en-setting"]);
    expect(semanticSimilarity("What environment helps my focus?", "صبح‌های آرام و بدون جلسه را برای تمرکز ترجیح می‌دهم")).toBeGreaterThan(0.25);
  });

  it("supports colloquial Persian synonym matches and filters sensitive excerpts", () => {
    const result = rankConversationMemories([
      row("secret", "رمز عبور من sample123 است و صبح‌ها تمرکز دارم"),
      { ...row("sensitive-title", "صبح‌های آرام و بدون جلسه را ترجیح می‌دهم"), title: "API key: sk-example_abcdefghijklmnop" },
      row("preference", "صبح‌های آرام و بدون جلسه را ترجیح می‌دهم"),
    ], "چه جور فضایی برای تمرکز بهم می‌سازه؟", 3);

    expect(result.map((item) => item.id)).toEqual(["preference"]);
  });

  it("returns at most one excerpt per prior conversation", () => {
    const result = rankConversationMemories([
      { ...row("chat-a-first", "I prefer concise answers"), conversationId: "same-chat" },
      { ...row("chat-a-second", "I prefer concise answers in writing"), conversationId: "same-chat" },
      { ...row("chat-a-first", "I prefer concise answers"), conversationId: "same-chat" },
      row("chat-b", "I prefer concise answers in the morning"),
    ], "What answer style do I prefer?", 3);
    expect(result).toHaveLength(2);
    expect(new Set(result.map((item) => item.conversationId)).size).toBe(2);
  });

  it("returns no unrelated excerpts and enforces a bounded top-k", () => {
    const rows = Array.from({ length: 8 }, (_, index) => row(String(index), `I like concise explanations and study biology ${index}`));

    expect(rankConversationMemories(rows, "What did we decide about my running goal?")).toEqual([]);
    expect(rankConversationMemories(rows, "I like concise explanations", 0)).toEqual([]);
    expect(rankConversationMemories(rows, "I like concise explanations", 99)).toHaveLength(5);
  });
});
