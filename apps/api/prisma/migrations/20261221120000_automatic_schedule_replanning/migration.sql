CREATE TYPE "TaskDeadlineType" AS ENUM ('hard', 'soft');
CREATE TYPE "ScheduleAutomationLevel" AS ENUM ('manual', 'suggest', 'auto_reschedule');
CREATE TYPE "ScheduleTriggerType" AS ENUM ('task_created', 'task_updated', 'task_overrun', 'block_missed', 'external_calendar_changed', 'availability_changed', 'focus_session_completed', 'manual_replan');
CREATE TYPE "ScheduleChangeSetStatus" AS ENUM ('proposed', 'applied', 'undone', 'rejected', 'expired');

ALTER TABLE "Task"
  ADD COLUMN "deadlineType" "TaskDeadlineType" NOT NULL DEFAULT 'hard';
ALTER TABLE "ScheduleBlock"
  ADD COLUMN "lockedByUser" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "createdByAI" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "UserPreference"
  ADD COLUMN "automationLevel" "ScheduleAutomationLevel" NOT NULL DEFAULT 'suggest';

CREATE TABLE "ScheduleTrigger" (
  "id" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "workspaceId" UUID NOT NULL,
  "type" "ScheduleTriggerType" NOT NULL,
  "scopeStart" TIMESTAMP(3),
  "scopeEnd" TIMESTAMP(3),
  "payload" JSONB NOT NULL DEFAULT '{}',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "processedAt" TIMESTAMP(3),
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "lastError" VARCHAR(500),
  "nextAttemptAt" TIMESTAMP(3),
  CONSTRAINT "ScheduleTrigger_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ScheduleChangeSet" (
  "id" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "workspaceId" UUID,
  "status" "ScheduleChangeSetStatus" NOT NULL DEFAULT 'proposed',
  "automatic" BOOLEAN NOT NULL DEFAULT false,
  "triggerIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "changeSet" JSONB NOT NULL,
  "beforeSnapshot" JSONB,
  "afterSnapshot" JSONB,
  "taskSnapshot" JSONB,
  "movedBlockCount" INTEGER NOT NULL DEFAULT 0,
  "unscheduledTaskCount" INTEGER NOT NULL DEFAULT 0,
  "totalTaskCount" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "appliedAt" TIMESTAMP(3),
  "undoneAt" TIMESTAMP(3),
  "expiresAt" TIMESTAMP(3),
  CONSTRAINT "ScheduleChangeSet_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ScheduleTrigger_userId_processedAt_createdAt_idx" ON "ScheduleTrigger"("userId", "processedAt", "createdAt");
CREATE INDEX "ScheduleTrigger_processedAt_nextAttemptAt_createdAt_idx" ON "ScheduleTrigger"("processedAt", "nextAttemptAt", "createdAt");
CREATE INDEX "ScheduleTrigger_workspaceId_type_createdAt_idx" ON "ScheduleTrigger"("workspaceId", "type", "createdAt");
CREATE INDEX "ScheduleChangeSet_userId_status_createdAt_idx" ON "ScheduleChangeSet"("userId", "status", "createdAt");
CREATE INDEX "ScheduleChangeSet_userId_createdAt_idx" ON "ScheduleChangeSet"("userId", "createdAt");
CREATE INDEX "ScheduleChangeSet_status_createdAt_idx" ON "ScheduleChangeSet"("status", "createdAt");

ALTER TABLE "ScheduleTrigger"
  ADD CONSTRAINT "ScheduleTrigger_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "ScheduleTrigger_workspaceId_fkey"
    FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ScheduleChangeSet"
  ADD CONSTRAINT "ScheduleChangeSet_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "ScheduleChangeSet_workspaceId_fkey"
    FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE SET NULL ON UPDATE CASCADE;
