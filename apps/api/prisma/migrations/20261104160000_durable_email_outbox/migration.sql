CREATE TYPE "EmailOutboxStatus" AS ENUM ('pending', 'processing', 'sent', 'failed', 'cancelled');

CREATE TABLE "EmailOutbox" (
  "id" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "type" "EmailActionTokenType" NOT NULL,
  "recipient" VARCHAR(320) NOT NULL,
  "recipientName" VARCHAR(160),
  "encryptedToken" TEXT,
  "status" "EmailOutboxStatus" NOT NULL DEFAULT 'pending',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lockedAt" TIMESTAMP(3),
  "sentAt" TIMESTAMP(3),
  "providerMessageId" VARCHAR(180),
  "lastError" VARCHAR(120),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "EmailOutbox_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "EmailOutbox_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "EmailOutbox_attempts_nonnegative" CHECK ("attempts" >= 0)
);

CREATE INDEX "EmailOutbox_status_availableAt_lockedAt_idx" ON "EmailOutbox"("status", "availableAt", "lockedAt");
CREATE INDEX "EmailOutbox_userId_createdAt_idx" ON "EmailOutbox"("userId", "createdAt");
CREATE INDEX "EmailOutbox_createdAt_idx" ON "EmailOutbox"("createdAt");
CREATE INDEX "AuditLog_action_createdAt_idx" ON "AuditLog"("action", "createdAt");
