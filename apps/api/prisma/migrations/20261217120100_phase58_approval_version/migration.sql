-- Bind update/delete approvals to the version observed at proposal time.
ALTER TABLE "AiPendingAction" ADD COLUMN "taskVersion" INTEGER;
