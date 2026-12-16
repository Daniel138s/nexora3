CREATE INDEX "FocusSession_status_lastResumedAt_idx" ON "FocusSession"("status", "lastResumedAt");

CREATE TYPE "AssistantBriefingKind" AS ENUM ('morning', 'evening');
CREATE TYPE "PushDeliveryStatus" AS ENUM ('pending', 'processing', 'sent', 'failed');

ALTER TABLE "UserPreference"
  ADD COLUMN "morningBriefingEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "morningBriefingTime" TEXT NOT NULL DEFAULT '08:00',
  ADD COLUMN "eveningReviewEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "eveningReviewTime" TEXT NOT NULL DEFAULT '20:30';

ALTER TABLE "UserPreference"
  ADD CONSTRAINT "UserPreference_morningBriefingTime_check"
    CHECK ("morningBriefingTime" ~ '^(?:[01][0-9]|2[0-3]):[0-5][0-9]$'),
  ADD CONSTRAINT "UserPreference_eveningReviewTime_check"
    CHECK ("eveningReviewTime" ~ '^(?:[01][0-9]|2[0-3]):[0-5][0-9]$');

CREATE TABLE "PushSubscription" (
  "id" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "endpoint" TEXT NOT NULL,
  "p256dh" TEXT NOT NULL,
  "auth" TEXT NOT NULL,
  "expirationTime" TIMESTAMP(3),
  "userAgent" TEXT,
  "lastUsedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PushSubscription_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AssistantBriefing" (
  "id" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "kind" "AssistantBriefingKind" NOT NULL,
  "localDate" DATE NOT NULL,
  "title" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "payload" JSONB NOT NULL,
  "readAt" TIMESTAMP(3),
  "pushedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AssistantBriefing_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PushDelivery" (
  "id" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "reminderId" UUID,
  "briefingId" UUID,
  "dedupeKey" TEXT NOT NULL,
  "payload" JSONB NOT NULL,
  "status" "PushDeliveryStatus" NOT NULL DEFAULT 'pending',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lockedAt" TIMESTAMP(3),
  "sentAt" TIMESTAMP(3),
  "lastError" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PushDelivery_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PushSubscription_endpoint_key" ON "PushSubscription"("endpoint");
CREATE INDEX "PushSubscription_userId_createdAt_idx" ON "PushSubscription"("userId", "createdAt");
CREATE UNIQUE INDEX "AssistantBriefing_userId_kind_localDate_key" ON "AssistantBriefing"("userId", "kind", "localDate");
CREATE INDEX "AssistantBriefing_userId_localDate_createdAt_idx" ON "AssistantBriefing"("userId", "localDate", "createdAt");
CREATE UNIQUE INDEX "PushDelivery_dedupeKey_key" ON "PushDelivery"("dedupeKey");
CREATE INDEX "PushDelivery_status_availableAt_lockedAt_idx" ON "PushDelivery"("status", "availableAt", "lockedAt");
CREATE INDEX "PushDelivery_userId_createdAt_idx" ON "PushDelivery"("userId", "createdAt");
CREATE INDEX "PushDelivery_reminderId_idx" ON "PushDelivery"("reminderId");
CREATE INDEX "PushDelivery_briefingId_idx" ON "PushDelivery"("briefingId");

ALTER TABLE "PushSubscription" ADD CONSTRAINT "PushSubscription_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AssistantBriefing" ADD CONSTRAINT "AssistantBriefing_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PushDelivery" ADD CONSTRAINT "PushDelivery_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PushDelivery" ADD CONSTRAINT "PushDelivery_reminderId_fkey"
  FOREIGN KEY ("reminderId") REFERENCES "Reminder"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PushDelivery" ADD CONSTRAINT "PushDelivery_briefingId_fkey"
  FOREIGN KEY ("briefingId") REFERENCES "AssistantBriefing"("id") ON DELETE CASCADE ON UPDATE CASCADE;
