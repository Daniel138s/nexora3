import { randomUUID } from "node:crypto";
import { AppError } from "../../common/errors/app-error.js";
import { prisma } from "../../infrastructure/prisma.js";
import { env } from "../../config/env.js";
import { isWebPushConfigured } from "./web-push.js";
import type { SubscribeInput } from "./push.schema.js";

export async function getPushConfig(userId: string) {
  const rows = await prisma.$queryRaw<Array<{ count: bigint }>>`
    SELECT COUNT(*)::bigint AS count FROM "PushSubscription" WHERE "userId" = ${userId}::uuid
  `;
  return {
    configured: isWebPushConfigured(),
    publicKey: isWebPushConfigured() ? env.VAPID_PUBLIC_KEY ?? null : null,
    subscriptionCount: Number(rows[0]?.count ?? 0n),
  };
}

export async function saveSubscription(userId: string, input: SubscribeInput, userAgent?: string) {
  const id = randomUUID();
  const expirationTime = input.expirationTime ? new Date(input.expirationTime) : null;
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    INSERT INTO "PushSubscription" ("id", "userId", "endpoint", "p256dh", "auth", "expirationTime", "userAgent", "createdAt", "updatedAt")
    VALUES (${id}::uuid, ${userId}::uuid, ${input.endpoint}, ${input.keys.p256dh}, ${input.keys.auth}, ${expirationTime}, ${userAgent?.slice(0, 500) ?? null}, NOW(), NOW())
    ON CONFLICT ("endpoint") DO UPDATE SET
      "userId" = EXCLUDED."userId",
      "p256dh" = EXCLUDED."p256dh",
      "auth" = EXCLUDED."auth",
      "expirationTime" = EXCLUDED."expirationTime",
      "userAgent" = EXCLUDED."userAgent",
      "updatedAt" = NOW()
    RETURNING "id"
  `;
  if (!rows[0]) throw AppError.conflict("Could not save the push subscription");
  // A fresh device subscription is a good reason to retry deliveries that
  // previously exhausted retries because the account had no active device.
  await prisma.$executeRaw`
    UPDATE "PushDelivery" SET "status" = 'pending'::"PushDeliveryStatus", "attempts" = 0,
      "availableAt" = NOW(), "lockedAt" = NULL, "lastError" = NULL, "updatedAt" = NOW()
    WHERE "userId" = ${userId}::uuid
      AND "status" = 'failed'::"PushDeliveryStatus"
      AND "createdAt" >= NOW() - INTERVAL '7 days'
      AND ("reminderId" IS NULL OR EXISTS (
        SELECT 1 FROM "Reminder" r
        WHERE r."id" = "PushDelivery"."reminderId" AND r."status" = 'scheduled'::"ReminderStatus"
      ))
      AND ("briefingId" IS NULL OR EXISTS (
        SELECT 1 FROM "AssistantBriefing" b
        WHERE b."id" = "PushDelivery"."briefingId" AND b."localDate" >= CURRENT_DATE - INTERVAL '3 days'
      ))
  `;
  return getPushConfig(userId);
}

export async function removeSubscription(userId: string, endpoint: string) {
  await prisma.$executeRaw`
    DELETE FROM "PushSubscription" WHERE "userId" = ${userId}::uuid AND "endpoint" = ${endpoint}
  `;
  return getPushConfig(userId);
}

export async function removeExpiredSubscription(userId: string, endpoint: string) {
  await prisma.$executeRaw`DELETE FROM "PushSubscription" WHERE "userId" = ${userId}::uuid AND "endpoint" = ${endpoint}`;
}


export async function sendTestNotification(userId: string) {
  if (!isWebPushConfigured()) throw AppError.badRequest("Web Push is not configured on the server");
  const subscriptions = await prisma.$queryRaw<Array<{ endpoint: string; p256dh: string; auth: string }>>`
    SELECT "endpoint", "p256dh", "auth" FROM "PushSubscription" WHERE "userId" = ${userId}::uuid
  `;
  if (subscriptions.length === 0) throw AppError.badRequest("Enable push notifications on this device first");
  const { sendWebPush } = await import("./web-push.js");
  const results = await Promise.allSettled(subscriptions.map((subscription) => sendWebPush(subscription, {
    title: "NEXORA is connected",
    body: "Background notifications are working on this device.",
    url: "/assistant",
    tag: "nexora-push-test",
    kind: "test",
  })));
  const sent = results.filter((result) => result.status === "fulfilled").length;
  return { sent, total: subscriptions.length };
}
