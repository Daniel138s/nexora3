import { AppError } from "../../common/errors/app-error.js";

type Release = () => void;
type Waiter = {
  resolve: (release: Release) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  signal?: AbortSignal;
  onAbort?: () => void;
};

/**
 * A small FIFO, per-process concurrency gate for outbound model calls.
 * It protects a single API/worker process from unbounded upstream concurrency.
 * It is intentionally not presented as a distributed limit: multi-replica
 * deployments still need a shared store/provider-side quota for global limits.
 */
export class AiConcurrencyGate {
  private active = 0;
  private readonly waiters: Waiter[] = [];

  constructor(
    private readonly limit: number,
    private readonly maxQueued: number = 64,
  ) {
    if (!Number.isInteger(limit) || limit < 1) {
      throw new Error("AI concurrency limit must be a positive integer");
    }
    if (!Number.isInteger(maxQueued) || maxQueued < 0) {
      throw new Error("AI maximum queue length must be a non-negative integer");
    }
  }

  acquire(waitMs: number, signal?: AbortSignal): Promise<Release> {
    if (signal?.aborted) return Promise.reject(this.cancelledError());
    if (this.active < this.limit) {
      this.active += 1;
      return Promise.resolve(this.createRelease());
    }

    if (waitMs <= 0 || this.waiters.length >= this.maxQueued) {
      return Promise.reject(this.busyError());
    }

    return new Promise<Release>((resolve, reject) => {
      const waiter: Waiter = {
        resolve,
        reject,
        ...(signal ? { signal } : {}),
        timer: setTimeout(() => {
          const index = this.waiters.indexOf(waiter);
          if (index >= 0) this.waiters.splice(index, 1);
          signal?.removeEventListener("abort", waiter.onAbort!);
          reject(this.busyError());
        }, waitMs),
      };
      if (signal) {
        waiter.onAbort = () => {
          const index = this.waiters.indexOf(waiter);
          if (index < 0) return;
          this.waiters.splice(index, 1);
          clearTimeout(waiter.timer);
          signal.removeEventListener("abort", waiter.onAbort!);
          reject(this.cancelledError());
        };
        signal.addEventListener("abort", waiter.onAbort, { once: true });
      }
      this.waiters.push(waiter);
    });
  }

  get activeCount(): number {
    return this.active;
  }

  get waitingCount(): number {
    return this.waiters.length;
  }

  private createRelease(): Release {
    let released = false;
    return () => {
      if (released) return;
      released = true;

      const next = this.waiters.shift();
      if (next) {
        clearTimeout(next.timer);
        next.signal?.removeEventListener("abort", next.onAbort!);
        // The occupied slot is handed directly to the next waiter.
        next.resolve(this.createRelease());
        return;
      }

      this.active = Math.max(0, this.active - 1);
    };
  }

  private cancelledError() {
    return new AppError("The AI request was cancelled.", 499, { code: "AI_CANCELLED" });
  }

  private busyError() {
    return new AppError(
      "The AI service is handling too many requests. Please try again shortly.",
      503,
      { code: "AI_BUSY" },
    );
  }
}
