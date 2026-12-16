-- Durable, versioned dialogue state is separate from the human-readable message history.
CREATE TABLE "AiDialogueState" (
    "conversationId" UUID NOT NULL,
    "schemaVersion" INTEGER NOT NULL DEFAULT 1,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "state" JSONB NOT NULL DEFAULT '{}'::jsonb,
    "expiresAt" TIMESTAMP(3),
    "leaseToken" UUID,
    "leaseExpiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AiDialogueState_pkey" PRIMARY KEY ("conversationId")
);

CREATE INDEX "AiDialogueState_expiresAt_idx" ON "AiDialogueState"("expiresAt");
CREATE INDEX "AiDialogueState_leaseExpiresAt_idx" ON "AiDialogueState"("leaseExpiresAt");

ALTER TABLE "AiDialogueState"
ADD CONSTRAINT "AiDialogueState_conversationId_fkey"
FOREIGN KEY ("conversationId") REFERENCES "AiConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
