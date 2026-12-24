# AI Foundation Release 1.2 — Tool effects and dispatch safety

## Scope and status

Release 1.2 adds a server-owned effect policy to the existing AI tool registry and applies it at the Prefetch, Chat, Agent, and approval boundaries. It does not replace the registry, ORM, database, provider, planner, or approval workflow. Existing `mode` and API tool schemas remain for compatibility; policy is the authority for dispatch.

**Implementation status: partial; several verification gates remain blocked.** The isolated policy, Prefetch-planner, and routing regression tests pass, but registry/service integration tests, full typecheck, and database-backed regressions still cannot be verified in this environment. This is not a release-complete claim.

## Registry inventory

Each registered tool now has mandatory server-owned metadata: `dispatch` (`query`, `draft`, or `approval_write`), `effects`, `prefetch`, and `approval`. Classification is closed-world: a new tool without an explicit query/draft/effect classification fails registry initialization. Model-selected names and arguments do not create or change policy or authorize persisted drafts. Chat/Agent separately require a server-derived matching user intent for draft persistence; explicit no-write, hypothetical, and how-to restrictions override it. Existing handlers continue to own workspace membership, ownership, ID, schema, and service-level permission checks.

| Policy class | Tools | Actual effect and approval boundary |
|---|---|---|
| Query-only; eligible for Prefetch | `search_workspace`, `get_team_analytics`, `search_documents`, `list_workspace_members`, `get_my_work_next_actions`, `list_my_work_tasks`, `list_tasks`, `list_goals`, `list_projects`, `get_project_timeline`, `list_routines`, `get_calendar`, `get_my_work_calendar`, `get_focus_insights`, `goal_intelligence`, `get_progress` | Reads records/analytics/calendar data. Prefetch requires both the explicit policy flag and query-only effects; malformed/unknown/non-query tools fail closed. Existing workspace and user scope remain in service handlers. |
| Reviewable draft; never Prefetch | `propose_goal_plan`, `propose_schedule`, `propose_reschedule` | Persist a draft (`goal-plan` or `schedule-plan` proposal) for user review. These are not pure reads even though legacy `mode: read` is retained. They are dispatched as `draft`, are excluded from Prefetch, and do not directly create goals/tasks/calendar blocks. Applying schedule changes remains a separate approval-gated `commit_schedule` action. |
| Approval-gated mutation | `create_document`, `update_document`, `create_routine`, `update_routine`, `delete_routine`, `commit_schedule`, `create_task`, `update_calendar_block`, `delete_calendar_block`, `create_task_recurrence`, `delete_task`, `update_task`, `update_project`, `create_project` | Persist a pending action in Chat/Agent and require explicit user approval before handler execution. The handlers retain existing access, ownership, scope, conflict, and validation checks. `commit_schedule` validates the proposal and applies it only through its approval path. |

Effect details are typed by domain: `task_mutation`, `calendar_mutation`, `routine_mutation`, `document_mutation`, and `project_mutation` describe approved handler effects; `approval_workflow` describes the pending-action workflow for schedule commits. A queued action itself is durable workflow state and is not execution of its requested mutation. `create_task` and `update_task` may also affect calendar records depending on validated arguments; routine operations generate, reschedule, or archive planned calendar occurrences. Draft tools are explicitly marked `draft_persistence`; their persistence is never silently treated as a query. Proposal expiry housekeeping is separate from the proposal tools.

## Dispatch and schedule-preview safeguards

- Prefetch planning rejects tools unless the registry marks them prefetchable and query-only. Prefetch execution rechecks policy independently, then validates arguments with the registered schema. A failed or truncated result remains available for normal model-driven fallback as before.
- Chat's read-follow-up filtering and write-action boundary now consult policy. Draft persistence has a second independent intent authorization check; model tool availability is not sufficient. Explicit no-write, hypothetical, and instructional restrictions deny drafts. Approval callbacks reject anything not classified as `approval_write` with required approval. Registry policy is checked before dispatch.
- Agent read-vs-approval handling now consults policy and validates draft permission independently against the original mission intent, while preserving the existing one-write-per-approval-cycle ordering and deferred verification reads.
- `propose_reschedule` no longer invokes the calendar housekeeping sweep. It derives recovery candidates from already-missed blocks and overdue open tasks and persists only its reviewable proposal. The returned `elapsedBlocksMarkedMissed` remains in the response shape for compatibility and is now zero for this pure-preview path. The existing `POST /schedule/sweep-missed` calendar endpoint and `sweepMissed` service remain available separately; they mark elapsed blocks and routine occurrences atomically. No calendar blocks, task status, or ownership are changed while preparing a recovery proposal.
- The shared deterministic planner preview and `get_my_work_next_actions` remain read-only and do not persist proposals. Existing horizon conversion, timezone handling, DST helpers, capacity, availability, and scope logic were not changed.

## Release 1.1 compatibility review

No Release 1.1 report was found during repository inspection. Prior-session evidence recorded six suites / 755 tests and independent planner/time typechecks passing for earlier work; that evidence is not a verification of this release. Existing planner and time code, cross-workspace ownership filtering, proposal/commit separation, and approval/transaction paths were preserved. No unrelated scheduling-engine, database, provider, or dependency replacement was made. Because the complete current regression suite could not be run, Release 1.1 compatibility is **not independently certified** by this change.

## Verification gates

The pre-implementation targeted baseline was imperfect: 9 files were attempted; 6 passed and 3 failed to complete (2 registry/Prefetch imports lacked the generated Prisma client, and `chat-context-router` had an assertion failure: expected `list_goals`, while only `get_my_work_calendar` was selected). Recorded totals were 89 passing and 1 failing assertion. The router behavior has since been corrected and now passes its 66-test suite. A full unit sweep later exposed an unrelated flaky VAPID fixture and a Persian overdue-read classification issue; both were corrected and their suites pass.

| Gate | Status | Evidence / limitation |
|---|---|---|
| Repository inventory and effect review | PASS (code inspection) | 33 registry tools inventoried; query, draft persistence, and approval execution distinguished above. |
| Policy and draft authorization | PASS (isolated) / NOT VERIFIED (registry integration) | `ai-tool-policy.test.ts` passes 4/4 and `ai-tool-authorization.test.ts` passes 4/4, including unknown tool, explicit prohibition, hypothetical request, active-goal checks, and approval-write intent/action matching. Approval writes are also gated at both Chat and Agent dispatch boundaries. Registry integration assertions remain blocked because `src/generated/prisma/client.js` is missing. |
| Prefetch enforcement | PARTIAL / NOT VERIFIED | The pure planner policy tests pass, and the Prefetch executor independently rechecks query-only effects. Executor runtime tests are blocked by the missing generated Prisma client. |
| Chat and Agent dispatch parity | PARTIAL / NOT VERIFIED | Both dispatch boundaries and the Chat approval callback consult registry policy; draft operations require a separate user-intent authorization. The action-guard suite passes 6/6; dispatch integration tests remain blocked. |
| Unit regression suite | PARTIAL / BLOCKED | Most recent full Vitest sweep (after Release 1.3 executor changes): 65 files passed, all 1,239 discovered tests passed; 9 files could not import due to missing generated Prisma client. This remains a partial sweep, not a full pass. The earlier assertion failures are fixed; remaining suites are import-blocked. |
| Reschedule preview does not sweep/persist housekeeping | NOT VERIFIED | Removed the sweep invocation from proposal generation; DB-backed regression test unavailable. Existing elapsed blocks are still picked up when already marked missed. |
| API compatibility | PARTIAL / NOT VERIFIED | Existing tool names, schemas, response fields, and legacy `mode` remain. `elapsedBlocksMarkedMissed` is retained as zero for pure previews. No integration test could be run. |
| Typecheck | BLOCKED | `npm --prefix apps/api run typecheck` failed before TypeScript: Prisma attempted to fetch its schema engine from `binaries.prisma.sh`, and TLS disconnected. |
| Targeted unit tests | PARTIAL / BLOCKED | The latest focused verification passed 137/137 tests across 9 files, including policy, authorization, Prefetch, executor, router, semantic-intent, action-guard, and ENV regressions. Earlier narrower runs also passed; registry-backed `ai-tools.test.ts` and `chat-prefetch.test.ts` cannot import because `src/generated/prisma/client.js` is absent. Registry-backed `ai-tools.test.ts` and `chat-prefetch.test.ts` cannot import because `src/generated/prisma/client.js` is absent. |
| Database/integration tests | NOT VERIFIED | No verified isolated `DATABASE_URL` or `apps/api/.env` is present. No database test was run. |
| Offline benchmark | NOT VERIFIED / incomparable | `npm --prefix apps/api run ai:benchmark:report -- compare` completed after the implementation. It reports `datasetChanged: true`, baseline 3 failures, current 0, and regressionCount 0; dataset mismatch means this is not comparable evidence of improvement. No claim of improvement is made. |
| Final diff review | NOT VERIFIED | Must be completed after the remaining policy/test work and before calling Release 1.2 done. |

## Remaining work before release acceptance

1. Restore a working Prisma schema-engine/client generation path, then run the registry, Prefetch executor, and Chat/Agent dispatch regression tests that currently cannot import.
2. Run typecheck and database-backed reschedule/approval regressions against an explicitly isolated test database.
3. Run the offline benchmark against a dataset-compatible baseline (do not replace the baseline); keep live/paid provider benchmarks disabled unless separately authorized and credentialed.
4. Re-review the complete final diff and update this gate table only with results actually observed.
