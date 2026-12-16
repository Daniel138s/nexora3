import { env } from "../../config/env.js";
import { logger } from "../../infrastructure/logger.js";
import { prisma } from "../../infrastructure/prisma.js";
import { processQueuedAgentRun, recoverStaleAgentRuns, recoverStaleExecutingActions } from "./agent-run.service.js";

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Durable PostgreSQL-backed Agent Center dispatcher.
 * The queue of record is AgentRun.status='queued'; no in-memory queue owns jobs.
 * Atomic status transition in processQueuedAgentRun protects against duplicate claims
 * when multiple API instances poll the same database.
 */
export function startAgentWorker() {
  let stopping = false;
  let pollPromise: Promise<void> | null = null;
  const inFlight = new Set<Promise<void>>();
  let lastRecoveryAt = 0;

  async function poll() {
    if (stopping) return;
    if (Date.now() - lastRecoveryAt >= 60_000) {
      const [recoveredRuns, recoveredActions] = await Promise.all([
        recoverStaleAgentRuns(),
        recoverStaleExecutingActions(),
      ]);
      lastRecoveryAt = Date.now();
      if (recoveredRuns > 0) logger.warn({ recovered: recoveredRuns }, "Interrupted Agent Center missions were safely closed");
      if (recoveredActions > 0) logger.warn({ recovered: recoveredActions }, "Interrupted AI action executions were closed without replay");
    }
    const slots = env.AGENT_WORKER_CONCURRENCY - inFlight.size;
    if (slots <= 0) return;

    const queued = await prisma.agentRun.findMany({
      where: { status: "queued" },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: slots,
      select: { id: true, userId: true },
    });

    for (const run of queued) {
      if (stopping || inFlight.size >= env.AGENT_WORKER_CONCURRENCY) break;
      const task = processQueuedAgentRun(run.id, run.userId)
        .catch((error) => {
          logger.error({ err: error, runId: run.id }, "Agent worker failed to process queued mission");
        })
        .finally(() => inFlight.delete(task));
      inFlight.add(task);
    }
  }

  async function loop() {
    while (!stopping) {
      try {
        await poll();
      } catch (error) {
        logger.error({ err: error }, "Agent worker poll failed; will retry");
      }
      if (!stopping) await sleep(env.AGENT_WORKER_POLL_MS);
    }
  }

  pollPromise = loop();
  logger.info(
    { pollMs: env.AGENT_WORKER_POLL_MS, concurrency: env.AGENT_WORKER_CONCURRENCY },
    "Agent Center durable worker started",
  );

  return async function stopAgentWorker() {
    stopping = true;
    await pollPromise;
    await Promise.allSettled([...inFlight]);
    logger.info("Agent Center worker stopped");
  };
}
