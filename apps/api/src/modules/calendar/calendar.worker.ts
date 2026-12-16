import { logger } from "../../infrastructure/logger.js";
import { syncDueCalendarConnections } from "./calendar.service.js";

export function startCalendarSyncWorker(pollMs = 60_000) {
  let stopped = false;
  let running = false;

  const tick = async () => {
    if (stopped || running) return;
    running = true;
    try {
      const result = await syncDueCalendarConnections();
      if (result.synced > 0) logger.info(result, "Scheduled calendar connections synchronized");
    } catch (error) {
      logger.error({ err: error }, "Calendar sync scheduler tick failed");
    } finally {
      running = false;
    }
  };

  void tick();
  const timer = setInterval(() => void tick(), pollMs);
  timer.unref();
  return async () => {
    stopped = true;
    clearInterval(timer);
    while (running) await new Promise((resolve) => setTimeout(resolve, 25));
  };
}
