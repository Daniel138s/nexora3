import { logger } from "./infrastructure/logger.js";
import { prisma } from "./infrastructure/prisma.js";
import { startAssistantScheduler } from "./modules/push/push-scheduler.js";
import { aiUsageLedger } from "./modules/ai/usage-ledger.js";
import { pruneExpiredAuthTokens } from "./modules/auth/auth-security.service.js";
import { pruneExpiredRateLimitBuckets } from "./infrastructure/rate-limit-cleanup.js";
import { expireSubscriptions } from "./modules/billing/billing.service.js";
import { pruneEmailOutbox, startAuthEmailOutboxWorker } from "./modules/auth/email-outbox.worker.js";
import { startCalendarSyncWorker } from "./modules/calendar/calendar.worker.js";
import { startScheduleReplanWorker } from "./modules/schedule/schedule-replan.worker.js";
import { pruneExpiredCalendarOAuthStates, pruneOldCalendarEvents } from "./modules/calendar/calendar.service.js";
import { pruneWorkflowHistory } from "./modules/workflows/workflow.worker.js";
import { pruneOldReadNotifications } from "./modules/notifications/notification.service.js";
import { startTaskRecurrenceWorker } from "./modules/recurrence/task-recurrence.worker.js";
import { expirePendingActions, recoverStaleExecutingActions } from "./modules/ai/agent-run.service.js";
import { pruneExpiredDialogueStates } from "./modules/ai/dialogue-state.repository.js";
import { expireStaleSchedulePlanProposals } from "./modules/my-work/scheduling.service.js";

const stopAssistantScheduler = startAssistantScheduler();
const stopAuthEmailOutboxWorker = startAuthEmailOutboxWorker();
const stopCalendarSyncWorker = startCalendarSyncWorker();
const stopScheduleReplanWorker = startScheduleReplanWorker();
const stopTaskRecurrenceWorker = startTaskRecurrenceWorker();
let shuttingDown = false;
let usageCleanupRunning = false;
let authCleanupRunning = false;
let billingCleanupRunning = false;
let aiArtifactCleanupRunning = false;

async function cleanupAiUsageEvents() {
  if (usageCleanupRunning) return;
  usageCleanupRunning = true;
  try {
    const deleted = await aiUsageLedger.pruneOldEvents();
    if (deleted > 0) logger.info({ deleted }, "Expired AI usage events pruned");
  } catch (error) {
    logger.error({ error }, "AI usage retention cleanup failed");
  } finally {
    usageCleanupRunning = false;
  }
}


async function cleanupExpiredAiArtifacts() {
  if (aiArtifactCleanupRunning) return;
  aiArtifactCleanupRunning = true;
  try {
    const [recoveredActions, expiredActions, proposals, dialogueStates] = await Promise.all([
      recoverStaleExecutingActions(),
      expirePendingActions(),
      expireStaleSchedulePlanProposals(),
      pruneExpiredDialogueStates(),
    ]);
    if (recoveredActions > 0 || expiredActions > 0 || proposals > 0 || dialogueStates > 0) {
      logger.info(
        {
          recoveredInterruptedActions: recoveredActions,
          expiredPendingActions: expiredActions,
          expiredScheduleProposals: proposals,
          prunedDialogueStates: dialogueStates,
        },
        "AI action recovery and artifact expiration completed",
      );
    }
  } catch (error) {
    logger.error({ err: error }, "AI artifact expiration cleanup failed");
  } finally {
    aiArtifactCleanupRunning = false;
  }
}

async function cleanupExpiredSubscriptions() {
  if (billingCleanupRunning) return;
  billingCleanupRunning = true;
  try {
    const expired = await expireSubscriptions();
    if (expired > 0) logger.info({ expired }, "Expired subscriptions transitioned to expired state");
  } catch (error) {
    logger.error({ err: error }, "Subscription expiration cleanup failed");
  } finally {
    billingCleanupRunning = false;
  }
}

async function cleanupAuthSecurityData() {
  if (authCleanupRunning) return;
  authCleanupRunning = true;
  try {
    const [tokens, buckets, emailMessages, calendarStates, calendarEvents, workflowEvents, notifications] = await Promise.all([
      pruneExpiredAuthTokens(),
      pruneExpiredRateLimitBuckets(),
      pruneEmailOutbox(),
      pruneExpiredCalendarOAuthStates(),
      pruneOldCalendarEvents(),
      pruneWorkflowHistory(),
      pruneOldReadNotifications(),
    ]);
    if (tokens > 0 || buckets > 0 || emailMessages > 0 || calendarStates > 0 || calendarEvents > 0 || workflowEvents > 0 || notifications > 0) {
      logger.info({ expiredAuthTokens: tokens, expiredRateLimitBuckets: buckets, expiredEmailOutboxMessages: emailMessages, expiredCalendarOAuthStates: calendarStates, expiredCalendarEvents: calendarEvents, expiredWorkflowEvents: workflowEvents, expiredNotifications: notifications }, "Expired security and integration data pruned");
    }
  } catch (error) {
    logger.error({ err: error }, "Authentication security cleanup failed");
  } finally {
    authCleanupRunning = false;
  }
}

void cleanupAiUsageEvents();
void cleanupAuthSecurityData();
void cleanupExpiredSubscriptions();
void cleanupExpiredAiArtifacts();
const aiArtifactCleanupTimer = setInterval(() => void cleanupExpiredAiArtifacts(), 60 * 1000);
aiArtifactCleanupTimer.unref();
const usageCleanupTimer = setInterval(() => void cleanupAiUsageEvents(), 24 * 60 * 60 * 1000);
usageCleanupTimer.unref();
const authCleanupTimer = setInterval(() => void cleanupAuthSecurityData(), 60 * 60 * 1000);
authCleanupTimer.unref();
const billingCleanupTimer = setInterval(() => void cleanupExpiredSubscriptions(), 5 * 60 * 1000);
billingCleanupTimer.unref();

logger.info("NEXORA Assistant Scheduler process started");

async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, "Assistant Scheduler shutdown started");

  const forceExit = setTimeout(() => {
    logger.error("Assistant Scheduler shutdown timed out");
    process.exit(1);
  }, 30_000);
  forceExit.unref();

  try {
    clearInterval(aiArtifactCleanupTimer);
    clearInterval(usageCleanupTimer);
    clearInterval(authCleanupTimer);
    clearInterval(billingCleanupTimer);
    await stopAssistantScheduler();
    await stopAuthEmailOutboxWorker();
    await stopCalendarSyncWorker();
    await stopScheduleReplanWorker();
    await stopTaskRecurrenceWorker();
    await prisma.$disconnect();
    clearTimeout(forceExit);
    process.exit(0);
  } catch (error) {
    logger.error({ err: error }, "Assistant Scheduler shutdown failed");
    process.exit(1);
  }
}

process.once("SIGTERM", () => void shutdown("SIGTERM"));
process.once("SIGINT", () => void shutdown("SIGINT"));
