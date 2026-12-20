import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { AppError } from "../../common/errors/app-error.js";
import { AiConcurrencyGate } from "./concurrency-gate.js";
import type { AiProvider, ConverseRequest } from "./provider.js";
import { AiGateway } from "./gateway.js";
import { AiProviderCircuitBreaker } from "./provider-resilience.js";

vi.mock("./usage-ledger.js", () => ({
  aiUsageLedger: { reserve: vi.fn(), recordSuccess: vi.fn(), recordFailure: vi.fn() },
  recordUsageSafely: vi.fn(async (operation: () => Promise<unknown>) => operation()),
}));

function successProvider(name: string): AiProvider {
  return {
    name,
    model: `${name}-test-model`,
    async generateStructured() {
      return { value: { ok: true } };
    },
    async converse() {
      return { text: `response from ${name}`, toolCalls: [] };
    },
  };
}

const request: ConverseRequest = {
  system: "Be helpful.",
  messages: [{ role: "user", text: "Hello" }],
  tools: [],
};

describe("AiGateway provider circuit integration", () => {
  it("resolves the provider chain for the selected adaptive chat profile", async () => {
    const provider = successProvider("profile-provider");
    const resolveProviders = vi.fn((_profile: "fast" | "balanced" | "reasoning", _purpose: "chat" | "agent") => [provider]);
    const ledger = {
      reserve: vi.fn(async (userId: string, requestId: string) => ({ userId, requestId, day: new Date("2026-12-06T00:00:00.000Z") })),
      recordSuccess: vi.fn(async () => undefined),
      recordFailure: vi.fn(async () => undefined),
    };
    const gateway = new AiGateway({
      resolveProviders,
      concurrencyGate: new AiConcurrencyGate(1, 0),
      circuitBreaker: new AiProviderCircuitBreaker({ enabled: false }),
      usageLedger: ledger,
    });

    const result = await gateway.converse("user-1", "chat", request, { routingProfile: "fast" });

    expect(result.text).toBe("response from profile-provider");
    expect(resolveProviders).toHaveBeenCalledWith("fast", "chat");
    expect(ledger.reserve).toHaveBeenCalledWith("user-1", expect.any(String), expect.objectContaining({ routingProfile: "fast" }));
  });

  it("forwards cancellation signals to structured providers", async () => {
    const controller = new AbortController();
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => { markStarted = resolve; });
    const provider: AiProvider = {
      ...successProvider("structured-cancel-provider"),
      async generateStructured(request) {
        markStarted();
        return new Promise((_resolve, reject) => {
          request.signal?.addEventListener("abort", () => reject(new AppError("Cancelled", 499, { code: "AI_CANCELLED" })), { once: true });
        });
      },
    };
    const ledger = {
      reserve: vi.fn(async (userId: string, requestId: string) => ({ userId, requestId, day: new Date("2026-12-06T00:00:00.000Z") })),
      recordSuccess: vi.fn(async () => undefined),
      recordFailure: vi.fn(async () => undefined),
    };
    const gateway = new AiGateway({
      resolveProviders: () => [provider],
      concurrencyGate: new AiConcurrencyGate(1, 0),
      circuitBreaker: new AiProviderCircuitBreaker({ enabled: false }),
      usageLedger: ledger,
    });

    const pending = gateway.generateStructured("user-1", "goal_plan", {
      name: "goal_plan",
      description: "Generate a reviewable goal plan",
      system: "system",
      prompt: "Plan deep learning.",
      schema: z.object({ ok: z.boolean() }),
      signal: controller.signal,
    });
    await started;
    controller.abort();
    await expect(pending).rejects.toMatchObject({ statusCode: 499, code: "AI_CANCELLED" });
  });

  it("resolves Agent Center requests against the independent agent model profile", async () => {
    const provider = successProvider("agent-profile-provider");
    const resolveProviders = vi.fn((_profile: "fast" | "balanced" | "reasoning", _purpose: "chat" | "agent") => [provider]);
    const ledger = {
      reserve: vi.fn(async (userId: string, requestId: string) => ({ userId, requestId, day: new Date("2026-12-06T00:00:00.000Z") })),
      recordSuccess: vi.fn(async () => undefined),
      recordFailure: vi.fn(async () => undefined),
    };
    const gateway = new AiGateway({
      resolveProviders,
      concurrencyGate: new AiConcurrencyGate(1, 0),
      circuitBreaker: new AiProviderCircuitBreaker({ enabled: false }),
      usageLedger: ledger,
    });

    await gateway.converse("user-1", "agent", request, { routingProfile: "fast" });

    expect(resolveProviders).toHaveBeenCalledWith("fast", "agent");
    expect(ledger.reserve).toHaveBeenCalledWith("user-1", expect.any(String), expect.objectContaining({ routingProfile: "fast" }));
  });

  it("attaches Agent Center model usage to the durable mission id", async () => {
    const provider = successProvider("agent-provider");
    const ledger = {
      reserve: vi.fn(async (userId: string, requestId: string, correlation?: { agentRunId?: string }) => ({
        userId,
        requestId,
        day: new Date("2026-12-06T00:00:00.000Z"),
        ...(correlation?.agentRunId ? { agentRunId: correlation.agentRunId } : {}),
      })),
      recordSuccess: vi.fn(async () => undefined),
      recordFailure: vi.fn(async () => undefined),
    };
    const gateway = new AiGateway({
      resolveProviders: () => [provider],
      concurrencyGate: new AiConcurrencyGate(1, 0),
      circuitBreaker: new AiProviderCircuitBreaker({ enabled: false }),
      usageLedger: ledger,
    });

    await gateway.converse("user-1", "agent", request, { agentRunId: "00000000-0000-7000-8000-000000000001" });

    expect(ledger.reserve).toHaveBeenCalledWith(
      "user-1",
      expect.any(String),
      expect.objectContaining({ agentRunId: "00000000-0000-7000-8000-000000000001" }),
    );
  });

  it("skips an open primary provider and serves requests through the configured fallback", async () => {
    const primary: AiProvider = {
      ...successProvider("primary"),
      async converse() {
        throw new AppError("Provider unavailable", 503, { code: "AI_UNAVAILABLE" });
      },
    };
    const fallback = successProvider("fallback");
    const primaryCall = vi.spyOn(primary, "converse");
    const fallbackCall = vi.spyOn(fallback, "converse");
    const ledger = {
      reserve: vi.fn(async (userId: string, requestId: string) => ({ userId, requestId, day: new Date("2026-12-06T00:00:00.000Z") })),
      recordSuccess: vi.fn(async () => undefined),
      recordFailure: vi.fn(async () => undefined),
    };
    const breaker = new AiProviderCircuitBreaker({ failureThreshold: 1, openDurationMs: 30_000 });
    const gateway = new AiGateway({
      resolveProviders: () => [primary, fallback],
      concurrencyGate: new AiConcurrencyGate(1, 0),
      circuitBreaker: breaker,
      usageLedger: ledger,
    });

    const first = await gateway.converse("user-1", "chat", request);
    const second = await gateway.converse("user-1", "chat", request);

    expect(first.text).toBe("response from fallback");
    expect(second.text).toBe("response from fallback");
    expect(primaryCall).toHaveBeenCalledTimes(1);
    expect(fallbackCall).toHaveBeenCalledTimes(2);
    // First call attempts primary + fallback; second call skips the open primary.
    expect(ledger.reserve).toHaveBeenCalledTimes(3);
    expect(ledger.recordSuccess).toHaveBeenCalledTimes(2);
    expect(ledger.recordFailure).toHaveBeenCalledTimes(1);
  });

  it("does not charge a model request when every configured provider circuit is open", async () => {
    const primary: AiProvider = {
      ...successProvider("primary"),
      async converse() {
        throw new AppError("Provider unavailable", 503, { code: "AI_UNAVAILABLE" });
      },
    };
    const ledger = {
      reserve: vi.fn(async (userId: string, requestId: string) => ({ userId, requestId, day: new Date("2026-12-06T00:00:00.000Z") })),
      recordSuccess: vi.fn(async () => undefined),
      recordFailure: vi.fn(async () => undefined),
    };
    const gateway = new AiGateway({
      resolveProviders: () => [primary],
      concurrencyGate: new AiConcurrencyGate(1, 0),
      circuitBreaker: new AiProviderCircuitBreaker({ failureThreshold: 1, openDurationMs: 30_000 }),
      usageLedger: ledger,
    });

    await expect(gateway.converse("user-1", "chat", request)).rejects.toMatchObject({ code: "AI_UNAVAILABLE" });
    await expect(gateway.converse("user-1", "chat", request)).rejects.toMatchObject({ code: "AI_PROVIDER_CIRCUIT_OPEN" });
    expect(ledger.reserve).toHaveBeenCalledTimes(1);
    expect(ledger.recordFailure).toHaveBeenCalledTimes(1);
  });

  it("does not open a provider circuit for malformed model output when fallback is available", async () => {
    const primary: AiProvider = {
      ...successProvider("primary"),
      async converse() {
        throw new AppError("Malformed model output", 502, { code: "AI_BAD_RESPONSE" });
      },
    };
    const fallback = successProvider("fallback");
    const ledger = {
      reserve: vi.fn(async (userId: string, requestId: string) => ({ userId, requestId, day: new Date("2026-12-06T00:00:00.000Z") })),
      recordSuccess: vi.fn(async () => undefined),
      recordFailure: vi.fn(async () => undefined),
    };
    const breaker = new AiProviderCircuitBreaker({ failureThreshold: 1, openDurationMs: 30_000 });
    const gateway = new AiGateway({
      resolveProviders: () => [primary, fallback],
      concurrencyGate: new AiConcurrencyGate(1, 0),
      circuitBreaker: breaker,
      usageLedger: ledger,
    });

    await gateway.converse("user-1", "chat", request);
    await gateway.converse("user-1", "chat", request);

    expect(breaker.snapshot("primary:primary-test-model").state).toBe("closed");
  });
});
