import { describe, expect, it } from "vitest";
import { AppError } from "../../common/errors/app-error.js";
import type { AiProvider } from "./provider.js";
import {
  AiProviderCircuitBreaker,
  classifyProviderFailure,
  providerCircuitKey,
} from "./provider-resilience.js";

function provider(name: string, model = "test-model"): AiProvider {
  return {
    name,
    model,
    async generateStructured() {
      return { value: {} };
    },
    async converse() {
      return { text: "ok", toolCalls: [] };
    },
  };
}

describe("AI provider resilience", () => {
  it("opens after the configured number of availability failures", () => {
    const breaker = new AiProviderCircuitBreaker({ failureThreshold: 2, openDurationMs: 5_000, now: () => 10_000 });
    const key = providerCircuitKey(provider("gapgpt"));
    const first = breaker.acquire(key)!;
    const second = breaker.acquire(key)!;

    expect(breaker.recordFailure(first)).toBe(false);
    expect(breaker.recordFailure(second)).toBe(true);
    expect(breaker.snapshot(key)).toEqual({ state: "open", failures: 2, retryAt: 15_000 });
    expect(breaker.acquire(key)).toBeUndefined();
  });

  it("allows exactly one half-open probe after the cooldown", () => {
    let now = 1_000;
    const breaker = new AiProviderCircuitBreaker({ failureThreshold: 1, openDurationMs: 2_000, now: () => now });
    const key = "gapgpt:fast-model";
    const failed = breaker.acquire(key)!;
    breaker.recordFailure(failed);

    now = 3_000;
    const probe = breaker.acquire(key);
    expect(probe?.halfOpen).toBe(true);
    expect(breaker.acquire(key)).toBeUndefined();
    expect(breaker.snapshot(key).state).toBe("half_open");
  });

  it("reopens after a failed half-open probe and closes after a successful probe", () => {
    let now = 0;
    const breaker = new AiProviderCircuitBreaker({ failureThreshold: 1, openDurationMs: 1_000, now: () => now });
    const key = "gapgpt:balanced-model";
    breaker.recordFailure(breaker.acquire(key)!);

    now = 1_000;
    const failedProbe = breaker.acquire(key)!;
    expect(breaker.recordFailure(failedProbe)).toBe(true);
    expect(breaker.snapshot(key).state).toBe("open");

    now = 2_000;
    const successfulProbe = breaker.acquire(key)!;
    breaker.recordSuccess(successfulProbe);
    expect(breaker.snapshot(key)).toEqual({ state: "closed", failures: 0, retryAt: null });
  });

  it("does not let a stale in-flight success close a circuit opened by newer failures", () => {
    const breaker = new AiProviderCircuitBreaker({ failureThreshold: 1, openDurationMs: 1_000, now: () => 10 });
    const key = "gapgpt:model-a";
    const olderRequest = breaker.acquire(key)!;
    const failingRequest = breaker.acquire(key)!;

    breaker.recordFailure(failingRequest);
    breaker.recordSuccess(olderRequest);

    expect(breaker.snapshot(key).state).toBe("open");
  });

  it("keeps model-specific circuits independent", () => {
    const breaker = new AiProviderCircuitBreaker({ failureThreshold: 1, now: () => 0 });
    const first = provider("gapgpt", "fast-model");
    const second = provider("gapgpt", "reasoning-model");
    breaker.recordFailure(breaker.acquire(providerCircuitKey(first))!);

    expect(breaker.snapshot(providerCircuitKey(first)).state).toBe("open");
    expect(breaker.snapshot(providerCircuitKey(second)).state).toBe("closed");
  });

  it("fails over for provider availability errors but not cancellation or oversized context", () => {
    expect(classifyProviderFailure(new AppError("offline", 503, { code: "AI_UNAVAILABLE" }))).toEqual({
      failover: true,
      circuitFailure: true,
    });
    expect(classifyProviderFailure(new AppError("too large", 413, { code: "AI_CONTEXT_TOO_LARGE" }))).toEqual({
      failover: false,
      circuitFailure: false,
    });
    expect(classifyProviderFailure(new AppError("cancelled", 499, { code: "AI_CANCELLED" }))).toEqual({
      failover: false,
      circuitFailure: false,
    });
  });

  it("allows semantic/model-output failures to fail over without poisoning availability health", () => {
    expect(classifyProviderFailure(new AppError("bad output", 502, { code: "AI_BAD_RESPONSE" }))).toEqual({
      failover: true,
      circuitFailure: false,
    });
    expect(classifyProviderFailure(new AppError("missing tool", 502, { code: "AI_REQUIRED_TOOL_NOT_CALLED" }))).toEqual({
      failover: true,
      circuitFailure: false,
    });
  });
});
