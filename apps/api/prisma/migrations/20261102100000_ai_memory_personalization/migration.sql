-- Phase 21: user-controlled long-term AI memory.
CREATE TABLE "AiMemory" (
  "id" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "content" VARCHAR(500) NOT NULL,
  "category" VARCHAR(40) NOT NULL DEFAULT 'general',
  "source" VARCHAR(30) NOT NULL DEFAULT 'user',
  "lastUsedAt" TIMESTAMP(3),
  "archivedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AiMemory_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AiMemory_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "AiMemory_userId_content_key" ON "AiMemory"("userId", "content");
CREATE INDEX "AiMemory_userId_archivedAt_updatedAt_idx" ON "AiMemory"("userId", "archivedAt", "updatedAt");
