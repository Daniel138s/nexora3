-- Phase 57: Unified Task Command Engine (backward-compatible, additive only)
ALTER TABLE "Task" ADD COLUMN IF NOT EXISTS "version" INTEGER NOT NULL DEFAULT 1;
CREATE TABLE IF NOT EXISTS "TaskCommand" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "workspaceId" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "idempotencyKey" VARCHAR(200) NOT NULL,
  "command" VARCHAR(64) NOT NULL,
  "taskId" UUID,
  "status" VARCHAR(32) NOT NULL DEFAULT 'processing',
  "payload" JSONB,
  "result" JSONB,
  "error" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TaskCommand_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "TaskCommand_workspaceId_idempotencyKey_key" ON "TaskCommand"("workspaceId","idempotencyKey");
CREATE INDEX IF NOT EXISTS "TaskCommand_userId_createdAt_idx" ON "TaskCommand"("userId","createdAt");
CREATE INDEX IF NOT EXISTS "TaskCommand_status_updatedAt_idx" ON "TaskCommand"("status","updatedAt");
