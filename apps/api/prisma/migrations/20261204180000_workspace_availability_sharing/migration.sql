-- Workspace capacity may use only the aggregate availability signal a member explicitly shares.
ALTER TABLE "UserPreference"
  ADD COLUMN "shareAvailabilityWithWorkspace" BOOLEAN NOT NULL DEFAULT FALSE;
