CREATE TABLE "AiUsageDaily" (
  "userId" UUID NOT NULL,
  "day" DATE NOT NULL,
  "requestCount" INTEGER NOT NULL DEFAULT 0,
  "successCount" INTEGER NOT NULL DEFAULT 0,
  "failedCount" INTEGER NOT NULL DEFAULT 0,
  "inputTokens" BIGINT NOT NULL DEFAULT 0,
  "outputTokens" BIGINT NOT NULL DEFAULT 0,
  "costMicrosUsd" BIGINT NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AiUsageDaily_pkey" PRIMARY KEY ("userId", "day")
);

CREATE TABLE "AiUsageEvent" (
  "id" UUID NOT NULL,
  "requestId" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "day" DATE NOT NULL,
  "feature" VARCHAR(40) NOT NULL,
  "operation" VARCHAR(24) NOT NULL,
  "provider" VARCHAR(40) NOT NULL,
  "model" VARCHAR(120) NOT NULL,
  "status" VARCHAR(16) NOT NULL,
  "usageSource" VARCHAR(16) NOT NULL DEFAULT 'estimated',
  "inputTokens" INTEGER,
  "outputTokens" INTEGER,
  "estimatedInputTokens" INTEGER NOT NULL,
  "estimatedOutputTokens" INTEGER NOT NULL,
  "inputChars" INTEGER NOT NULL,
  "outputChars" INTEGER NOT NULL,
  "durationMs" INTEGER NOT NULL,
  "queueWaitMs" INTEGER NOT NULL,
  "costMicrosUsd" BIGINT NOT NULL DEFAULT 0,
  "errorCode" VARCHAR(64),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AiUsageEvent_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AiUsageEvent_requestId_key" ON "AiUsageEvent"("requestId");
CREATE INDEX "AiUsageDaily_day_idx" ON "AiUsageDaily"("day");
CREATE INDEX "AiUsageEvent_userId_createdAt_idx" ON "AiUsageEvent"("userId", "createdAt");
CREATE INDEX "AiUsageEvent_createdAt_idx" ON "AiUsageEvent"("createdAt");
CREATE INDEX "AiUsageEvent_userId_day_idx" ON "AiUsageEvent"("userId", "day");
CREATE INDEX "AiUsageEvent_provider_model_createdAt_idx" ON "AiUsageEvent"("provider", "model", "createdAt");
CREATE INDEX "AiUsageEvent_status_createdAt_idx" ON "AiUsageEvent"("status", "createdAt");

ALTER TABLE "AiUsageDaily"
  ADD CONSTRAINT "AiUsageDaily_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AiUsageEvent"
  ADD CONSTRAINT "AiUsageEvent_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
