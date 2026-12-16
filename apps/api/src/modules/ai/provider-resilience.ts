import { AppError } from "../../common/errors/app-error.js";
import type { AiProvider } from "./provider.js";

export type ProviderCircuitState = "closed" | "open" | "half_open";
export type ProviderCircuitLease = {
  key: string;
  generation: number;
  halfOpen: boolean;
};

export type ProviderFailureDisposition = {
  /** Whether another configured provider may safely be attempted. */
  failover: boolean;
  /** Whether this outcome contributes to provider availability health. */
  circuitFailure: boolean;
};

const NEUTRAL_PROVIDER_OUTCOMES = new Set([
  "AI_BAD_RESPONSE",
  "AI_REQUIRED_TOOL_NOT_CALLED",
  "AI_TPM_REQUEST_TOO_LARGE",
]);

type CircuitEntry = {
  failures: number;
  openedAt?: number;
  probeInFlight: boolean;
  generation: number;
};

export type ProviderCircuitBreakerOptions = {
  enabled?: boolean;
  failureThreshold?: number;
  openDurationMs?: number;
  now?: () => number;
};

/**
 * Process-local provider circuit breaker.
 *
 * This deliberately protects one API/worker process only. It is not a
 * distributed health registry; a shared circuit store can be added later if
 * measured multi-replica behavior justifies it. Generation numbers prevent a
 * late success from an older in-flight request from closing a newer open
 * circuit.
 */
export class AiProviderCircuitBreaker {
  private readonly entries = new Map<string, CircuitEntry>();
  private readonly enabled: boolean;
  private readonly failureThreshold: number;
  private readonly openDurationMs: number;
  private readonly now: () => number;

  constructor(options: ProviderCircuitBreakerOptions = {}) {
    this.enabled = options.enabled ?? true;
    this.failureThreshold = options.failureThreshold ?? 3;
    this.openDurationMs = options.openDurationMs ?? 30_000;
    this.now = options.now ?? Date.now;

    if (!Number.isInteger(this.failureThreshold) || this.failureThreshold < 1) {
      throw new Error("Provider circuit-breaker failure threshold must be a positive integer");
    }
    if (!Number.isInteger(this.openDurationMs) || this.openDurationMs < 1) {
      throw new Error("Provider circuit-breaker open duration must be a positive integer");
    }
  }

  acquire(key: string): ProviderCircuitLease | undefined {
    if (!this.enabled) return { key, generation: 0, halfOpen: false };
    const entry = this.getOrCreate(key);
    if (entry.openedAt === undefined) {
      return { key, generation: entry.generation, halfOpen: false };
    }

    if (this.now() - entry.openedAt < this.openDurationMs || entry.probeInFlight) return undefined;
    entry.probeInFlight = true;
    return { key, generation: entry.generation, halfOpen: true };
  }

  /** Returns true only when this failure transitions the provider to open. */
  recordFailure(lease: ProviderCircuitLease): boolean {
    if (!this.enabled) return false;
    const entry = this.entries.get(lease.key);
    if (!entry || entry.generation !== lease.generation) return false;

    if (lease.halfOpen) {
      if (!entry.probeInFlight) return false;
      this.open(entry);
      return true;
    }

    entry.failures += 1;
    if (entry.failures < this.failureThreshold) return false;
    this.open(entry);
    return true;
  }

  /** A successful provider response closes the circuit and invalidates older leases. */
  recordSuccess(lease: ProviderCircuitLease): void {
    if (!this.enabled) return;
    const entry = this.entries.get(lease.key);
    if (!entry || entry.generation !== lease.generation) return;
    if (lease.halfOpen && !entry.probeInFlight) return;

    entry.failures = 0;
    delete entry.openedAt;
    entry.probeInFlight = false;
    entry.generation += 1;
  }

  /** Release a half-open probe when the outcome says nothing about availability. */
  release(lease: ProviderCircuitLease): void {
    if (!this.enabled || !lease.halfOpen) return;
    const entry = this.entries.get(lease.key);
    if (!entry || entry.generation !== lease.generation) return;
    entry.probeInFlight = false;
  }

  snapshot(key: string): { state: ProviderCircuitState; failures: number; retryAt: number | null } {
    const entry = this.entries.get(key);
    if (!entry || entry.openedAt === undefined) {
      return { state: "closed", failures: entry?.failures ?? 0, retryAt: null };
    }
    const retryAt = entry.openedAt + this.openDurationMs;
    return {
      state: this.now() >= retryAt ? "half_open" : "open",
      failures: entry.failures,
      retryAt,
    };
  }

  reset(key?: string): void {
    if (key) this.entries.delete(key);
    else this.entries.clear();
  }

  private getOrCreate(key: string): CircuitEntry {
    let entry = this.entries.get(key);
    if (!entry) {
      entry = { failures: 0, probeInFlight: false, generation: 0 };
      this.entries.set(key, entry);
    }
    return entry;
  }

  private open(entry: CircuitEntry): void {
    entry.openedAt = this.now();
    entry.probeInFlight = false;
    entry.generation += 1;
  }
}

/** Provider and model are both part of the health key: one broken model must not disable another. */
export function providerCircuitKey(provider: Pick<AiProvider, "name" | "model">): string {
  return `${provider.name}:${provider.model ?? "default"}`;
}

/**
 * Only provider-shaped failures trigger failover. Cancellation, oversized
 * context and unexpected programming errors do not fan out to other vendors.
 * A malformed model response may fail over, but does not count as an
 * availability failure for circuit-breaker purposes.
 */
export function classifyProviderFailure(error: unknown): ProviderFailureDisposition {
  if (!(error instanceof AppError)) return { failover: false, circuitFailure: false };
  if (error.code === "AI_CANCELLED" || error.code === "AI_CONTEXT_TOO_LARGE") {
    return { failover: false, circuitFailure: false };
  }

  const failover = error.statusCode === 429 || error.statusCode >= 500;
  if (!failover) return { failover: false, circuitFailure: false };

  return {
    failover: true,
    circuitFailure: !NEUTRAL_PROVIDER_OUTCOMES.has(error.code),
  };
}
