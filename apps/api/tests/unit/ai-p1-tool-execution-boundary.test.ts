import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

const mocks = vi.hoisted(() => ({ tools: {} as Record<string, unknown> }));
vi.mock("../../src/modules/ai/ai.tools.js", () => ({ getTool: (name: string) => mocks.tools[name] }));
vi.mock("../../src/infrastructure/prisma.js", () => ({ aiPendingAction: { findFirst: vi.fn() }, prisma: { aiPendingAction: { findFirst: vi.fn() } } }));
vi.mock("../../src/infrastructure/logger.js", () => ({ logger: { info: vi.fn() } }));

import { executeAiTool } from "../../src/modules/ai/tool-executor.js";
import { blocksDraftAuthorization, resolveChatContextIntent, selectChatToolNames } from "../../src/modules/ai/chat-context-router.js";
import { buildDialogueFrame } from "../../src/modules/ai/dialogue-intelligence.js";
import { classifySemanticIntent } from "../../src/modules/ai/semantic-intent.js";

type ToolName = "propose_schedule" | "commit_schedule";
function tool(name: ToolName, dispatch: "draft" | "approval_write", execute: ReturnType<typeof vi.fn>) {
  return {
    name,
    mode: dispatch === "draft" ? "read" : "write",
    policy: {
      dispatch,
      effects: dispatch === "draft" ? ["query", "draft_persistence"] : ["calendar_mutation"],
      prefetch: false,
      approval: dispatch === "draft" ? "review" : "required",
    },
    schema: z.object({ title: z.string().optional() }).strict(),
    summarize: () => name,
    execute,
  };
}

beforeEach(() => { mocks.tools = {}; });

describe("P1.1 provider tool-call execution boundary", () => {
  it.each([
    "Translate ‘Plan my day tomorrow’ into Persian",
    "Should I replan my schedule?",
    "What if I replan my schedule tomorrow?",
    "I don’t want you to plan my day tomorrow",
    "لازم نیست امروزمو بچینی",
    "قرار نیست برنامه فردامو بچینی",
    "کارامو برای فردا زمان‌بندی کنم؟",
  ])("rejects a provider-requested write tool before side effects for: %s", async (text) => {
    const commitSideEffect = vi.fn(async () => ({ queued: true }));
    mocks.tools.commit_schedule = tool("commit_schedule", "approval_write", commitSideEffect);
    const messages = [{ role: "user" as const, content: text }];
    const intent = resolveChatContextIntent(messages, buildDialogueFrame(messages));
    const allowed = new Set(selectChatToolNames(intent, text));
    const providerToolCall = { name: "commit_schedule" as const, input: { title: "unrequested" } };
    const result = await executeAiTool({
      toolName: providerToolCall.name,
      input: providerToolCall.input,
      context: {
        source: "chat", userId: "test-user", workspaceId: "test-workspace", allowedToolNames: allowed,
        authorization: {
          intent: classifySemanticIntent(text), requestText: text,
          blockedByUserRestriction: blocksDraftAuthorization(text),
        },
      },
    });
    expect(result).toMatchObject({ status: "denied" });
    expect(commitSideEffect).not.toHaveBeenCalled();
  });

  it.each([
    "نمی‌خوام فردامو بچینی",
    "نمیخوام برنامه فردامو بچینی",
    "لازم نیست امروزمو بچینی",
    "قرار نیست برنامه فردامو بچینی",
    "نیازی نیست امروزمو بچینی",
    "کارامو برای فردا زمان‌بندی کنم؟",
    "میشه امروزمو نچینی؟",
    "باید فردام رو بچینم؟",
    "برنامه فردامو چطور بچینم؟",
    "می‌خوام خودم فردامو بچینم",
  ])("denies a provider-requested proposal for non-delegated Persian intent before persistence: %s", async (text) => {
    const draftPersistence = vi.fn(async () => ({ proposalId: "must-not-persist" }));
    const commitSideEffect = vi.fn(async () => ({ queued: true }));
    mocks.tools.propose_schedule = tool("propose_schedule", "draft", draftPersistence);
    mocks.tools.commit_schedule = tool("commit_schedule", "approval_write", commitSideEffect);
    const messages = [{ role: "user" as const, content: text }];
    const intent = resolveChatContextIntent(messages, buildDialogueFrame(messages));
    const allowed = new Set(selectChatToolNames(intent, text));
    const result = await executeAiTool({
      toolName: "propose_schedule",
      input: { title: "unrequested" },
      context: {
        source: "chat", userId: "test-user", workspaceId: "test-workspace", allowedToolNames: allowed,
        authorization: {
          intent: classifySemanticIntent(text), requestText: text,
          blockedByUserRestriction: blocksDraftAuthorization(text),
        },
      },
    });
    expect(result).toMatchObject({ status: "denied" });
    expect(draftPersistence).not.toHaveBeenCalled();
    expect(commitSideEffect).not.toHaveBeenCalled();
  });

  it("dispatches delegated Persian intent to the proposal persistence boundary only", async () => {
    const draftPersistence = vi.fn(async () => ({ proposalId: "isolated-fa-proposal" }));
    const commitSideEffect = vi.fn(async () => ({ queued: true }));
    mocks.tools.propose_schedule = tool("propose_schedule", "draft", draftPersistence);
    mocks.tools.commit_schedule = tool("commit_schedule", "approval_write", commitSideEffect);
    const text = "میشه برنامه فردامو بچینی؟";
    const messages = [{ role: "user" as const, content: text }];
    const intent = resolveChatContextIntent(messages, buildDialogueFrame(messages));
    const allowed = new Set(selectChatToolNames(intent, text));
    const result = await executeAiTool({
      toolName: "propose_schedule", input: { title: "tomorrow" },
      context: {
        source: "chat", userId: "test-user", workspaceId: "test-workspace", allowedToolNames: allowed,
        authorization: {
          intent: classifySemanticIntent(text), requestText: text,
          blockedByUserRestriction: blocksDraftAuthorization(text),
        },
      },
    });
    expect(result).toMatchObject({ status: "success", toolName: "propose_schedule" });
    expect(draftPersistence).toHaveBeenCalledOnce();
    expect(commitSideEffect).not.toHaveBeenCalled();
  });

  it("does not let a negative clause suppress an independently delegated positive clause", async () => {
    const draftPersistence = vi.fn(async () => ({ proposalId: "independent-positive-clause" }));
    const commitSideEffect = vi.fn(async () => ({ queued: true }));
    mocks.tools.propose_schedule = tool("propose_schedule", "draft", draftPersistence);
    mocks.tools.commit_schedule = tool("commit_schedule", "approval_write", commitSideEffect);
    const text = "امروزمو نچین، ولی فردامو بچین";
    const messages = [{ role: "user" as const, content: text }];
    const intent = resolveChatContextIntent(messages, buildDialogueFrame(messages));
    const allowed = new Set(selectChatToolNames(intent, text));
    const result = await executeAiTool({
      toolName: "propose_schedule", input: { title: "tomorrow" },
      context: {
        source: "chat", userId: "test-user", workspaceId: "test-workspace", allowedToolNames: allowed,
        authorization: {
          intent: classifySemanticIntent(text), requestText: text,
          blockedByUserRestriction: blocksDraftAuthorization(text),
        },
      },
    });
    expect(result).toMatchObject({ status: "success", toolName: "propose_schedule" });
    expect(draftPersistence).toHaveBeenCalledOnce();
    expect(commitSideEffect).not.toHaveBeenCalled();
  });

  it("allows the matching plan proposal through the executor but never dispatches the calendar commit", async () => {
    const draftPersistence = vi.fn(async () => ({ proposalId: "isolated-proposal" }));
    const commitSideEffect = vi.fn(async () => ({ queued: true }));
    mocks.tools.propose_schedule = tool("propose_schedule", "draft", draftPersistence);
    mocks.tools.commit_schedule = tool("commit_schedule", "approval_write", commitSideEffect);
    const text = "Can you plan my day tomorrow?";
    const messages = [{ role: "user" as const, content: text }];
    const intent = resolveChatContextIntent(messages, buildDialogueFrame(messages));
    const allowed = new Set(selectChatToolNames(intent, text));
    const result = await executeAiTool({
      toolName: "propose_schedule", input: { title: "tomorrow" },
      context: {
        source: "chat", userId: "test-user", workspaceId: "test-workspace", allowedToolNames: allowed,
        authorization: {
          intent: classifySemanticIntent(text), requestText: text,
          blockedByUserRestriction: blocksDraftAuthorization(text),
        },
      },
    });
    expect(result).toMatchObject({ status: "success", toolName: "propose_schedule" });
    expect(draftPersistence).toHaveBeenCalledOnce();
    expect(commitSideEffect).not.toHaveBeenCalled();
  });
});
