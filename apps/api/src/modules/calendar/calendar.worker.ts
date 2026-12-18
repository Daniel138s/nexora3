import { logger } from "../../infrastructure/logger.js";
import { processCalendarSyncJobs, renewCalendarWatches, syncDueCalendarConnections } from "./calendar.service.js";

export function startCalendarSyncWorker(pollMs = 60_000, pushPollMs = 1_000) {
  let stopped = false;
  let polling = false;
  let pushing = false;
  let renewing = false;

  const tickPolling = async () => {
    if (stopped || polling) return;
    polling = true;
    try {
      const result = await syncDueCalendarConnections();
      if (result.synced > 0) logger.info(result, "Scheduled fallback calendar sync completed");
    } catch (error) {
      logger.error({ err: error }, "Calendar fallback sync tick failed");
    } finally {
      polling = false;
    }
  };

  const tickPush = async () => {
    if (stopped || pushing) return;
    pushing = true;
    try {
      const result = await processCalendarSyncJobs(1);
      if (result.processed > 0) logger.info(result, "Push-triggered calendar sync job completed");
    } catch (error) {
      logger.error({ err: error }, "Calendar push sync worker tick failed");
    } finally {
      pushing = false;
    }
  };

  const tickRenewal = async () => {
    if (stopped || renewing) return;
    renewing = true;
    try {
      const result = await renewCalendarWatches();
      if (result.renewed > 0) logger.info(result, "Calendar push watches renewed");
    } catch (error) {
      logger.error({ err: error }, "Calendar watch renewal tick failed");
    } finally {
      renewing = false;
    }
  };

  void tickPolling();
  void tickPush();
  void tickRenewal();
  const pollTimer = setInterval(() => void tickPolling(), pollMs);
  const pushTimer = setInterval(() => void tickPush(), pushPollMs);
  const renewalTimer = setInterval(() => void tickRenewal(), 60_000);
  pollTimer.unref();
  pushTimer.unref();
  renewalTimer.unref();
  return async () => {
    stopped = true;
    clearInterval(pollTimer);
    clearInterval(pushTimer);
    clearInterval(renewalTimer);
    while (polling || pushing || renewing) await new Promise((resolve) => setTimeout(resolve, 25));
  };
}
