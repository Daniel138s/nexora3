CREATE TYPE "CalendarSyncJobStatus" AS ENUM ('pending', 'processing', 'completed');

ALTER TABLE "CalendarConnection"
  ADD COLUMN "googleSyncToken" TEXT,
  ADD COLUMN "microsoftDeltaLink" TEXT,
  ADD COLUMN "lastFullSyncAt" TIMESTAMP(3),
  ADD COLUMN "microsoftDeltaWindowStart" TIMESTAMP(3),
  ADD COLUMN "microsoftDeltaWindowEnd" TIMESTAMP(3);

CREATE TABLE "CalendarWatch" (
  "id" UUID NOT NULL,
  "connectionId" UUID NOT NULL,
  "channelId" VARCHAR(180) NOT NULL,
  "resourceId" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "tokenHash" VARCHAR(64) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CalendarWatch_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "CalendarSyncJob" (
  "id" UUID NOT NULL,
  "connectionId" UUID NOT NULL,
  "dirtyAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "revision" INTEGER NOT NULL DEFAULT 1,
  "claimedRevision" INTEGER,
  "status" "CalendarSyncJobStatus" NOT NULL DEFAULT 'pending',
  "lockedAt" TIMESTAMP(3),
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "lastError" VARCHAR(500),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CalendarSyncJob_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CalendarWatch_channelId_key" ON "CalendarWatch"("channelId");
CREATE INDEX "CalendarWatch_connectionId_expiresAt_idx" ON "CalendarWatch"("connectionId", "expiresAt");
CREATE INDEX "CalendarWatch_expiresAt_idx" ON "CalendarWatch"("expiresAt");
CREATE UNIQUE INDEX "CalendarSyncJob_connectionId_key" ON "CalendarSyncJob"("connectionId");
CREATE INDEX "CalendarSyncJob_status_nextAttemptAt_dirtyAt_lockedAt_idx" ON "CalendarSyncJob"("status", "nextAttemptAt", "dirtyAt", "lockedAt");

ALTER TABLE "CalendarWatch"
  ADD CONSTRAINT "CalendarWatch_connectionId_fkey"
  FOREIGN KEY ("connectionId") REFERENCES "CalendarConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CalendarSyncJob"
  ADD CONSTRAINT "CalendarSyncJob_connectionId_fkey"
  FOREIGN KEY ("connectionId") REFERENCES "CalendarConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
