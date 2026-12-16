-- Backend completion core: calendar connections, transactional workflow outbox,
-- workspace inbox notifications and project milestones/timeline support.

CREATE TYPE "CalendarProvider" AS ENUM ('google', 'microsoft');
CREATE TYPE "CalendarConnectionStatus" AS ENUM ('active', 'reauth_required', 'revoked');
CREATE TYPE "WorkspaceEventStatus" AS ENUM ('pending', 'processing', 'processed', 'failed');
CREATE TYPE "WorkflowRunStatus" AS ENUM ('queued', 'processing', 'completed', 'failed', 'cancelled');
CREATE TYPE "ProjectMilestoneStatus" AS ENUM ('pending', 'in_progress', 'done');

ALTER TABLE "Task" ADD COLUMN "projectMilestoneId" UUID;
CREATE INDEX "Task_workspaceId_projectMilestoneId_idx" ON "Task"("workspaceId", "projectMilestoneId");

CREATE TABLE "CalendarConnection" (
  "id" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "workspaceId" UUID NOT NULL,
  "provider" "CalendarProvider" NOT NULL,
  "providerAccountId" VARCHAR(180) NOT NULL,
  "accountEmail" VARCHAR(320) NOT NULL,
  "calendarId" VARCHAR(255) NOT NULL DEFAULT 'primary',
  "accessTokenCiphertext" TEXT NOT NULL,
  "refreshTokenCiphertext" TEXT,
  "tokenExpiresAt" TIMESTAMP(3),
  "scopes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "status" "CalendarConnectionStatus" NOT NULL DEFAULT 'active',
  "lastSyncedAt" TIMESTAMP(3),
  "nextSyncAt" TIMESTAMP(3),
  "syncLockedAt" TIMESTAMP(3),
  "lastError" VARCHAR(500),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CalendarConnection_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CalendarConnection_userId_workspaceId_provider_key" ON "CalendarConnection"("userId", "workspaceId", "provider");
CREATE INDEX "CalendarConnection_workspaceId_userId_status_idx" ON "CalendarConnection"("workspaceId", "userId", "status");
CREATE INDEX "CalendarConnection_status_nextSyncAt_syncLockedAt_idx" ON "CalendarConnection"("status", "nextSyncAt", "syncLockedAt");

CREATE TABLE "CalendarOAuthState" (
  "stateHash" VARCHAR(64) NOT NULL,
  "userId" UUID NOT NULL,
  "workspaceId" UUID NOT NULL,
  "provider" "CalendarProvider" NOT NULL,
  "codeVerifierCiphertext" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "consumedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CalendarOAuthState_pkey" PRIMARY KEY ("stateHash")
);
CREATE INDEX "CalendarOAuthState_expiresAt_idx" ON "CalendarOAuthState"("expiresAt");
CREATE INDEX "CalendarOAuthState_userId_workspaceId_createdAt_idx" ON "CalendarOAuthState"("userId", "workspaceId", "createdAt");

CREATE TABLE "CalendarExternalEvent" (
  "id" UUID NOT NULL,
  "connectionId" UUID NOT NULL,
  "providerEventId" VARCHAR(512) NOT NULL,
  "calendarId" VARCHAR(255) NOT NULL,
  "title" VARCHAR(500) NOT NULL,
  "description" TEXT,
  "location" VARCHAR(1000),
  "startAt" TIMESTAMP(3) NOT NULL,
  "endAt" TIMESTAMP(3) NOT NULL,
  "isAllDay" BOOLEAN NOT NULL DEFAULT false,
  "status" VARCHAR(24) NOT NULL DEFAULT 'confirmed',
  "htmlLink" TEXT,
  "etag" VARCHAR(255),
  "providerUpdatedAt" TIMESTAMP(3),
  "syncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CalendarExternalEvent_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CalendarExternalEvent_connectionId_providerEventId_key" ON "CalendarExternalEvent"("connectionId", "providerEventId");
CREATE INDEX "CalendarExternalEvent_connectionId_startAt_endAt_idx" ON "CalendarExternalEvent"("connectionId", "startAt", "endAt");
CREATE INDEX "CalendarExternalEvent_connectionId_status_startAt_idx" ON "CalendarExternalEvent"("connectionId", "status", "startAt");

CREATE TABLE "WorkspaceEvent" (
  "id" UUID NOT NULL,
  "workspaceId" UUID NOT NULL,
  "actorId" UUID,
  "eventType" VARCHAR(80) NOT NULL,
  "entityType" VARCHAR(40) NOT NULL,
  "entityId" VARCHAR(100) NOT NULL,
  "payload" JSONB NOT NULL,
  "status" "WorkspaceEventStatus" NOT NULL DEFAULT 'pending',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lockedAt" TIMESTAMP(3),
  "processedAt" TIMESTAMP(3),
  "lastError" VARCHAR(500),
  "idempotencyKey" VARCHAR(180),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "WorkspaceEvent_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "WorkspaceEvent_idempotencyKey_key" ON "WorkspaceEvent"("idempotencyKey");
CREATE INDEX "WorkspaceEvent_status_availableAt_lockedAt_idx" ON "WorkspaceEvent"("status", "availableAt", "lockedAt");
CREATE INDEX "WorkspaceEvent_workspaceId_eventType_createdAt_idx" ON "WorkspaceEvent"("workspaceId", "eventType", "createdAt");

CREATE TABLE "Workflow" (
  "id" UUID NOT NULL,
  "workspaceId" UUID NOT NULL,
  "createdById" UUID NOT NULL,
  "name" VARCHAR(120) NOT NULL,
  "description" VARCHAR(1000),
  "triggerEvent" VARCHAR(80) NOT NULL,
  "conditions" JSONB NOT NULL DEFAULT '[]'::JSONB,
  "actions" JSONB NOT NULL,
  "isEnabled" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Workflow_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "Workflow_workspaceId_isEnabled_triggerEvent_idx" ON "Workflow"("workspaceId", "isEnabled", "triggerEvent");
CREATE INDEX "Workflow_createdById_createdAt_idx" ON "Workflow"("createdById", "createdAt");

CREATE TABLE "WorkflowRun" (
  "id" UUID NOT NULL,
  "workspaceId" UUID NOT NULL,
  "workflowId" UUID NOT NULL,
  "eventId" UUID NOT NULL,
  "status" "WorkflowRunStatus" NOT NULL DEFAULT 'queued',
  "input" JSONB NOT NULL,
  "result" JSONB,
  "error" VARCHAR(1000),
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "startedAt" TIMESTAMP(3),
  "finishedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "WorkflowRun_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "WorkflowRun_workflowId_eventId_key" ON "WorkflowRun"("workflowId", "eventId");
CREATE INDEX "WorkflowRun_workspaceId_createdAt_idx" ON "WorkflowRun"("workspaceId", "createdAt");
CREATE INDEX "WorkflowRun_status_createdAt_idx" ON "WorkflowRun"("status", "createdAt");

CREATE TABLE "WorkspaceNotification" (
  "id" UUID NOT NULL,
  "workspaceId" UUID NOT NULL,
  "recipientId" UUID NOT NULL,
  "actorId" UUID,
  "type" VARCHAR(64) NOT NULL,
  "title" VARCHAR(180) NOT NULL,
  "body" VARCHAR(1000),
  "data" JSONB,
  "dedupeKey" VARCHAR(180),
  "readAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "WorkspaceNotification_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "WorkspaceNotification_dedupeKey_key" ON "WorkspaceNotification"("dedupeKey");
CREATE INDEX "WorkspaceNotification_recipientId_workspaceId_readAt_createdAt_idx" ON "WorkspaceNotification"("recipientId", "workspaceId", "readAt", "createdAt");
CREATE INDEX "WorkspaceNotification_workspaceId_createdAt_idx" ON "WorkspaceNotification"("workspaceId", "createdAt");

CREATE TABLE "ProjectMilestone" (
  "id" UUID NOT NULL,
  "workspaceId" UUID NOT NULL,
  "projectId" UUID NOT NULL,
  "createdById" UUID,
  "name" VARCHAR(160) NOT NULL,
  "description" TEXT,
  "startAt" TIMESTAMP(3),
  "dueAt" TIMESTAMP(3),
  "status" "ProjectMilestoneStatus" NOT NULL DEFAULT 'pending',
  "position" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ProjectMilestone_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ProjectMilestone_workspaceId_projectId_position_idx" ON "ProjectMilestone"("workspaceId", "projectId", "position");
CREATE INDEX "ProjectMilestone_workspaceId_dueAt_status_idx" ON "ProjectMilestone"("workspaceId", "dueAt", "status");

ALTER TABLE "CalendarConnection" ADD CONSTRAINT "CalendarConnection_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CalendarConnection" ADD CONSTRAINT "CalendarConnection_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CalendarOAuthState" ADD CONSTRAINT "CalendarOAuthState_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CalendarOAuthState" ADD CONSTRAINT "CalendarOAuthState_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CalendarExternalEvent" ADD CONSTRAINT "CalendarExternalEvent_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "CalendarConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorkspaceEvent" ADD CONSTRAINT "WorkspaceEvent_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorkspaceEvent" ADD CONSTRAINT "WorkspaceEvent_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Workflow" ADD CONSTRAINT "Workflow_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Workflow" ADD CONSTRAINT "Workflow_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorkflowRun" ADD CONSTRAINT "WorkflowRun_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorkflowRun" ADD CONSTRAINT "WorkflowRun_workflowId_fkey" FOREIGN KEY ("workflowId") REFERENCES "Workflow"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorkflowRun" ADD CONSTRAINT "WorkflowRun_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "WorkspaceEvent"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorkspaceNotification" ADD CONSTRAINT "WorkspaceNotification_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorkspaceNotification" ADD CONSTRAINT "WorkspaceNotification_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorkspaceNotification" ADD CONSTRAINT "WorkspaceNotification_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ProjectMilestone" ADD CONSTRAINT "ProjectMilestone_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProjectMilestone" ADD CONSTRAINT "ProjectMilestone_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProjectMilestone" ADD CONSTRAINT "ProjectMilestone_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Task" ADD CONSTRAINT "Task_projectMilestoneId_fkey" FOREIGN KEY ("projectMilestoneId") REFERENCES "ProjectMilestone"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Cross-tenant guards remain effective even if a future API path forgets validation.
CREATE OR REPLACE FUNCTION nexora_assert_project_milestone_workspace() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "Project" p
    WHERE p."id" = NEW."projectId" AND p."workspaceId" = NEW."workspaceId"
  ) THEN
    RAISE EXCEPTION 'project milestone must belong to a project in the same workspace' USING ERRCODE = '23514';
  END IF;
  IF NEW."createdById" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "WorkspaceMember" m
    WHERE m."workspaceId" = NEW."workspaceId" AND m."userId" = NEW."createdById"
  ) THEN
    RAISE EXCEPTION 'project milestone creator must be a workspace member' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "ProjectMilestone_workspace_guard"
BEFORE INSERT OR UPDATE OF "workspaceId", "projectId", "createdById" ON "ProjectMilestone"
FOR EACH ROW EXECUTE FUNCTION nexora_assert_project_milestone_workspace();

CREATE OR REPLACE FUNCTION nexora_assert_task_project_milestone() RETURNS trigger AS $$
BEGIN
  IF NEW."projectMilestoneId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "ProjectMilestone" m
    WHERE m."id" = NEW."projectMilestoneId"
      AND m."workspaceId" = NEW."workspaceId"
      AND m."projectId" = NEW."projectId"
  ) THEN
    RAISE EXCEPTION 'task project milestone must belong to the same project and workspace' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "Task_project_milestone_guard"
BEFORE INSERT OR UPDATE OF "workspaceId", "projectId", "projectMilestoneId" ON "Task"
FOR EACH ROW EXECUTE FUNCTION nexora_assert_task_project_milestone();

CREATE OR REPLACE FUNCTION nexora_assert_calendar_connection_membership() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "WorkspaceMember" m
    WHERE m."workspaceId" = NEW."workspaceId" AND m."userId" = NEW."userId"
  ) THEN
    RAISE EXCEPTION 'calendar connection owner must be a workspace member' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "CalendarConnection_membership_guard"
BEFORE INSERT OR UPDATE OF "workspaceId", "userId" ON "CalendarConnection"
FOR EACH ROW EXECUTE FUNCTION nexora_assert_calendar_connection_membership();

CREATE OR REPLACE FUNCTION nexora_assert_notification_workspace_membership() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "WorkspaceMember" m
    WHERE m."workspaceId" = NEW."workspaceId" AND m."userId" = NEW."recipientId"
  ) THEN
    RAISE EXCEPTION 'notification recipient must be a workspace member' USING ERRCODE = '23514';
  END IF;
  IF NEW."actorId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "WorkspaceMember" m
    WHERE m."workspaceId" = NEW."workspaceId" AND m."userId" = NEW."actorId"
  ) THEN
    RAISE EXCEPTION 'notification actor must be a workspace member' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "WorkspaceNotification_membership_guard"
BEFORE INSERT OR UPDATE OF "workspaceId", "recipientId", "actorId" ON "WorkspaceNotification"
FOR EACH ROW EXECUTE FUNCTION nexora_assert_notification_workspace_membership();

CREATE OR REPLACE FUNCTION nexora_assert_workflow_workspace_membership() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "WorkspaceMember" m
    WHERE m."workspaceId" = NEW."workspaceId" AND m."userId" = NEW."createdById"
      AND m."role" IN ('owner', 'admin')
  ) THEN
    RAISE EXCEPTION 'workflow creator must be a workspace owner or admin' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "Workflow_admin_guard"
BEFORE INSERT OR UPDATE OF "workspaceId", "createdById" ON "Workflow"
FOR EACH ROW EXECUTE FUNCTION nexora_assert_workflow_workspace_membership();

CREATE OR REPLACE FUNCTION nexora_assert_workflow_run_workspace() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "Workflow" w WHERE w."id" = NEW."workflowId" AND w."workspaceId" = NEW."workspaceId"
  ) OR NOT EXISTS (
    SELECT 1 FROM "WorkspaceEvent" e WHERE e."id" = NEW."eventId" AND e."workspaceId" = NEW."workspaceId"
  ) THEN
    RAISE EXCEPTION 'workflow run references must belong to the same workspace' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "WorkflowRun_workspace_guard"
BEFORE INSERT OR UPDATE OF "workspaceId", "workflowId", "eventId" ON "WorkflowRun"
FOR EACH ROW EXECUTE FUNCTION nexora_assert_workflow_run_workspace();

CREATE OR REPLACE FUNCTION nexora_assert_calendar_oauth_membership() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "WorkspaceMember" m
    WHERE m."workspaceId" = NEW."workspaceId" AND m."userId" = NEW."userId"
  ) THEN
    RAISE EXCEPTION 'calendar OAuth user must be a workspace member' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "CalendarOAuthState_membership_guard"
BEFORE INSERT OR UPDATE OF "workspaceId", "userId" ON "CalendarOAuthState"
FOR EACH ROW EXECUTE FUNCTION nexora_assert_calendar_oauth_membership();

-- A member leaving a workspace revokes only their connection in that workspace.
-- Tokens are blanked immediately so the background sync worker cannot continue using them.
CREATE OR REPLACE FUNCTION nexora_revoke_member_calendar_connections() RETURNS trigger AS $$
BEGIN
  UPDATE "CalendarConnection"
  SET "status" = 'revoked'::"CalendarConnectionStatus",
      "accessTokenCiphertext" = '',
      "refreshTokenCiphertext" = NULL,
      "syncLockedAt" = NULL,
      "nextSyncAt" = NULL,
      "lastError" = 'workspace_membership_removed',
      "updatedAt" = CURRENT_TIMESTAMP
  WHERE "workspaceId" = OLD."workspaceId" AND "userId" = OLD."userId";
  DELETE FROM "CalendarOAuthState"
  WHERE "workspaceId" = OLD."workspaceId" AND "userId" = OLD."userId";
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "WorkspaceMember_revoke_calendar_access"
AFTER DELETE ON "WorkspaceMember"
FOR EACH ROW EXECUTE FUNCTION nexora_revoke_member_calendar_connections();

CREATE TYPE "TaskRecurrenceFrequency" AS ENUM ('daily', 'weekly', 'monthly');

CREATE TABLE "TaskRecurrence" (
  "id" UUID NOT NULL,
  "workspaceId" UUID NOT NULL,
  "templateTaskId" UUID NOT NULL,
  "createdById" UUID NOT NULL,
  "frequency" "TaskRecurrenceFrequency" NOT NULL,
  "interval" INTEGER NOT NULL DEFAULT 1,
  "weekdays" INTEGER[] NOT NULL DEFAULT ARRAY[]::INTEGER[],
  "dayOfMonth" INTEGER,
  "startDate" DATE NOT NULL,
  "endDate" DATE,
  "localTime" VARCHAR(5) NOT NULL DEFAULT '09:00',
  "timezone" VARCHAR(64) NOT NULL,
  "nextRunAt" TIMESTAMP(3) NOT NULL,
  "maxOccurrences" INTEGER,
  "generatedCount" INTEGER NOT NULL DEFAULT 0,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "lockedAt" TIMESTAMP(3),
  "retryAt" TIMESTAMP(3),
  "lastError" VARCHAR(500),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "TaskRecurrence_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "TaskRecurrence_templateTaskId_key" ON "TaskRecurrence"("templateTaskId");
CREATE INDEX "TaskRecurrence_workspaceId_isActive_nextRunAt_lockedAt_idx" ON "TaskRecurrence"("workspaceId", "isActive", "nextRunAt", "lockedAt");
CREATE INDEX "TaskRecurrence_isActive_nextRunAt_retryAt_lockedAt_idx" ON "TaskRecurrence"("isActive", "nextRunAt", "retryAt", "lockedAt");
CREATE INDEX "TaskRecurrence_createdById_createdAt_idx" ON "TaskRecurrence"("createdById", "createdAt");

CREATE TABLE "TaskRecurrenceOccurrence" (
  "id" UUID NOT NULL,
  "recurrenceId" UUID NOT NULL,
  "taskId" UUID NOT NULL,
  "scheduledFor" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TaskRecurrenceOccurrence_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "TaskRecurrenceOccurrence_taskId_key" ON "TaskRecurrenceOccurrence"("taskId");
CREATE UNIQUE INDEX "TaskRecurrenceOccurrence_recurrenceId_scheduledFor_key" ON "TaskRecurrenceOccurrence"("recurrenceId", "scheduledFor");
CREATE INDEX "TaskRecurrenceOccurrence_recurrenceId_createdAt_idx" ON "TaskRecurrenceOccurrence"("recurrenceId", "createdAt");

ALTER TABLE "TaskRecurrence" ADD CONSTRAINT "TaskRecurrence_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TaskRecurrence" ADD CONSTRAINT "TaskRecurrence_templateTaskId_fkey" FOREIGN KEY ("templateTaskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TaskRecurrence" ADD CONSTRAINT "TaskRecurrence_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TaskRecurrenceOccurrence" ADD CONSTRAINT "TaskRecurrenceOccurrence_recurrenceId_fkey" FOREIGN KEY ("recurrenceId") REFERENCES "TaskRecurrence"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TaskRecurrenceOccurrence" ADD CONSTRAINT "TaskRecurrenceOccurrence_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE OR REPLACE FUNCTION nexora_assert_task_recurrence_workspace() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "Task" t WHERE t."id" = NEW."templateTaskId" AND t."workspaceId" = NEW."workspaceId"
  ) THEN
    RAISE EXCEPTION 'recurrence template task must belong to the same workspace' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "WorkspaceMember" m WHERE m."workspaceId" = NEW."workspaceId" AND m."userId" = NEW."createdById"
  ) THEN
    RAISE EXCEPTION 'recurrence creator must be a workspace member' USING ERRCODE = '23514';
  END IF;
  IF NEW."interval" < 1 OR NEW."interval" > 30 THEN
    RAISE EXCEPTION 'recurrence interval must be between 1 and 30' USING ERRCODE = '23514';
  END IF;
  IF NEW."dayOfMonth" IS NOT NULL AND (NEW."dayOfMonth" < 1 OR NEW."dayOfMonth" > 31) THEN
    RAISE EXCEPTION 'recurrence dayOfMonth must be between 1 and 31' USING ERRCODE = '23514';
  END IF;
  IF NEW."frequency" = 'weekly'::"TaskRecurrenceFrequency" AND cardinality(NEW."weekdays") = 0 THEN
    RAISE EXCEPTION 'weekly recurrence requires at least one weekday' USING ERRCODE = '23514';
  END IF;
  IF NEW."frequency" <> 'weekly'::"TaskRecurrenceFrequency" AND cardinality(NEW."weekdays") > 0 THEN
    RAISE EXCEPTION 'weekdays are only valid for weekly recurrence' USING ERRCODE = '23514';
  END IF;
  IF NEW."frequency" <> 'monthly'::"TaskRecurrenceFrequency" AND NEW."dayOfMonth" IS NOT NULL THEN
    RAISE EXCEPTION 'dayOfMonth is only valid for monthly recurrence' USING ERRCODE = '23514';
  END IF;
  IF NEW."endDate" IS NOT NULL AND NEW."endDate" < NEW."startDate" THEN
    RAISE EXCEPTION 'recurrence endDate must not precede startDate' USING ERRCODE = '23514';
  END IF;
  IF NEW."maxOccurrences" IS NOT NULL AND NEW."maxOccurrences" < 1 THEN
    RAISE EXCEPTION 'recurrence maxOccurrences must be positive' USING ERRCODE = '23514';
  END IF;
  IF NEW."localTime" !~ '^(?:[01][0-9]|2[0-3]):[0-5][0-9]$' THEN
    RAISE EXCEPTION 'recurrence localTime must use HH:mm' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(NEW."weekdays") AS weekday(value) WHERE weekday.value < 0 OR weekday.value > 6) THEN
    RAISE EXCEPTION 'recurrence weekdays must use values from 0 to 6' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "TaskRecurrence_workspace_guard"
BEFORE INSERT OR UPDATE OF "workspaceId", "templateTaskId", "createdById", "interval", "dayOfMonth" ON "TaskRecurrence"
FOR EACH ROW EXECUTE FUNCTION nexora_assert_task_recurrence_workspace();

CREATE OR REPLACE FUNCTION nexora_assert_task_recurrence_occurrence_workspace() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "TaskRecurrence" r JOIN "Task" t ON t."id" = NEW."taskId"
    WHERE r."id" = NEW."recurrenceId" AND r."workspaceId" = t."workspaceId"
  ) THEN
    RAISE EXCEPTION 'generated recurrence task must belong to recurrence workspace' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "TaskRecurrenceOccurrence_workspace_guard"
BEFORE INSERT OR UPDATE OF "recurrenceId", "taskId" ON "TaskRecurrenceOccurrence"
FOR EACH ROW EXECUTE FUNCTION nexora_assert_task_recurrence_occurrence_workspace();

-- Leaving a workspace pauses recurrence definitions created by the departing member.
-- Template tasks assigned to a departing member remain recurring but future copies are unassigned.
CREATE OR REPLACE FUNCTION nexora_revoke_member_calendar_connections() RETURNS trigger AS $$
BEGIN
  UPDATE "CalendarConnection"
  SET "status" = 'revoked'::"CalendarConnectionStatus",
      "accessTokenCiphertext" = '',
      "refreshTokenCiphertext" = NULL,
      "syncLockedAt" = NULL,
      "nextSyncAt" = NULL,
      "lastError" = 'workspace_membership_removed',
      "updatedAt" = CURRENT_TIMESTAMP
  WHERE "workspaceId" = OLD."workspaceId" AND "userId" = OLD."userId";
  DELETE FROM "CalendarOAuthState"
  WHERE "workspaceId" = OLD."workspaceId" AND "userId" = OLD."userId";
  UPDATE "TaskRecurrence" r
  SET "isActive" = false,
      "lockedAt" = NULL,
      "retryAt" = NULL,
      "lastError" = 'workspace_membership_removed',
      "updatedAt" = CURRENT_TIMESTAMP
  WHERE r."workspaceId" = OLD."workspaceId"
    AND r."createdById" = OLD."userId";
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

-- Scope calendar blocks to the workspace that owns the scheduled work.
ALTER TABLE "ScheduleBlock" ADD COLUMN "workspaceId" UUID;
UPDATE "ScheduleBlock" AS sb
SET "workspaceId" = t."workspaceId"
FROM "Task" AS t
WHERE sb."taskId" = t."id" AND sb."workspaceId" IS NULL;
UPDATE "ScheduleBlock" AS sb
SET "workspaceId" = w."id"
FROM "Workspace" AS w
WHERE sb."workspaceId" IS NULL AND w."ownerId" = sb."userId" AND w."type" = 'personal'::"WorkspaceType";
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "ScheduleBlock" WHERE "workspaceId" IS NULL) THEN
    RAISE EXCEPTION 'Cannot backfill ScheduleBlock.workspaceId: a block has no task workspace or user Personal Workspace';
  END IF;
END;
$$;
ALTER TABLE "ScheduleBlock" ALTER COLUMN "workspaceId" SET NOT NULL;
ALTER TABLE "ScheduleBlock" ADD CONSTRAINT "ScheduleBlock_workspaceId_fkey"
  FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX "ScheduleBlock_workspaceId_userId_startsAt_endsAt_idx" ON "ScheduleBlock"("workspaceId", "userId", "startsAt", "endsAt");

CREATE OR REPLACE FUNCTION nexora_assert_schedule_block_workspace() RETURNS trigger AS $$
DECLARE
  workspace_type "WorkspaceType";
  task_workspace_id UUID;
  task_user_id UUID;
  task_assignee_id UUID;
  occurrence_user_id UUID;
BEGIN
  IF NEW."endsAt" <= NEW."startsAt" THEN
    RAISE EXCEPTION 'schedule block end must be after start' USING ERRCODE = '23514';
  END IF;
  SELECT w."type" INTO workspace_type FROM "Workspace" w WHERE w."id" = NEW."workspaceId";
  IF workspace_type IS NULL THEN
    RAISE EXCEPTION 'schedule block workspace does not exist' USING ERRCODE = '23503';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "WorkspaceMember" m WHERE m."workspaceId" = NEW."workspaceId" AND m."userId" = NEW."userId"
  ) THEN
    RAISE EXCEPTION 'schedule block owner must be a workspace member' USING ERRCODE = '23514';
  END IF;
  IF NEW."taskId" IS NOT NULL THEN
    SELECT t."workspaceId", t."userId", t."assigneeId"
      INTO task_workspace_id, task_user_id, task_assignee_id
    FROM "Task" t WHERE t."id" = NEW."taskId";
    IF task_workspace_id IS NULL OR task_workspace_id <> NEW."workspaceId" THEN
      RAISE EXCEPTION 'schedule block task must belong to the same workspace' USING ERRCODE = '23514';
    END IF;
    IF workspace_type = 'team'::"WorkspaceType" AND task_assignee_id IS DISTINCT FROM NEW."userId" THEN
      RAISE EXCEPTION 'team schedule block owner must be the assigned task member' USING ERRCODE = '23514';
    END IF;
    IF workspace_type = 'personal'::"WorkspaceType" AND task_user_id <> NEW."userId" THEN
      RAISE EXCEPTION 'personal schedule block owner must own the task' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NEW."routineOccurrenceId" IS NOT NULL THEN
    SELECT ro."userId" INTO occurrence_user_id FROM "RoutineOccurrence" ro WHERE ro."id" = NEW."routineOccurrenceId";
    IF workspace_type <> 'personal'::"WorkspaceType" OR occurrence_user_id IS DISTINCT FROM NEW."userId" THEN
      RAISE EXCEPTION 'routine calendar blocks must belong to the routine owner Personal Workspace' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "ScheduleBlock_workspace_guard"
BEFORE INSERT OR UPDATE OF "workspaceId", "userId", "taskId", "routineOccurrenceId" ON "ScheduleBlock"
FOR EACH ROW EXECUTE FUNCTION nexora_assert_schedule_block_workspace();
