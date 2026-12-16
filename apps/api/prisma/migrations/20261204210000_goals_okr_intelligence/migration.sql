CREATE TYPE "GoalLevel" AS ENUM ('personal', 'team', 'organization');
CREATE TYPE "GoalPeriod" AS ENUM ('weekly', 'monthly', 'quarterly', 'yearly', 'custom');
CREATE TYPE "KeyResultDirection" AS ENUM ('increase', 'decrease', 'maintain');

ALTER TABLE "Goal"
  ADD COLUMN "workspaceId" UUID,
  ADD COLUMN "ownerId" UUID,
  ADD COLUMN "parentGoalId" UUID,
  ADD COLUMN "startDate" TIMESTAMP(3),
  ADD COLUMN "level" "GoalLevel" NOT NULL DEFAULT 'personal',
  ADD COLUMN "period" "GoalPeriod" NOT NULL DEFAULT 'custom';

-- Preserve existing personal goals by attaching each to its owner's personal workspace.
UPDATE "Goal" AS g
SET "workspaceId" = w."id", "ownerId" = g."userId"
FROM "Workspace" AS w
WHERE w."ownerId" = g."userId" AND w."type" = 'personal'
  AND g."workspaceId" IS NULL;

-- A valid personal workspace is created during signup; fail safely if legacy data violates that invariant.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM "Goal" WHERE "workspaceId" IS NULL OR "ownerId" IS NULL) THEN
    RAISE EXCEPTION 'Cannot migrate goals: one or more users have no personal workspace';
  END IF;
END $$;

ALTER TABLE "Goal"
  ALTER COLUMN "workspaceId" SET NOT NULL,
  ADD CONSTRAINT "Goal_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "Goal_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "Goal_parentGoalId_fkey" FOREIGN KEY ("parentGoalId") REFERENCES "Goal"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "Goal_workspaceId_status_deadline_idx" ON "Goal"("workspaceId", "status", "deadline");
CREATE INDEX "Goal_workspaceId_parentGoalId_idx" ON "Goal"("workspaceId", "parentGoalId");
CREATE INDEX "Goal_ownerId_status_idx" ON "Goal"("ownerId", "status");

CREATE TABLE "KeyResult" (
  "id" UUID NOT NULL,
  "goalId" UUID NOT NULL,
  "title" TEXT NOT NULL,
  "description" TEXT,
  "unit" VARCHAR(32) NOT NULL DEFAULT '%',
  "direction" "KeyResultDirection" NOT NULL DEFAULT 'increase',
  "startValue" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "currentValue" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "targetValue" DOUBLE PRECISION NOT NULL,
  "weight" DOUBLE PRECISION NOT NULL DEFAULT 1,
  "dueDate" TIMESTAMP(3),
  "position" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "KeyResult_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "KeyResult_goalId_fkey" FOREIGN KEY ("goalId") REFERENCES "Goal"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "KeyResult_weight_positive_check" CHECK ("weight" > 0 AND "weight" <= 1000),
  CONSTRAINT "KeyResult_direction_target_check" CHECK (
    ("direction" = 'increase' AND "targetValue" > "startValue") OR
    ("direction" = 'decrease' AND "targetValue" < "startValue") OR
    ("direction" = 'maintain')
  ),
  CONSTRAINT "KeyResult_finite_values_check" CHECK (
    "startValue" NOT IN ('Infinity'::float8, '-Infinity'::float8, 'NaN'::float8) AND
    "currentValue" NOT IN ('Infinity'::float8, '-Infinity'::float8, 'NaN'::float8) AND
    "targetValue" NOT IN ('Infinity'::float8, '-Infinity'::float8, 'NaN'::float8)
  )
);
CREATE INDEX "KeyResult_goalId_position_idx" ON "KeyResult"("goalId", "position");

CREATE TABLE "KeyResultHistory" (
  "id" UUID NOT NULL,
  "keyResultId" UUID NOT NULL,
  "value" DOUBLE PRECISION NOT NULL,
  "progressPercent" DOUBLE PRECISION NOT NULL,
  "note" VARCHAR(1000),
  "changedById" UUID NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "KeyResultHistory_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "KeyResultHistory_keyResultId_fkey" FOREIGN KEY ("keyResultId") REFERENCES "KeyResult"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "KeyResultHistory_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "KeyResultHistory_progress_percent_check" CHECK ("progressPercent" >= 0 AND "progressPercent" <= 100),
  CONSTRAINT "KeyResultHistory_value_finite_check" CHECK ("value" NOT IN ('Infinity'::float8, '-Infinity'::float8, 'NaN'::float8))
);
CREATE INDEX "KeyResultHistory_keyResultId_createdAt_idx" ON "KeyResultHistory"("keyResultId", "createdAt");
CREATE INDEX "KeyResultHistory_changedById_createdAt_idx" ON "KeyResultHistory"("changedById", "createdAt");

CREATE TABLE "GoalProject" (
  "goalId" UUID NOT NULL,
  "projectId" UUID NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "GoalProject_pkey" PRIMARY KEY ("goalId", "projectId"),
  CONSTRAINT "GoalProject_goalId_fkey" FOREIGN KEY ("goalId") REFERENCES "Goal"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "GoalProject_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "GoalProject_projectId_idx" ON "GoalProject"("projectId");

CREATE TABLE "GoalProgressHistory" (
  "id" UUID NOT NULL,
  "goalId" UUID NOT NULL,
  "progressPercent" DOUBLE PRECISION NOT NULL,
  "source" VARCHAR(32) NOT NULL,
  "note" VARCHAR(1000),
  "createdById" UUID NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "GoalProgressHistory_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "GoalProgressHistory_goalId_fkey" FOREIGN KEY ("goalId") REFERENCES "Goal"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "GoalProgressHistory_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "GoalProgressHistory_progress_percent_check" CHECK ("progressPercent" >= 0 AND "progressPercent" <= 100)
);
CREATE INDEX "GoalProgressHistory_goalId_createdAt_idx" ON "GoalProgressHistory"("goalId", "createdAt");

-- Initial history snapshots are intentionally not fabricated for legacy goals.
