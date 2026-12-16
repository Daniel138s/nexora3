import { createApp } from "./app.js";
import { env } from "./config/env.js";
import { logger } from "./infrastructure/logger.js";
import { prisma } from "./infrastructure/prisma.js";
import { aiGateway } from "./modules/ai/gateway.js";

const server = createApp().listen(env.PORT, "0.0.0.0", () => {
  logger.info(
    { port: env.PORT, environment: env.NODE_ENV, ...aiGateway.runtimeInfo() },
    `NEXORA API listening on port ${env.PORT}`,
  );
});

let shuttingDown = false;

async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, "API shutdown started");

  const forceExit = setTimeout(() => {
    logger.error("API shutdown timed out; closing remaining connections");
    server.closeAllConnections();
    process.exit(1);
  }, 15_000);
  forceExit.unref();

  server.close(async (error) => {
    if (error) logger.error({ err: error }, "HTTP server close failed");
    try {
      await prisma.$disconnect();
    } catch (disconnectError) {
      logger.error({ err: disconnectError }, "Database disconnect failed");
    } finally {
      clearTimeout(forceExit);
      process.exit(error ? 1 : 0);
    }
  });
}

process.once("SIGTERM", () => void shutdown("SIGTERM"));
process.once("SIGINT", () => void shutdown("SIGINT"));
