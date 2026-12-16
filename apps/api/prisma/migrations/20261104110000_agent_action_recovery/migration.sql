-- Persist when an approved action actually starts executing. createdAt is not
-- suitable for stale execution detection because an approval can sit pending
-- for most of its 24-hour lifetime before it is approved.
ALTER TABLE "AiPendingAction"
ADD COLUMN "executingAt" TIMESTAMP(3);

CREATE INDEX "AiPendingAction_status_executingAt_idx"
ON "AiPendingAction"("status", "executingAt");
