import { randomUUID } from "node:crypto";
import { toLocalIsoDate } from "../../common/utils/time.js";
import { isLocalTimeDue } from "./push-time.js";
import { logger } from "../../infrastructure/logger.js";
import { prisma } from "../../infrastructure/prisma.js";
import { createScheduledBriefing } from "../assistant/assistant.service.js";
import { removeExpiredSubscription } from "./push.service.js";
import { isWebPushConfigured, sendWebPush, WebPushError, type PushPayload, type WebPushSubscription } from "./web-push.js";

const MAX_ATTEMPTS = 8;
const LOCK_TIMEOUT_MS = 5 * 60_000;

function localClock(date: Date, timezone: string) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);
}

async function queueDelivery(input: {
  userId: string;
  dedupeKey: string;
  payload: PushPayload;
  reminderId?: string;
  briefingId?: string;
}) {
  await prisma.$executeRaw`
    INSERT INTO "PushDelivery" ("id", "userId", "reminderId", "briefingId", "dedupeKey", "payload", "status", "attempts", "availableAt", "createdAt", "updatedAt")
    VALUES (
      ${randomUUID()}::uuid,
      ${input.userId}::uuid,
      ${input.reminderId ?? null}::uuid,
      ${input.briefingId ?? null}::uuid,
      ${input.dedupeKey},
      ${JSON.stringify(input.payload)}::jsonb,
      'pending'::"PushDeliveryStatus",
      0,
      NOW(), NOW(), NOW()
    )
    ON CONFLICT ("dedupeKey") DO NOTHING
  `;
}

async function queueDueReminders(now: Date) {
  if (!isWebPushConfigured()) return;
  const due = await prisma.reminder.findMany({
    where: {
      status: "scheduled",
      sentAt: null,
      dueAt: { lte: now },
      // Do not keep selecting the same first page after its deliveries have
      // already been queued. This prevents starvation when >200 reminders are due.
      pushDeliveries: { none: {} },
      user: {
        pushSubscriptions: { some: {} },
        OR: [
          { preferences: { is: null } },
          { preferences: { is: { remindersEnabled: true } } },
        ],
      },
    },
    include: {
      task: { select: { title: true } },
      user: { select: { preferences: { select: { remindersEnabled: true } } } },
    },
    orderBy: { dueAt: "asc" },
    take: 200,
  });

  for (const reminder of due) {
    if (reminder.user.preferences?.remindersEnabled === false) continue;
    const body = reminder.message || (reminder.task?.title ? `Related task: ${reminder.task.title}` : "Your reminder is due.");
    await queueDelivery({
      userId: reminder.userId,
      reminderId: reminder.id,
      dedupeKey: `reminder:${reminder.id}:${reminder.dueAt.getTime()}`,
      payload: { title: reminder.title, body, url: "/focus", tag: `nexora-reminder-${reminder.id}`, kind: "reminder" },
    });
  }
}

/** Complete expired running timers on the server, even when every browser tab is closed. */
export async function completeExpiredFocusSessions(now = new Date()) {
  return prisma.$executeRaw`
    UPDATE "FocusSession" s
    SET "status" = 'completed'::"FocusSessionStatus",
        "elapsedSeconds" = s."elapsedSeconds" + GREATEST(
          0,
          FLOOR(EXTRACT(EPOCH FROM (${now} - s."lastResumedAt")))
        )::INTEGER,
        "lastResumedAt" = NULL,
        "endedAt" = ${now},
        "updatedAt" = ${now}
    WHERE s."status" = 'running'::"FocusSessionStatus"
      AND s."lastResumedAt" IS NOT NULL
      AND s."elapsedSeconds" + GREATEST(
        0,
        FLOOR(EXTRACT(EPOCH FROM (${now} - s."lastResumedAt")))
      ) >= s."plannedMinutes" * 60
  `;
}

async function queueCompletedFocusSessions(now: Date) {
  if (!isWebPushConfigured()) return;
  const since = new Date(now.getTime() - 15 * 60_000);
  // Claim only sessions that do not already have a delivery row. This avoids
  // repeatedly selecting the same 100 most recent sessions on every tick.
  const sessions = await prisma.$queryRaw<Array<{ id: string; userId: string; mode: string }>>`
    SELECT fs."id", fs."userId", fs."mode"
    FROM "FocusSession" fs
    LEFT JOIN "UserPreference" up ON up."userId" = fs."userId"
    WHERE fs."status" = 'completed'::"FocusSessionStatus"
      AND fs."endedAt" >= ${since}
      AND fs."endedAt" <= ${now}
      AND COALESCE(up."remindersEnabled", TRUE) = TRUE
      AND EXISTS (
        SELECT 1 FROM "PushSubscription" ps WHERE ps."userId" = fs."userId"
      )
      AND NOT EXISTS (
        SELECT 1 FROM "PushDelivery" pd WHERE pd."dedupeKey" = 'focus:' || fs."id"::text
      )
    ORDER BY fs."endedAt" ASC
    LIMIT 100
  `;

  for (const session of sessions) {
    const body = session.mode === "focus" ? "Great work. Take a short break." : "Your break is over. Ready for the next block?";
    await queueDelivery({
      userId: session.userId,
      dedupeKey: `focus:${session.id}`,
      payload: { title: "Focus session completed", body, url: "/focus", tag: `nexora-focus-${session.id}`, kind: "focus" },
    });
  }
}

async function queueScheduledBriefings(now: Date) {
  const users = await prisma.$queryRaw<Array<{
    userId: string;
    timezone: string;
    locale: string;
    remindersEnabled: boolean;
    morningBriefingEnabled: boolean;
    morningBriefingTime: string;
    eveningReviewEnabled: boolean;
    eveningReviewTime: string;
    hasSubscription: boolean;
  }>>`
    SELECT up."userId", u."timezone", up."locale", up."remindersEnabled", up."morningBriefingEnabled", up."morningBriefingTime",
           up."eveningReviewEnabled", up."eveningReviewTime",
           EXISTS (SELECT 1 FROM "PushSubscription" ps WHERE ps."userId" = up."userId") AS "hasSubscription"
    FROM "UserPreference" up
    INNER JOIN "User" u ON u."id" = up."userId"
    WHERE up."remindersEnabled" = TRUE
      AND (up."morningBriefingEnabled" = TRUE OR up."eveningReviewEnabled" = TRUE)
  `;

  for (const user of users) {
    const currentTime = localClock(now, user.timezone);
    const localDate = toLocalIsoDate(now, user.timezone);
    const dueKinds: Array<{ kind: "morning" | "evening"; time: string; enabled: boolean }> = [
      { kind: "morning", time: user.morningBriefingTime, enabled: user.morningBriefingEnabled },
      { kind: "evening", time: user.eveningReviewTime, enabled: user.eveningReviewEnabled },
    ];

    for (const config of dueKinds) {
      if (!config.enabled || !isLocalTimeDue(currentTime, config.time)) continue;
      const briefingId = await createScheduledBriefing(user.userId, config.kind, now);
      if (!briefingId || !user.hasSubscription || !isWebPushConfigured()) continue;

      const briefing = await prisma.$queryRaw<Array<{ title: string; body: string }>>`
        SELECT "title", "body" FROM "AssistantBriefing" WHERE "id" = ${briefingId}::uuid AND "userId" = ${user.userId}::uuid
      `;
      const record = briefing[0];
      if (!record) continue;
      await queueDelivery({
        userId: user.userId,
        briefingId,
        dedupeKey: `briefing:${user.userId}:${config.kind}:${localDate}`,
        payload: {
          title: record.title,
          body: record.body,
          url: "/assistant",
          tag: `nexora-briefing-${config.kind}-${localDate}`,
          kind: `briefing-${config.kind}`,
        },
      });
    }
  }
}

type DeliveryRow = {
  id: string;
  userId: string;
  reminderId: string | null;
  briefingId: string | null;
  payload: PushPayload;
  attempts: number;
};

type SubscriptionRow = WebPushSubscription & { id: string };

async function claimDeliveries(now: Date) {
  const staleLock = new Date(now.getTime() - LOCK_TIMEOUT_MS);
  return prisma.$queryRaw<DeliveryRow[]>`
    WITH candidates AS (
      SELECT "id" FROM "PushDelivery"
      WHERE (
        ("status" = 'pending' AND "availableAt" <= ${now})
        OR ("status" = 'processing' AND "lockedAt" <= ${staleLock})
      )
      ORDER BY "availableAt" ASC, "createdAt" ASC
      LIMIT 25
      FOR UPDATE SKIP LOCKED
    )
    UPDATE "PushDelivery" d
    SET "status" = 'processing'::"PushDeliveryStatus",
        "lockedAt" = ${now},
        "attempts" = d."attempts" + 1,
        "updatedAt" = ${now}
    FROM candidates
    WHERE d."id" = candidates."id"
    RETURNING d."id", d."userId", d."reminderId", d."briefingId", d."payload", d."attempts"
  `;
}

async function processDelivery(delivery: DeliveryRow, now: Date) {
  const discardClaim = async () => prisma.$executeRaw`
    DELETE FROM "PushDelivery" WHERE "id" = ${delivery.id}::uuid AND "status" = 'processing'::"PushDeliveryStatus"
  `;

  const preferences = await prisma.userPreference.findUnique({
    where: { userId: delivery.userId },
    select: { remindersEnabled: true, morningBriefingEnabled: true, eveningReviewEnabled: true },
  });
  if (preferences?.remindersEnabled === false) {
    await discardClaim();
    return;
  }

  if (delivery.briefingId) {
    const briefing = await prisma.$queryRaw<Array<{ kind: "morning" | "evening" }>>`
      SELECT "kind" FROM "AssistantBriefing" WHERE "id" = ${delivery.briefingId}::uuid AND "userId" = ${delivery.userId}::uuid
    `;
    const kind = briefing[0]?.kind;
    const enabled = kind === "morning"
      ? preferences?.morningBriefingEnabled === true
      : kind === "evening"
        ? preferences?.eveningReviewEnabled === true
        : false;
    if (!enabled) {
      await discardClaim();
      return;
    }
  }

  if (delivery.reminderId) {
    const reminder = await prisma.reminder.findFirst({
      where: { id: delivery.reminderId, userId: delivery.userId },
      select: { status: true, sentAt: true, dueAt: true },
    });
    const checkedAt = new Date();
    if (!reminder || reminder.status !== "scheduled" || reminder.sentAt || reminder.dueAt > checkedAt) {
      // The user may have dismissed, rescheduled, or snoozed this reminder
      // after it entered the queue. Never send an obsolete notification.
      await discardClaim();
      return;
    }
  }

  const subscriptions = await prisma.$queryRaw<SubscriptionRow[]>`
    SELECT "id", "endpoint", "p256dh", "auth" FROM "PushSubscription" WHERE "userId" = ${delivery.userId}::uuid
  `;

  const successful: string[] = [];
  const errors: string[] = [];
  for (const subscription of subscriptions) {
    try {
      await sendWebPush(subscription, delivery.payload);
      successful.push(subscription.id);
      await prisma.$executeRaw`
        UPDATE "PushSubscription" SET "lastUsedAt" = ${now}, "updatedAt" = ${now} WHERE "id" = ${subscription.id}::uuid
      `;
    } catch (error) {
      const statusCode = error instanceof WebPushError ? error.statusCode : undefined;
      if (statusCode === 404 || statusCode === 410) {
        await removeExpiredSubscription(delivery.userId, subscription.endpoint);
      } else {
        errors.push(error instanceof Error ? error.message.slice(0, 500) : "Unknown push error");
      }
    }
  }

  if (successful.length > 0) {
    await prisma.$executeRaw`
      UPDATE "PushDelivery" SET "status" = 'sent'::"PushDeliveryStatus", "sentAt" = ${now}, "lockedAt" = NULL, "lastError" = NULL, "updatedAt" = ${now}
      WHERE "id" = ${delivery.id}::uuid
    `;
    if (delivery.reminderId) {
      await prisma.reminder.updateMany({
        where: { id: delivery.reminderId, userId: delivery.userId, status: "scheduled", sentAt: null, dueAt: { lte: new Date() } },
        data: { status: "sent", sentAt: now, version: { increment: 1 } },
      });
    }
    if (delivery.briefingId) {
      await prisma.$executeRaw`
        UPDATE "AssistantBriefing" SET "pushedAt" = ${now}, "updatedAt" = ${now}
        WHERE "id" = ${delivery.briefingId}::uuid AND "userId" = ${delivery.userId}::uuid
      `;
    }
    return;
  }

  const message = errors.join("; ").slice(0, 1000) || (subscriptions.length === 0 ? "No active push subscription" : "No push service accepted the notification");
  if (delivery.attempts >= MAX_ATTEMPTS) {
    await prisma.$executeRaw`
      UPDATE "PushDelivery" SET "status" = 'failed'::"PushDeliveryStatus", "lockedAt" = NULL, "lastError" = ${message}, "updatedAt" = ${now}
      WHERE "id" = ${delivery.id}::uuid
    `;
    return;
  }

  const retrySeconds = Math.min(3600, 15 * 2 ** Math.max(0, delivery.attempts - 1));
  const retryAt = new Date(now.getTime() + retrySeconds * 1000);
  await prisma.$executeRaw`
    UPDATE "PushDelivery" SET "status" = 'pending'::"PushDeliveryStatus", "lockedAt" = NULL, "availableAt" = ${retryAt}, "lastError" = ${message}, "updatedAt" = ${now}
    WHERE "id" = ${delivery.id}::uuid
  `;
}

async function processPushQueue(now: Date) {
  if (!isWebPushConfigured()) return;
  const deliveries = await claimDeliveries(now);
  for (const delivery of deliveries) {
    try {
      await processDelivery(delivery, now);
    } catch (error) {
      logger.error({ error, deliveryId: delivery.id }, "Failed to process NEXORA push delivery");
      const retryAt = new Date(now.getTime() + 60_000);
      await prisma.$executeRaw`
        UPDATE "PushDelivery" SET "status" = 'pending'::"PushDeliveryStatus", "lockedAt" = NULL, "availableAt" = ${retryAt}, "lastError" = 'Worker error', "updatedAt" = ${now}
        WHERE "id" = ${delivery.id}::uuid AND "status" = 'processing'
      `;
    }
  }
}

let isRunning = false;

export async function runAssistantSchedulerOnce(now = new Date()) {
  if (isRunning) return;
  isRunning = true;
  try {
    await completeExpiredFocusSessions(now);
    await queueDueReminders(now);
    await queueCompletedFocusSessions(now);
    await queueScheduledBriefings(now);
    await processPushQueue(now);
  } finally {
    isRunning = false;
  }
}

export function startAssistantScheduler() {
  let stopped = false;
  let activeTick: Promise<void> | null = null;

  const tick = () => {
    if (stopped || activeTick) return;
    activeTick = runAssistantSchedulerOnce()
      .catch((error) => logger.error({ error }, "NEXORA assistant scheduler failed"))
      .finally(() => {
        activeTick = null;
      });
  };

  tick();
  const interval = setInterval(tick, 30_000);
  interval.unref();

  return async () => {
    stopped = true;
    clearInterval(interval);
    await activeTick;
  };
}
