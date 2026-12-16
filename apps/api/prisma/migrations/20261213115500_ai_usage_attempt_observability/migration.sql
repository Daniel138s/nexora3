-- One AiUsageEvent now represents one actual provider attempt. A gateway request
-- can have several attempts (primary + fallbacks), and a chat turn can include
-- several gateway requests (understanding + conversation/tool rounds).
ALTER TABLE "AiUsageEvent"
  ADD COLUMN "gatewayRequestId" UUID,
  ADD COLUMN "conversationTurnId" UUID,
  ADD COLUMN "attemptNumber" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "providerInputTokens" INTEGER,
  ADD COLUMN "providerOutputTokens" INTEGER,
  ADD COLUMN "reservedOutputBudgetTokens" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "pricingSource" VARCHAR(24) NOT NULL DEFAULT 'unpriced',
  ADD COLUMN "inputPricePerMillionUsd" DECIMAL(18, 8),
  ADD COLUMN "outputPricePerMillionUsd" DECIMAL(18, 8),
  ADD COLUMN "errorStatusCode" INTEGER;

-- Preserve the old output reservation separately. Historical rows did not
-- store estimated output consumption independently, so that value is unknown.
UPDATE "AiUsageEvent"
SET
  "gatewayRequestId" = "requestId",
  "reservedOutputBudgetTokens" = "estimatedOutputTokens",
  "providerInputTokens" = CASE WHEN "usageSource" = 'provider' THEN "inputTokens" ELSE NULL END,
  "providerOutputTokens" = CASE WHEN "usageSource" = 'provider' THEN "outputTokens" ELSE NULL END,
  "estimatedInputTokens" = CASE WHEN "usageSource" = 'provider' THEN 0 ELSE "estimatedInputTokens" END,
  "estimatedOutputTokens" = CASE WHEN "usageSource" = 'estimated' THEN COALESCE("outputTokens", 0) ELSE 0 END,
  "pricingSource" = CASE WHEN "costMicrosUsd" > 0 THEN 'legacy_primary' ELSE 'unpriced' END;

ALTER TABLE "AiUsageEvent"
  ALTER COLUMN "gatewayRequestId" SET NOT NULL;

CREATE INDEX "AiUsageEvent_gatewayRequestId_attemptNumber_idx"
  ON "AiUsageEvent"("gatewayRequestId", "attemptNumber");
CREATE INDEX "AiUsageEvent_conversationTurnId_createdAt_idx"
  ON "AiUsageEvent"("conversationTurnId", "createdAt");
CREATE INDEX "AiUsageEvent_pricingSource_createdAt_idx"
  ON "AiUsageEvent"("pricingSource", "createdAt");
