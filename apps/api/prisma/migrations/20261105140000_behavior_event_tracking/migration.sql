CREATE TABLE "BehaviorEvent" (
  "id" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "eventType" VARCHAR(48) NOT NULL,
  "subjectType" VARCHAR(32),
  "subjectId" VARCHAR(100),
  "idempotencyKey" VARCHAR(100),
  "metadata" JSONB,
  "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BehaviorEvent_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "BehaviorEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "BehaviorEvent_userId_idempotencyKey_key" ON "BehaviorEvent"("userId", "idempotencyKey");
CREATE INDEX "BehaviorEvent_userId_occurredAt_idx" ON "BehaviorEvent"("userId", "occurredAt");
CREATE INDEX "BehaviorEvent_userId_eventType_occurredAt_idx" ON "BehaviorEvent"("userId", "eventType", "occurredAt");
CREATE INDEX "BehaviorEvent_userId_subjectType_subjectId_idx" ON "BehaviorEvent"("userId", "subjectType", "subjectId");
