-- Persist the selected model tier for every provider attempt. Nullable for historical rows.
ALTER TABLE "AiUsageEvent"
ADD COLUMN "routingProfile" VARCHAR(16);

CREATE INDEX "AiUsageEvent_feature_routingProfile_createdAt_idx"
ON "AiUsageEvent"("feature", "routingProfile", "createdAt");
