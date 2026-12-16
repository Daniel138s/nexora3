-- Supporting indexes for the two scheduler queries that sweep all users.
-- Per-user indexes remain in place for interactive calendar/reminder endpoints.
CREATE INDEX "ScheduleBlock_userId_status_endsAt_idx"
ON "ScheduleBlock"("userId", "status", "endsAt");

CREATE INDEX "Reminder_status_dueAt_idx"
ON "Reminder"("status", "dueAt");
