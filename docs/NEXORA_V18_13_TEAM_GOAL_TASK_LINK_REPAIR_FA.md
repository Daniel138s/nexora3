# NEXORA v18.13 — Team Goal / Task Link Integrity Repair

## Root cause confirmed from the supplied v18.12 source and test log

The failures were caused by a PostgreSQL trigger, not by the AI provider or frontend.
In `prisma/migrations/20261202120000_motion_workspace_core/migration.sql`,
`nexora_assert_task_workspace_links()` unconditionally rejected any `goalId` or
`milestoneId` when the target workspace type was `team`. That rule contradicted the
workspace-scoped Goal model and the later Team OKR implementation, which deliberately
creates `Goal` rows with a team `workspaceId`, `level = 'team'`, and tasks linked to
that goal and its milestones.

The supplied test output confirmed the database raised PostgreSQL check violation
`23514` (`team tasks cannot reference personal goals or milestones`) from both
`draft.service.ts` and `task.service.ts`.

## Implemented changes

1. Added forward-only migration
   `prisma/migrations/20261206213000_allow_workspace_scoped_team_goal_tasks/migration.sql`.
   It replaces the existing trigger function without editing an already-applied migration.
2. Team workspaces now permit task links to `team` or `organization` goals in the exact
   same workspace. Personal-level goals remain forbidden in team workspaces.
3. Personal workspaces permit only `personal` goals in the exact same workspace.
4. A task milestone must belong to the same workspace and to the exact goal referenced
   by that task; a milestone cannot be linked without its parent goal.
5. Project, parent-task and assignee same-workspace/member checks remain in the database
   trigger.
6. `task.service.ts` now validates goal and milestone level/scope before insert/update,
   returning a controlled 400 instead of allowing an invalid relation to become a 500.
7. Extended integration tests to cover team Goal + Milestone + Task links, AI-created team
   goal tasks with milestone links, service-level cross-workspace rejection, and direct
   Prisma insertion rejection by the database trigger.

## Files changed

- `apps/api/prisma/migrations/20261206213000_allow_workspace_scoped_team_goal_tasks/migration.sql` (new)
- `apps/api/src/modules/tasks/task.service.ts`
- `apps/api/tests/integration/goals.test.ts`
- `apps/api/tests/integration/ai.test.ts`
- `NEXORA_AI_VERSION.txt`

## Migration safety

- Existing migration files were not edited.
- The new migration uses `CREATE OR REPLACE FUNCTION`, preserving the existing trigger
  attachment while replacing its logic.
- No table, column, index, or existing user data is dropped or rewritten.
- The stricter tenant boundary is preserved: a goal/milestone from another workspace is
  rejected at both application and database layers.

## Verification status

The source was inspected and patched. Full automated verification could not be executed
in this environment: Node is v22.16.0 while `apps/api/package.json` requires >=22.22.2,
and the archive has no installed dependencies. A global TypeScript invocation stops
before compilation because `@types/node` is not installed. No claim is made that the
new migration or Vitest tests have passed.

Run in the user's supported environment from `apps/api`:

```powershell
npm ci
npx prisma generate
npx prisma migrate deploy
npm run typecheck
npm test -- tests/integration/goals.test.ts -t "workspace-scoped team OKRs|different workspace"
npm test -- tests/integration/ai.test.ts -t "AI-generated OKRs and tasks inside the selected team workspace|re-plans tasks attached to a team goal"
npm run build
```

Expected outcome: the three supplied Team Goal/Task failures should no longer fail with
PostgreSQL `23514`. Any different failure must be treated as a new root cause and
reported with its full error; do not weaken the database guard or skip the tests.
