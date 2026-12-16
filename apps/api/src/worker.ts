import { logger } from "./infrastructure/logger.js";
import { prisma } from "./infrastructure/prisma.js";
import { startAgentWorker } from "./modules/ai/agent-worker.js";
import { startWorkflowWorker } from "./modules/workflows/workflow.worker.js";

const stopAgentWorker = startAgentWorker();
const stopWorkflowWorker = startWorkflowWorker();
let shuttingDown = false;

logger.info("NEXORA background workers started");

async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, "Agent Worker shutdown started");

  const forceExit = setTimeout(() => {
    logger.error("Agent Worker shutdown timed out");
    process.exit(1);
  }, 60_000);
  forceExit.unref();

  try {
    await stopAgentWorker();
    await stopWorkflowWorker();
    await prisma.$disconnect();
    clearTimeout(forceExit);
    process.exit(0);
  } catch (error) {
    logger.error({ err: error }, "Agent Worker shutdown failed");
    process.exit(1);
  }
}

process.once("SIGTERM", () => void shutdown("SIGTERM"));
process.once("SIGINT", () => void shutdown("SIGINT"));
