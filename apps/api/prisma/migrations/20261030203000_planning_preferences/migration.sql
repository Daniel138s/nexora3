-- Personal planning limits. Defaults preserve the Phase 1 planner behavior.
ALTER TABLE "UserPreference"
  ADD COLUMN "maxDailyWorkMinutes" INTEGER NOT NULL DEFAULT 360,
  ADD COLUMN "bufferMinutes" INTEGER NOT NULL DEFAULT 10;

ALTER TABLE "UserPreference"
  ADD CONSTRAINT "UserPreference_maxDailyWorkMinutes_check"
    CHECK ("maxDailyWorkMinutes" BETWEEN 60 AND 960),
  ADD CONSTRAINT "UserPreference_bufferMinutes_check"
    CHECK ("bufferMinutes" BETWEEN 0 AND 120);
