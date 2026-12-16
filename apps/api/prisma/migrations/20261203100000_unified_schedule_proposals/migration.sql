-- Durable, user-scoped proposals for unified personal + team scheduling.
CREATE TYPE "SchedulePlanProposalStatus" AS ENUM ('draft', 'applied', 'rejected', 'expired');

CREATE TABLE "SchedulePlanProposal" (
  "id" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "status" "SchedulePlanProposalStatus" NOT NULL DEFAULT 'draft',
  "snapshotHash" VARCHAR(64) NOT NULL,
  "input" JSONB NOT NULL,
  "proposal" JSONB NOT NULL,
  "result" JSONB,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "appliedAt" TIMESTAMP(3),
  CONSTRAINT "SchedulePlanProposal_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SchedulePlanProposal_userId_status_createdAt_idx"
  ON "SchedulePlanProposal"("userId", "status", "createdAt");
CREATE INDEX "SchedulePlanProposal_status_expiresAt_idx"
  ON "SchedulePlanProposal"("status", "expiresAt");

ALTER TABLE "SchedulePlanProposal"
  ADD CONSTRAINT "SchedulePlanProposal_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
