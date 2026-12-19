ALTER TYPE "ScheduleAutomationLevel" ADD VALUE IF NOT EXISTS 'auto_schedule';

ALTER TABLE "ScheduleBlock"
  ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1;

ALTER TABLE "ScheduleTrigger"
  ADD COLUMN "attempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "lastError" VARCHAR(500),
  ADD COLUMN "nextAttemptAt" TIMESTAMP(3);

CREATE INDEX "ScheduleTrigger_processedAt_nextAttemptAt_createdAt_idx"
  ON "ScheduleTrigger"("processedAt", "nextAttemptAt", "createdAt");

ALTER TABLE "ScheduleChangeSet"
  ADD COLUMN "actor" VARCHAR(24) NOT NULL DEFAULT 'user';

ALTER TABLE "AuditLog"
  ADD COLUMN "actor" VARCHAR(24) NOT NULL DEFAULT 'user';
