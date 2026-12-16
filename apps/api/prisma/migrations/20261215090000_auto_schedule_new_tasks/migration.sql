-- Opt-in automatic placement for newly created tasks. Disabled for all existing users.
ALTER TABLE "UserPreference"
  ADD COLUMN "autoScheduleNewTasks" BOOLEAN NOT NULL DEFAULT FALSE;
