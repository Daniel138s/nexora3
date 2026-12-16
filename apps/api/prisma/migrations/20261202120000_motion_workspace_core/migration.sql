-- Motion-level workspace foundation.
-- Existing personal data is preserved and attached to one personal workspace per user.

CREATE TYPE "WorkspaceType" AS ENUM ('personal', 'team');
CREATE TYPE "WorkspaceRole" AS ENUM ('owner', 'admin', 'member', 'guest');
ALTER TYPE "TaskPriority" ADD VALUE 'urgent';
ALTER TYPE "EmailActionTokenType" ADD VALUE 'workspace_invitation';

CREATE TABLE "Workspace" (
  "id" UUID NOT NULL,
  "name" VARCHAR(100) NOT NULL,
  "slug" VARCHAR(140) NOT NULL,
  "type" "WorkspaceType" NOT NULL DEFAULT 'team',
  "ownerId" UUID NOT NULL,
  "timezone" VARCHAR(64) NOT NULL DEFAULT 'UTC',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Workspace_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Workspace_slug_key" ON "Workspace"("slug");
CREATE INDEX "Workspace_ownerId_type_idx" ON "Workspace"("ownerId", "type");
CREATE INDEX "Workspace_type_updatedAt_idx" ON "Workspace"("type", "updatedAt");
CREATE UNIQUE INDEX "Workspace_one_personal_per_owner_key" ON "Workspace"("ownerId") WHERE "type" = 'personal';

CREATE TABLE "WorkspaceMember" (
  "workspaceId" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "role" "WorkspaceRole" NOT NULL DEFAULT 'member',
  "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "WorkspaceMember_pkey" PRIMARY KEY ("workspaceId", "userId")
);
CREATE INDEX "WorkspaceMember_userId_joinedAt_idx" ON "WorkspaceMember"("userId", "joinedAt");
CREATE INDEX "WorkspaceMember_workspaceId_role_idx" ON "WorkspaceMember"("workspaceId", "role");

CREATE TABLE "WorkspaceInvitation" (
  "id" UUID NOT NULL,
  "workspaceId" UUID NOT NULL,
  "invitedById" UUID NOT NULL,
  "email" VARCHAR(320) NOT NULL,
  "role" "WorkspaceRole" NOT NULL DEFAULT 'member',
  "tokenHash" VARCHAR(64) NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "acceptedAt" TIMESTAMP(3),
  "revokedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "WorkspaceInvitation_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "WorkspaceInvitation_tokenHash_key" ON "WorkspaceInvitation"("tokenHash");
CREATE INDEX "WorkspaceInvitation_workspaceId_email_acceptedAt_revokedAt_idx" ON "WorkspaceInvitation"("workspaceId", "email", "acceptedAt", "revokedAt");
CREATE INDEX "WorkspaceInvitation_expiresAt_idx" ON "WorkspaceInvitation"("expiresAt");

-- Backfill one personal workspace for every existing account before adding NOT NULL FKs.
INSERT INTO "Workspace" ("id", "name", "slug", "type", "ownerId", "timezone", "createdAt", "updatedAt")
SELECT gen_random_uuid(),
       COALESCE(NULLIF(BTRIM("name"), ''), 'Personal workspace'),
       'personal-' || REPLACE("id"::text, '-', ''),
       'personal'::"WorkspaceType",
       "id",
       "timezone",
       CURRENT_TIMESTAMP,
       CURRENT_TIMESTAMP
FROM "User";

INSERT INTO "WorkspaceMember" ("workspaceId", "userId", "role", "joinedAt", "createdAt")
SELECT w."id", w."ownerId", 'owner'::"WorkspaceRole", CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "Workspace" w
WHERE w."type" = 'personal';

ALTER TABLE "Project" ADD COLUMN "workspaceId" UUID;
ALTER TABLE "Project" ADD COLUMN "ownerId" UUID;
ALTER TABLE "Project" ADD COLUMN "priority" "TaskPriority" NOT NULL DEFAULT 'medium';
ALTER TABLE "Project" ADD COLUMN "color" VARCHAR(24);
ALTER TABLE "Project" ADD COLUMN "startAt" TIMESTAMP(3);
ALTER TABLE "Project" ADD COLUMN "dueAt" TIMESTAMP(3);
ALTER TABLE "Project" ADD COLUMN "position" INTEGER NOT NULL DEFAULT 0;
UPDATE "Project" p
SET "workspaceId" = w."id", "ownerId" = p."userId"
FROM "Workspace" w
WHERE w."ownerId" = p."userId" AND w."type" = 'personal';
ALTER TABLE "Project" ALTER COLUMN "workspaceId" SET NOT NULL;
CREATE INDEX "Project_workspaceId_status_updatedAt_idx" ON "Project"("workspaceId", "status", "updatedAt");
CREATE INDEX "Project_workspaceId_priority_dueAt_idx" ON "Project"("workspaceId", "priority", "dueAt");
CREATE INDEX "Project_workspaceId_ownerId_status_idx" ON "Project"("workspaceId", "ownerId", "status");

ALTER TABLE "Task" ADD COLUMN "workspaceId" UUID;
ALTER TABLE "Task" ADD COLUMN "assigneeId" UUID;
ALTER TABLE "Task" ADD COLUMN "parentTaskId" UUID;
ALTER TABLE "Task" ADD COLUMN "startAt" TIMESTAMP(3);
ALTER TABLE "Task" ADD COLUMN "position" INTEGER NOT NULL DEFAULT 0;
UPDATE "Task" t
SET "workspaceId" = w."id"
FROM "Workspace" w
WHERE w."ownerId" = t."userId" AND w."type" = 'personal';
ALTER TABLE "Task" ALTER COLUMN "workspaceId" SET NOT NULL;
-- Shared work must survive deletion of its original creator.
ALTER TABLE "Project" DROP CONSTRAINT IF EXISTS "Project_userId_fkey";
ALTER TABLE "Project" ALTER COLUMN "userId" DROP NOT NULL;
ALTER TABLE "Project" ADD CONSTRAINT "Project_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Task" DROP CONSTRAINT IF EXISTS "Task_userId_fkey";
ALTER TABLE "Task" ALTER COLUMN "userId" DROP NOT NULL;
ALTER TABLE "Task" ADD CONSTRAINT "Task_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
DROP INDEX IF EXISTS "Task_userId_projectId_idx";
CREATE INDEX "Task_workspaceId_status_dueAt_idx" ON "Task"("workspaceId", "status", "dueAt");
CREATE INDEX "Task_workspaceId_assigneeId_status_idx" ON "Task"("workspaceId", "assigneeId", "status");
CREATE INDEX "Task_workspaceId_projectId_position_idx" ON "Task"("workspaceId", "projectId", "position");
CREATE INDEX "Task_workspaceId_parentTaskId_position_idx" ON "Task"("workspaceId", "parentTaskId", "position");

ALTER TABLE "TaskDependency" ADD COLUMN "workspaceId" UUID;
UPDATE "TaskDependency" d
SET "workspaceId" = t."workspaceId"
FROM "Task" t
WHERE t."id" = d."taskId";
ALTER TABLE "TaskDependency" ALTER COLUMN "workspaceId" SET NOT NULL;
DROP INDEX IF EXISTS "TaskDependency_dependsOnId_idx";
CREATE INDEX "TaskDependency_workspaceId_taskId_idx" ON "TaskDependency"("workspaceId", "taskId");
CREATE INDEX "TaskDependency_workspaceId_dependsOnId_idx" ON "TaskDependency"("workspaceId", "dependsOnId");

ALTER TABLE "AiConversation" ADD COLUMN "workspaceId" UUID;
UPDATE "AiConversation" c
SET "workspaceId" = w."id"
FROM "Workspace" w
WHERE w."ownerId" = c."userId" AND w."type" = 'personal';
ALTER TABLE "AiConversation" ALTER COLUMN "workspaceId" SET NOT NULL;
DROP INDEX IF EXISTS "AiConversation_userId_updatedAt_idx";
CREATE INDEX "AiConversation_userId_workspaceId_updatedAt_idx" ON "AiConversation"("userId", "workspaceId", "updatedAt");
CREATE INDEX "AiConversation_workspaceId_updatedAt_idx" ON "AiConversation"("workspaceId", "updatedAt");

ALTER TABLE "AiPendingAction" ADD COLUMN "workspaceId" UUID;
UPDATE "AiPendingAction" a
SET "workspaceId" = w."id"
FROM "Workspace" w
WHERE w."ownerId" = a."userId" AND w."type" = 'personal';
ALTER TABLE "AiPendingAction" ALTER COLUMN "workspaceId" SET NOT NULL;
CREATE INDEX "AiPendingAction_workspaceId_status_idx" ON "AiPendingAction"("workspaceId", "status");

ALTER TABLE "AgentRun" ADD COLUMN "workspaceId" UUID;
UPDATE "AgentRun" a
SET "workspaceId" = w."id"
FROM "Workspace" w
WHERE w."ownerId" = a."userId" AND w."type" = 'personal';
ALTER TABLE "AgentRun" ALTER COLUMN "workspaceId" SET NOT NULL;
CREATE INDEX "AgentRun_workspaceId_status_createdAt_idx" ON "AgentRun"("workspaceId", "status", "createdAt");

CREATE TABLE "TaskComment" (
  "id" UUID NOT NULL,
  "workspaceId" UUID NOT NULL,
  "taskId" UUID NOT NULL,
  "authorId" UUID,
  "body" TEXT NOT NULL,
  "editedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "TaskComment_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "TaskComment_workspaceId_taskId_createdAt_idx" ON "TaskComment"("workspaceId", "taskId", "createdAt");
CREATE INDEX "TaskComment_authorId_createdAt_idx" ON "TaskComment"("authorId", "createdAt");

CREATE TABLE "WorkspaceActivity" (
  "id" UUID NOT NULL,
  "workspaceId" UUID NOT NULL,
  "actorId" UUID,
  "action" VARCHAR(64) NOT NULL,
  "entityType" VARCHAR(40) NOT NULL,
  "entityId" VARCHAR(100) NOT NULL,
  "metadata" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "WorkspaceActivity_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "WorkspaceActivity_workspaceId_createdAt_idx" ON "WorkspaceActivity"("workspaceId", "createdAt");
CREATE INDEX "WorkspaceActivity_workspaceId_entityType_entityId_idx" ON "WorkspaceActivity"("workspaceId", "entityType", "entityId");

CREATE TABLE "WorkspaceLabel" (
  "id" UUID NOT NULL,
  "workspaceId" UUID NOT NULL,
  "createdById" UUID,
  "name" VARCHAR(48) NOT NULL,
  "color" VARCHAR(24) NOT NULL DEFAULT 'slate',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "WorkspaceLabel_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "WorkspaceLabel_workspaceId_name_key" ON "WorkspaceLabel"("workspaceId", "name");
CREATE INDEX "WorkspaceLabel_workspaceId_createdAt_idx" ON "WorkspaceLabel"("workspaceId", "createdAt");

CREATE TABLE "TaskLabel" (
  "taskId" UUID NOT NULL,
  "labelId" UUID NOT NULL,
  "workspaceId" UUID NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TaskLabel_pkey" PRIMARY KEY ("taskId", "labelId")
);
CREATE INDEX "TaskLabel_workspaceId_labelId_idx" ON "TaskLabel"("workspaceId", "labelId");

CREATE TABLE "WorkspaceDocument" (
  "id" UUID NOT NULL,
  "workspaceId" UUID NOT NULL,
  "createdById" UUID,
  "updatedById" UUID,
  "title" VARCHAR(180) NOT NULL,
  "content" JSONB NOT NULL DEFAULT '{}',
  "isArchived" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "WorkspaceDocument_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "WorkspaceDocument_workspaceId_isArchived_updatedAt_idx" ON "WorkspaceDocument"("workspaceId", "isArchived", "updatedAt");

CREATE TABLE "DocumentRevision" (
  "id" UUID NOT NULL,
  "documentId" UUID NOT NULL,
  "authorId" UUID,
  "title" VARCHAR(180) NOT NULL,
  "content" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DocumentRevision_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "DocumentRevision_documentId_createdAt_idx" ON "DocumentRevision"("documentId", "createdAt");


-- Calendar-adjacent user activity is also workspace-scoped. This allows a member's
-- focus sessions and reminders to reference assigned team tasks without leaking
-- those records into another workspace's views.
ALTER TABLE "Reminder" ADD COLUMN "workspaceId" UUID;
UPDATE "Reminder" r
SET "workspaceId" = w."id"
FROM "Workspace" w
WHERE w."ownerId" = r."userId" AND w."type" = 'personal';
ALTER TABLE "Reminder" ALTER COLUMN "workspaceId" SET NOT NULL;
DROP INDEX IF EXISTS "Reminder_userId_status_dueAt_idx";
CREATE INDEX "Reminder_userId_workspaceId_status_dueAt_idx" ON "Reminder"("userId", "workspaceId", "status", "dueAt");
CREATE INDEX "Reminder_workspaceId_status_dueAt_idx" ON "Reminder"("workspaceId", "status", "dueAt");

ALTER TABLE "FocusSession" ADD COLUMN "workspaceId" UUID;
UPDATE "FocusSession" f
SET "workspaceId" = w."id"
FROM "Workspace" w
WHERE w."ownerId" = f."userId" AND w."type" = 'personal';
ALTER TABLE "FocusSession" ALTER COLUMN "workspaceId" SET NOT NULL;
DROP INDEX IF EXISTS "FocusSession_userId_status_startedAt_idx";
CREATE INDEX "FocusSession_userId_workspaceId_status_startedAt_idx" ON "FocusSession"("userId", "workspaceId", "status", "startedAt");
CREATE INDEX "FocusSession_workspaceId_status_startedAt_idx" ON "FocusSession"("workspaceId", "status", "startedAt");

-- Referential integrity. API services additionally validate workspace membership and same-workspace links.
ALTER TABLE "Workspace" ADD CONSTRAINT "Workspace_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorkspaceMember" ADD CONSTRAINT "WorkspaceMember_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorkspaceMember" ADD CONSTRAINT "WorkspaceMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorkspaceInvitation" ADD CONSTRAINT "WorkspaceInvitation_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorkspaceInvitation" ADD CONSTRAINT "WorkspaceInvitation_invitedById_fkey" FOREIGN KEY ("invitedById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Project" ADD CONSTRAINT "Project_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Project" ADD CONSTRAINT "Project_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Task" ADD CONSTRAINT "Task_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Task" ADD CONSTRAINT "Task_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Task" ADD CONSTRAINT "Task_parentTaskId_fkey" FOREIGN KEY ("parentTaskId") REFERENCES "Task"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "TaskDependency" ADD CONSTRAINT "TaskDependency_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Reminder" ADD CONSTRAINT "Reminder_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FocusSession" ADD CONSTRAINT "FocusSession_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AiConversation" ADD CONSTRAINT "AiConversation_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AiPendingAction" ADD CONSTRAINT "AiPendingAction_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AgentRun" ADD CONSTRAINT "AgentRun_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TaskComment" ADD CONSTRAINT "TaskComment_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TaskComment" ADD CONSTRAINT "TaskComment_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TaskComment" ADD CONSTRAINT "TaskComment_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "WorkspaceActivity" ADD CONSTRAINT "WorkspaceActivity_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorkspaceActivity" ADD CONSTRAINT "WorkspaceActivity_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "WorkspaceLabel" ADD CONSTRAINT "WorkspaceLabel_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorkspaceLabel" ADD CONSTRAINT "WorkspaceLabel_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "TaskLabel" ADD CONSTRAINT "TaskLabel_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TaskLabel" ADD CONSTRAINT "TaskLabel_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TaskLabel" ADD CONSTRAINT "TaskLabel_labelId_fkey" FOREIGN KEY ("labelId") REFERENCES "WorkspaceLabel"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorkspaceDocument" ADD CONSTRAINT "WorkspaceDocument_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorkspaceDocument" ADD CONSTRAINT "WorkspaceDocument_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "WorkspaceDocument" ADD CONSTRAINT "WorkspaceDocument_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "DocumentRevision" ADD CONSTRAINT "DocumentRevision_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "WorkspaceDocument"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DocumentRevision" ADD CONSTRAINT "DocumentRevision_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Protect project ownership at the database boundary.
CREATE OR REPLACE FUNCTION nexora_assert_project_workspace_owner() RETURNS trigger AS $$
BEGIN
  IF NEW."ownerId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "WorkspaceMember" m WHERE m."workspaceId" = NEW."workspaceId" AND m."userId" = NEW."ownerId"
  ) THEN
    RAISE EXCEPTION 'project owner must be a workspace member' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "Project_workspace_owner_guard"
BEFORE INSERT OR UPDATE OF "workspaceId", "ownerId" ON "Project"
FOR EACH ROW EXECUTE FUNCTION nexora_assert_project_workspace_owner();

-- Protect cross-workspace references at the database boundary as a second line of defence.
CREATE OR REPLACE FUNCTION nexora_assert_task_workspace_links() RETURNS trigger AS $$
DECLARE
  target_workspace_type "WorkspaceType";
  target_workspace_owner UUID;
BEGIN
  SELECT "type", "ownerId" INTO target_workspace_type, target_workspace_owner
  FROM "Workspace" WHERE "id" = NEW."workspaceId";
  IF target_workspace_type = 'team' AND (NEW."goalId" IS NOT NULL OR NEW."milestoneId" IS NOT NULL) THEN
    RAISE EXCEPTION 'team tasks cannot reference personal goals or milestones' USING ERRCODE = '23514';
  END IF;
  IF NEW."goalId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "Goal" g WHERE g."id" = NEW."goalId" AND g."userId" = target_workspace_owner
  ) THEN
    RAISE EXCEPTION 'task goal must belong to the personal workspace owner' USING ERRCODE = '23514';
  END IF;
  IF NEW."milestoneId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "Milestone" m JOIN "Goal" g ON g."id" = m."goalId"
    WHERE m."id" = NEW."milestoneId" AND g."userId" = target_workspace_owner
  ) THEN
    RAISE EXCEPTION 'task milestone must belong to the personal workspace owner' USING ERRCODE = '23514';
  END IF;
  IF NEW."projectId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "Project" p WHERE p."id" = NEW."projectId" AND p."workspaceId" = NEW."workspaceId"
  ) THEN
    RAISE EXCEPTION 'task project must belong to the same workspace' USING ERRCODE = '23514';
  END IF;
  IF NEW."parentTaskId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "Task" p WHERE p."id" = NEW."parentTaskId" AND p."workspaceId" = NEW."workspaceId"
  ) THEN
    RAISE EXCEPTION 'parent task must belong to the same workspace' USING ERRCODE = '23514';
  END IF;
  IF NEW."assigneeId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "WorkspaceMember" m WHERE m."workspaceId" = NEW."workspaceId" AND m."userId" = NEW."assigneeId"
  ) THEN
    RAISE EXCEPTION 'task assignee must be a workspace member' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "Task_workspace_links_guard"
BEFORE INSERT OR UPDATE OF "workspaceId", "projectId", "parentTaskId", "assigneeId", "goalId", "milestoneId" ON "Task"
FOR EACH ROW EXECUTE FUNCTION nexora_assert_task_workspace_links();

CREATE OR REPLACE FUNCTION nexora_assert_user_task_workspace_link() RETURNS trigger AS $$
DECLARE
  target_workspace_type "WorkspaceType";
BEGIN
  IF NEW."taskId" IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT "type" INTO target_workspace_type FROM "Workspace" WHERE "id" = NEW."workspaceId";
  IF NOT EXISTS (
    SELECT 1 FROM "Task" t
    WHERE t."id" = NEW."taskId"
      AND t."workspaceId" = NEW."workspaceId"
      AND (target_workspace_type = 'personal' OR t."assigneeId" = NEW."userId")
  ) THEN
    RAISE EXCEPTION 'linked task must belong to this workspace and be assigned to this user in team workspaces' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "Reminder_workspace_task_guard"
BEFORE INSERT OR UPDATE OF "workspaceId", "taskId", "userId" ON "Reminder"
FOR EACH ROW EXECUTE FUNCTION nexora_assert_user_task_workspace_link();
CREATE TRIGGER "FocusSession_workspace_task_guard"
BEFORE INSERT OR UPDATE OF "workspaceId", "taskId", "userId" ON "FocusSession"
FOR EACH ROW EXECUTE FUNCTION nexora_assert_user_task_workspace_link();

CREATE OR REPLACE FUNCTION nexora_assert_task_dependency_workspace() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "Task" t WHERE t."id" = NEW."taskId" AND t."workspaceId" = NEW."workspaceId") THEN
    RAISE EXCEPTION 'task dependency must belong to the same workspace' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "Task" t WHERE t."id" = NEW."dependsOnId" AND t."workspaceId" = NEW."workspaceId") THEN
    RAISE EXCEPTION 'dependency target must belong to the same workspace' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "TaskDependency_workspace_guard"
BEFORE INSERT OR UPDATE OF "taskId", "dependsOnId", "workspaceId" ON "TaskDependency"
FOR EACH ROW EXECUTE FUNCTION nexora_assert_task_dependency_workspace();

CREATE OR REPLACE FUNCTION nexora_assert_task_label_workspace() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "Task" t WHERE t."id" = NEW."taskId" AND t."workspaceId" = NEW."workspaceId") THEN
    RAISE EXCEPTION 'task label task must belong to the same workspace' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "WorkspaceLabel" l WHERE l."id" = NEW."labelId" AND l."workspaceId" = NEW."workspaceId") THEN
    RAISE EXCEPTION 'task label must belong to the same workspace' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "TaskLabel_workspace_guard"
BEFORE INSERT OR UPDATE OF "taskId", "labelId", "workspaceId" ON "TaskLabel"
FOR EACH ROW EXECUTE FUNCTION nexora_assert_task_label_workspace();

CREATE OR REPLACE FUNCTION nexora_assert_task_comment_workspace() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "Task" t WHERE t."id" = NEW."taskId" AND t."workspaceId" = NEW."workspaceId") THEN
    RAISE EXCEPTION 'task comment must belong to the same workspace as its task' USING ERRCODE = '23514';
  END IF;
  IF NEW."authorId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "WorkspaceMember" m WHERE m."workspaceId" = NEW."workspaceId" AND m."userId" = NEW."authorId") THEN
    RAISE EXCEPTION 'task comment author must be a workspace member' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "TaskComment_workspace_guard"
BEFORE INSERT OR UPDATE OF "taskId", "workspaceId", "authorId" ON "TaskComment"
FOR EACH ROW EXECUTE FUNCTION nexora_assert_task_comment_workspace();
