CREATE TYPE "AgentRunStatus" AS ENUM ('queued', 'running', 'waiting_approval', 'completed', 'failed', 'cancelled');

CREATE TABLE "AgentRun" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "objective" TEXT NOT NULL,
    "status" "AgentRunStatus" NOT NULL DEFAULT 'queued',
    "summary" TEXT,
    "error" TEXT,
    "conversation" JSONB,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AgentRun_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AgentRunStep" (
    "id" UUID NOT NULL,
    "runId" UUID NOT NULL,
    "sequence" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "detail" TEXT,
    "payload" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),
    CONSTRAINT "AgentRunStep_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "AiPendingAction" ADD COLUMN "agentRunId" UUID;
ALTER TABLE "AiPendingAction" ADD COLUMN "providerCallId" TEXT;

CREATE INDEX "AgentRun_userId_status_createdAt_idx" ON "AgentRun"("userId", "status", "createdAt");
CREATE UNIQUE INDEX "AgentRunStep_runId_sequence_key" ON "AgentRunStep"("runId", "sequence");
CREATE INDEX "AgentRunStep_runId_sequence_idx" ON "AgentRunStep"("runId", "sequence");
CREATE INDEX "AiPendingAction_agentRunId_status_idx" ON "AiPendingAction"("agentRunId", "status");

ALTER TABLE "AgentRun" ADD CONSTRAINT "AgentRun_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AgentRunStep" ADD CONSTRAINT "AgentRunStep_runId_fkey" FOREIGN KEY ("runId") REFERENCES "AgentRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AiPendingAction" ADD CONSTRAINT "AiPendingAction_agentRunId_fkey" FOREIGN KEY ("agentRunId") REFERENCES "AgentRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;
