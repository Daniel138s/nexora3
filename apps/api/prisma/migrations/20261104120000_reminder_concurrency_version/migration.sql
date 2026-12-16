-- Optimistic concurrency token for reminder state transitions.
-- Several valid transitions (for example snooze -> snooze) keep the same status,
-- so status-only compare-and-set is not sufficient.
ALTER TABLE "Reminder"
ADD COLUMN "version" INTEGER NOT NULL DEFAULT 0;
