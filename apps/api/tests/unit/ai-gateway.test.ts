import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { env } from "../../src/config/env.js";
import { NEXORA_AI_VERSION } from "../../src/config/version.js";
import { AppError } from "../../src/common/errors/app-error.js";
import { AiConcurrencyGate } from "../../src/modules/ai/concurrency-gate.js";
import { AiGateway } from "../../src/modules/ai/gateway.js";
import type { AiProvider, ConverseRequest, StructuredRequest } from "../../src/modules/ai/provider.js";

function makeProvider() {
  const converse = vi.fn<AiProvider["converse"]>(async (_request: ConverseRequest) => ({ text: "ok", toolCalls: [], usage: { inputTokens: 12, outputTokens: 3 } }));
  const generateStructured = vi.fn(async (_request: StructuredRequest) => ({ value: "ok", usage: { inputTokens: 12, outputTokens: 3 } }));
  const provider: AiProvider = { name: "test-provider", converse, generateStructured };
  return { provider, converse, generateStructured };
}

const noOpUsageLedger = {
  reserve: vi.fn(async (userId: string, requestId: string) => ({ userId, requestId, day: new Date("2026-11-03T00:00:00.000Z") })),
  recordSuccess: vi.fn(async () => undefined),
  recordFailure: vi.fn(async () => undefined),
};
const USER_ID = "00000000-0000-4000-8000-000000000001";


describe("AiGateway", () => {
  it("is the single provider entry point and clamps conversation output budgets", async () => {
    const fake = makeProvider();
    const gateway = new AiGateway({ resolveProvider: () => fake.provider, concurrencyGate: new AiConcurrencyGate(1), usageLedger: noOpUsageLedger });

    await gateway.converse(USER_ID, "chat", {
      system: "system",
      messages: [{ role: "user", text: "hello" }],
      tools: [],
      maxOutputTokens: 20_000,
    });

    expect(fake.converse).toHaveBeenCalledWith(expect.objectContaining({ maxOutputTokens: env.AI_CHAT_MAX_OUTPUT_TOKENS }));
    expect(noOpUsageLedger.reserve).toHaveBeenCalledWith(USER_ID, expect.any(String), expect.objectContaining({
      gatewayRequestId: expect.any(String), attemptNumber: 1,
    }));
    expect(noOpUsageLedger.recordSuccess).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      inputTokens: 12, outputTokens: 3, providerInputTokens: 12, providerOutputTokens: 3,
      estimatedInputTokens: 0, estimatedOutputTokens: 0, usageSource: "provider",
    }));
  });

  it("preserves partial provider usage and marks only the missing counter as estimated", async () => {
    const fake = makeProvider();
    fake.converse.mockResolvedValueOnce({ text: "answer", toolCalls: [], usage: { inputTokens: 10 } });
    const gateway = new AiGateway({ resolveProvider: () => fake.provider, concurrencyGate: new AiConcurrencyGate(1), usageLedger: noOpUsageLedger });

    await gateway.converse(USER_ID, "chat", {
      system: "system", messages: [{ role: "user", text: "hello" }], tools: [],
    });

    expect(noOpUsageLedger.recordSuccess).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      providerInputTokens: 10,
      providerOutputTokens: null,
      estimatedInputTokens: 0,
      estimatedOutputTokens: expect.any(Number),
      usageSource: "mixed",
    }));
  });

  it("attaches one conversation turn id to provider-attempt reservations", async () => {
    const fake = makeProvider();
    const gateway = new AiGateway({ resolveProvider: () => fake.provider, concurrencyGate: new AiConcurrencyGate(1), usageLedger: noOpUsageLedger });
    const conversationTurnId = "00000000-0000-4000-8000-000000000099";

    await gateway.converse(USER_ID, "chat", {
      system: "system", messages: [{ role: "user", text: "hello" }], tools: [],
    }, { conversationTurnId });

    expect(noOpUsageLedger.reserve).toHaveBeenCalledWith(USER_ID, expect.any(String), expect.objectContaining({
      gatewayRequestId: expect.any(String), conversationTurnId, attemptNumber: 1,
    }));
  });

  it("uses the stricter Agent output budget for Agent calls", async () => {
    const fake = makeProvider();
    const gateway = new AiGateway({ resolveProvider: () => fake.provider, concurrencyGate: new AiConcurrencyGate(1), usageLedger: noOpUsageLedger });

    await gateway.converse(USER_ID, "agent", {
      system: "system",
      messages: [{ role: "user", text: "run" }],
      tools: [],
      maxOutputTokens: 8192,
    });

    expect(fake.converse).toHaveBeenCalledWith(expect.objectContaining({ maxOutputTokens: env.AI_AGENT_MAX_OUTPUT_TOKENS }));
  });

  it("exposes safe provider/model runtime metadata", () => {
    const fake = makeProvider();
    const gateway = new AiGateway({ resolveProvider: () => fake.provider, concurrencyGate: new AiConcurrencyGate(1), usageLedger: noOpUsageLedger });
    expect(gateway.runtimeInfo()).toEqual({ provider: "test-provider", model: expect.any(String), fallbacks: [], applicationVersion: NEXORA_AI_VERSION });
  });


  it("fails over when a provider ignores a forced workspace tool call", async () => {
    const primary = makeProvider();
    const fallback = makeProvider();
    primary.converse.mockResolvedValueOnce({ text: "I cannot do that", toolCalls: [] });
    fallback.converse.mockResolvedValueOnce({ text: "", toolCalls: [{ id: "probe-1", name: "create_task", input: { title: "Study" } }] });
    const primaryProvider: AiProvider = { ...primary.provider, name: "primary", model: "primary-model" };
    const fallbackProvider: AiProvider = { ...fallback.provider, name: "fallback", model: "fallback-model" };
    const ledger = {
      reserve: vi.fn(async (userId: string, requestId: string) => ({ userId, requestId, day: new Date("2026-11-03T00:00:00.000Z") })),
      recordSuccess: vi.fn(async () => undefined),
      recordFailure: vi.fn(async () => undefined),
    };
    const gateway = new AiGateway({ resolveProviders: () => [primaryProvider, fallbackProvider], concurrencyGate: new AiConcurrencyGate(1), usageLedger: ledger });

    await expect(gateway.converse(USER_ID, "chat", {
      system: "system",
      messages: [{ role: "user", text: "Create a task called Study" }],
      tools: [{ name: "create_task", description: "Create a task", inputSchema: { type: "object", properties: { title: { type: "string" } }, required: ["title"] } }],
      toolChoice: { name: "create_task" },
    })).resolves.toMatchObject({ toolCalls: [{ name: "create_task" }] });

    expect(primary.converse).toHaveBeenCalledOnce();
    expect(fallback.converse).toHaveBeenCalledOnce();
    expect(ledger.reserve).toHaveBeenCalledTimes(2);
    expect(ledger.recordFailure).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ provider: "primary", errorCode: "AI_REQUIRED_TOOL_NOT_CALLED" }));
    expect(ledger.recordSuccess).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ provider: "fallback" }));
  });

  it("returns non-empty wrong tool calls so the chat executor can reject and retry them", async () => {
    const fake = makeProvider();
    fake.converse.mockResolvedValueOnce({
      text: "",
      toolCalls: [{ id: "wrong-tool", name: "list_tasks", input: { limit: 10 } }],
    });
    const gateway = new AiGateway({ resolveProvider: () => fake.provider, concurrencyGate: new AiConcurrencyGate(1), usageLedger: noOpUsageLedger });

    await expect(gateway.converse(USER_ID, "chat", {
      system: "system",
      messages: [{ role: "user", text: "Complete my task" }],
      tools: [
        { name: "list_my_work_tasks", description: "List my tasks", inputSchema: { type: "object" } },
        { name: "list_tasks", description: "List workspace tasks", inputSchema: { type: "object" } },
      ],
      toolChoice: { name: "list_my_work_tasks" },
    })).resolves.toMatchObject({ toolCalls: [{ name: "list_tasks" }] });
  });

  it("does not return a conversational refusal as success when the required tool is missing", async () => {
    const fake = makeProvider();
    fake.converse.mockResolvedValueOnce({ text: "I cannot add calendar items", toolCalls: [] });
    const gateway = new AiGateway({ resolveProvider: () => fake.provider, concurrencyGate: new AiConcurrencyGate(1), usageLedger: noOpUsageLedger });

    await expect(gateway.converse(USER_ID, "chat", {
      system: "system",
      messages: [{ role: "user", text: "Create a task" }],
      tools: [{ name: "create_task", description: "Create a task", inputSchema: { type: "object" } }],
      toolChoice: { name: "create_task" },
    })).rejects.toMatchObject({ statusCode: 502, code: "AI_REQUIRED_TOOL_NOT_CALLED" });
    expect(noOpUsageLedger.recordFailure).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ errorCode: "AI_REQUIRED_TOOL_NOT_CALLED" }));
  });

  it("fails over to the next configured provider after a retryable provider failure", async () => {
    const primary = makeProvider();
    const fallback = makeProvider();
    const primaryProvider: AiProvider = { ...primary.provider, name: "primary", model: "primary-model" };
    const fallbackProvider: AiProvider = { ...fallback.provider, name: "fallback", model: "fallback-model" };
    primary.converse.mockRejectedValueOnce(new AppError("rate limited", 503, { code: "AI_BUSY" }));
    const ledger = {
      reserve: vi.fn(async (
        userId: string,
        requestId: string,
        correlation?: { gatewayRequestId?: string; conversationTurnId?: string; attemptNumber?: number },
      ) => ({
        userId,
        requestId,
        day: new Date("2026-11-03T00:00:00.000Z"),
        ...(correlation?.gatewayRequestId ? { gatewayRequestId: correlation.gatewayRequestId } : {}),
        ...(correlation?.conversationTurnId ? { conversationTurnId: correlation.conversationTurnId } : {}),
        ...(correlation?.attemptNumber !== undefined ? { attemptNumber: correlation.attemptNumber } : {}),
      })),
      recordSuccess: vi.fn(async () => undefined),
      recordFailure: vi.fn(async () => undefined),
    };
    const gateway = new AiGateway({ resolveProviders: () => [primaryProvider, fallbackProvider], concurrencyGate: new AiConcurrencyGate(1), usageLedger: ledger });
    const conversationTurnId = "00000000-0000-4000-8000-000000000077";

    await expect(gateway.converse(USER_ID, "chat", {
      system: "system", messages: [{ role: "user", text: "hello" }], tools: [],
    }, { conversationTurnId })).resolves.toMatchObject({ text: "ok" });

    expect(primary.converse).toHaveBeenCalledOnce();
    expect(fallback.converse).toHaveBeenCalledOnce();
    expect(ledger.reserve).toHaveBeenCalledTimes(2);
    const firstCorrelation = ledger.reserve.mock.calls[0]?.[2];
    const secondCorrelation = ledger.reserve.mock.calls[1]?.[2];
    expect(firstCorrelation).toMatchObject({
      gatewayRequestId: expect.any(String),
      conversationTurnId,
      attemptNumber: 1,
    });
    expect(secondCorrelation).toMatchObject({
      gatewayRequestId: firstCorrelation?.gatewayRequestId,
      conversationTurnId,
      attemptNumber: 2,
    });
    expect(ledger.recordFailure).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      provider: "primary", model: "primary-model", errorCode: "AI_BUSY",
    }));
    expect(ledger.recordSuccess).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      provider: "fallback", model: "fallback-model",
    }));
  });

  it("does not fail over for a non-retryable request error", async () => {
    const primary = makeProvider();
    const fallback = makeProvider();
    primary.converse.mockRejectedValueOnce(new AppError("invalid request", 400, { code: "BAD_REQUEST" }));
    const gateway = new AiGateway({ resolveProviders: () => [primary.provider, fallback.provider], concurrencyGate: new AiConcurrencyGate(1), usageLedger: noOpUsageLedger });

    await expect(gateway.converse(USER_ID, "chat", {
      system: "system", messages: [{ role: "user", text: "hello" }], tools: [],
    })).rejects.toMatchObject({ statusCode: 400, code: "BAD_REQUEST" });
    expect(fallback.converse).not.toHaveBeenCalled();
  });

  it("does not call a provider when a chat request is already cancelled", async () => {
    const fake = makeProvider();
    const gateway = new AiGateway({ resolveProvider: () => fake.provider, concurrencyGate: new AiConcurrencyGate(1), usageLedger: noOpUsageLedger });
    const controller = new AbortController();
    controller.abort();

    await expect(gateway.converse(USER_ID, "chat", {
      system: "system", messages: [{ role: "user", text: "hello" }], tools: [], signal: controller.signal,
    })).rejects.toMatchObject({ statusCode: 499, code: "AI_CANCELLED" });
    expect(fake.converse).not.toHaveBeenCalled();
  });

  it("does not call a provider after the durable user quota is exhausted", async () => {
    const fake = makeProvider();
    const quotaLedger = {
      reserve: vi.fn(async () => { throw new AppError("quota", 429, { code: "AI_DAILY_QUOTA_EXCEEDED" }); }),
      recordSuccess: vi.fn(async () => undefined),
      recordFailure: vi.fn(async () => undefined),
    };
    const gateway = new AiGateway({ resolveProvider: () => fake.provider, concurrencyGate: new AiConcurrencyGate(1), usageLedger: quotaLedger });

    await expect(gateway.converse(USER_ID, "chat", {
      system: "system", messages: [{ role: "user", text: "hello" }], tools: [],
    })).rejects.toMatchObject({ statusCode: 429, code: "AI_DAILY_QUOTA_EXCEEDED" });
    expect(fake.converse).not.toHaveBeenCalled();
    expect(quotaLedger.recordFailure).not.toHaveBeenCalled();
  });

  it("does not call a provider after the durable daily cost budget is exhausted", async () => {
    const fake = makeProvider();
    const budgetLedger = {
      reserve: vi.fn(async () => { throw new AppError("cost budget", 429, { code: "AI_DAILY_COST_BUDGET_EXCEEDED" }); }),
      recordSuccess: vi.fn(async () => undefined),
      recordFailure: vi.fn(async () => undefined),
    };
    const gateway = new AiGateway({ resolveProvider: () => fake.provider, concurrencyGate: new AiConcurrencyGate(1), usageLedger: budgetLedger });

    await expect(gateway.converse(USER_ID, "chat", {
      system: "system", messages: [{ role: "user", text: "hello" }], tools: [],
    })).rejects.toMatchObject({ statusCode: 429, code: "AI_DAILY_COST_BUDGET_EXCEEDED" });
    expect(fake.converse).not.toHaveBeenCalled();
    expect(budgetLedger.recordFailure).not.toHaveBeenCalled();
  });

  it("converts unexpected provider errors to a safe application error", async () => {
    const fake = makeProvider();
    fake.converse.mockRejectedValueOnce(new Error("private provider response body"));
    const gateway = new AiGateway({ resolveProvider: () => fake.provider, concurrencyGate: new AiConcurrencyGate(1), usageLedger: noOpUsageLedger });

    await expect(gateway.converse(USER_ID, "chat", {
      system: "system",
      messages: [{ role: "user", text: "hello" }],
      tools: [],
    })).rejects.toMatchObject({ statusCode: 502, code: "AI_UNEXPECTED_ERROR" });
    expect(noOpUsageLedger.recordFailure).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ errorCode: "AI_UNEXPECTED_ERROR" }));
  });

  it("rejects serialized prompts that exceed the configured context cap", async () => {
    const fake = makeProvider();
    const gateway = new AiGateway({ resolveProvider: () => fake.provider, concurrencyGate: new AiConcurrencyGate(1), usageLedger: noOpUsageLedger });

    await expect(gateway.converse(USER_ID, "chat", {
      system: "x".repeat(env.AI_MAX_INPUT_CHARS + 1),
      messages: [{ role: "user", text: "hello" }],
      tools: [],
    })).rejects.toMatchObject({ statusCode: 413, code: "AI_CONTEXT_TOO_LARGE" });
    expect(fake.converse).not.toHaveBeenCalled();
  });

  it("applies the structured-output budget before calling a provider", async () => {
    const fake = makeProvider();
    const gateway = new AiGateway({ resolveProvider: () => fake.provider, concurrencyGate: new AiConcurrencyGate(1), usageLedger: noOpUsageLedger });

    await gateway.generateStructured(USER_ID, "goal_plan", {
      name: "plan",
      description: "Create a plan",
      system: "system",
      prompt: "plan this",
      schema: z.object({ value: z.string() }),
    });

    expect(fake.generateStructured).toHaveBeenCalledWith(expect.objectContaining({
      maxOutputTokens: env.AI_STRUCTURED_MAX_OUTPUT_TOKENS,
    }));
  });
});

describe("AiConcurrencyGate", () => {
  it("hands a released slot to the oldest waiting request", async () => {
    const gate = new AiConcurrencyGate(1);
    const releaseFirst = await gate.acquire(0);
    const secondRequest = gate.acquire(500);

    expect(gate.activeCount).toBe(1);
    expect(gate.waitingCount).toBe(1);
    releaseFirst();

    const releaseSecond = await secondRequest;
    expect(gate.activeCount).toBe(1);
    expect(gate.waitingCount).toBe(0);
    releaseSecond();
    expect(gate.activeCount).toBe(0);
  });

  it("rejects requests that wait longer than the configured queue window", async () => {
    const gate = new AiConcurrencyGate(1);
    const release = await gate.acquire(0);

    await expect(gate.acquire(5)).rejects.toMatchObject({ statusCode: 503, code: "AI_BUSY" });
    release();
    expect(gate.activeCount).toBe(0);
  });

  it("removes a cancelled request from the waiting queue", async () => {
    const gate = new AiConcurrencyGate(1);
    const release = await gate.acquire(0);
    const controller = new AbortController();
    const waiting = gate.acquire(5_000, controller.signal);
    expect(gate.waitingCount).toBe(1);
    controller.abort();
    await expect(waiting).rejects.toMatchObject({ statusCode: 499, code: "AI_CANCELLED" });
    expect(gate.waitingCount).toBe(0);
    release();
    expect(gate.activeCount).toBe(0);
  });

  it("makes release idempotent", async () => {
    const gate = new AiConcurrencyGate(1);
    const release = await gate.acquire(0);
    release();
    release();
    expect(gate.activeCount).toBe(0);
  });

  it("rejects new waiters when the bounded queue is full", async () => {
    const gate = new AiConcurrencyGate(1, 1);
    const release = await gate.acquire(0);
    const waiting = gate.acquire(500);

    await expect(gate.acquire(500)).rejects.toMatchObject({ statusCode: 503, code: "AI_BUSY" });
    release();
    const releaseWaiting = await waiting;
    releaseWaiting();
    expect(gate.activeCount).toBe(0);
  });
});
