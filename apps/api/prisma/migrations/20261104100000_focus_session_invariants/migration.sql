-- Enforce the business invariant in PostgreSQL as well as in the service layer:
-- a user may have at most one running focus session, even across API replicas.
-- Fail with an actionable message instead of silently abandoning a live session
-- if legacy data already contains duplicate running sessions.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "FocusSession"
    WHERE "status" = 'running'::"FocusSessionStatus"
    GROUP BY "userId"
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'Cannot enforce one running focus session per user: duplicate running sessions exist. Resolve them before retrying this migration.';
  END IF;
END $$;

CREATE UNIQUE INDEX "FocusSession_one_running_per_user_key"
ON "FocusSession"("userId")
WHERE "status" = 'running'::"FocusSessionStatus";
