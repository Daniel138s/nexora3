-- Attribute every Agent Center model invocation to its durable mission.
-- Historical usage rows remain NULL; this migration does not infer ownership.
ALTER TABLE "AiUsageEvent"
  ADD COLUMN "agentRunId" UUID;

CREATE INDEX "AiUsageEvent_agentRunId_createdAt_idx"
  ON "AiUsageEvent"("agentRunId", "createdAt");

ALTER TABLE "AiUsageEvent"
  ADD CONSTRAINT "AiUsageEvent_agentRunId_fkey"
  FOREIGN KEY ("agentRunId") REFERENCES "AgentRun"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
