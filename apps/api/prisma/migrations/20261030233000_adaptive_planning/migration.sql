-- Phase 6: adaptive planning signals and task dependency graph.
CREATE TYPE "TaskDemandLevel" AS ENUM ('low', 'medium', 'high');

ALTER TABLE "Task"
  ADD COLUMN "energyRequirement" "TaskDemandLevel" NOT NULL DEFAULT 'medium',
  ADD COLUMN "focusRequirement" "TaskDemandLevel" NOT NULL DEFAULT 'medium',
  ADD COLUMN "splitAllowed" BOOLEAN NOT NULL DEFAULT true;

CREATE TABLE "TaskDependency" (
  "taskId" UUID NOT NULL,
  "dependsOnId" UUID NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TaskDependency_pkey" PRIMARY KEY ("taskId", "dependsOnId"),
  CONSTRAINT "TaskDependency_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "TaskDependency_dependsOnId_fkey" FOREIGN KEY ("dependsOnId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "TaskDependency_no_self_dependency" CHECK ("taskId" <> "dependsOnId")
);
CREATE INDEX "TaskDependency_dependsOnId_idx" ON "TaskDependency"("dependsOnId");

ALTER TABLE "FocusSession"
  ADD COLUMN "qualityRating" INTEGER,
  ADD COLUMN "distractionCount" INTEGER NOT NULL DEFAULT 0,
  ADD CONSTRAINT "FocusSession_qualityRating_check" CHECK ("qualityRating" IS NULL OR ("qualityRating" >= 1 AND "qualityRating" <= 5)),
  ADD CONSTRAINT "FocusSession_distractionCount_check" CHECK ("distractionCount" >= 0 AND "distractionCount" <= 100);

CREATE INDEX "Task_userId_energyRequirement_focusRequirement_idx"
  ON "Task"("userId", "energyRequirement", "focusRequirement");
