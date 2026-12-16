-- Correct the phase 57 schema drift without changing an applied migration.
ALTER TABLE "Task" ADD COLUMN IF NOT EXISTS "idempotencyKey" VARCHAR(200);
CREATE UNIQUE INDEX IF NOT EXISTS "Task_idempotencyKey_key" ON "Task"("idempotencyKey");
-- A command can outlive a deleted task, but not the workspace or the actor.
ALTER TABLE "TaskCommand" ADD CONSTRAINT "TaskCommand_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
ALTER TABLE "TaskCommand" ADD CONSTRAINT "TaskCommand_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
