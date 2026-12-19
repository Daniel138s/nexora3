# NEXORA v5 — P1 routing and authorization report

**Decision: PARTIAL** — P1 offline acceptance, policy, and stress checks pass. A full typecheck and database-backed integration acceptance were not completed because the pinned Prisma engine could not be fetched from the configured host; the generated Prisma client is also absent. No live provider or user calendar/database operation was used.

## Scope and artifacts

- Source changes: `apps/api/src/modules/ai/semantic-intent.ts` and `apps/api/src/modules/ai/chat-context-router.ts`.
- Data fixture/test: `apps/api/tests/fixtures/ai-p1-routing-authorization.ts` and `apps/api/tests/unit/ai-p1-routing-authorization.test.ts`.
- Executor guard tests: `apps/api/tests/unit/tool-executor.test.ts`.
- Baseline: [`baseline.md`](./baseline.md) and [`baseline-p1-routing.json`](./baseline-p1-routing.json).
- No `chat.core.ts` rewrite, API/model contract change, migration, calendar parser rewrite, or schedule algorithm rewrite was made.

## Root cause and correction

The request path distinguishes interpretation, tool selection, draft persistence, approval, and final write dispatch. The reproductions exposed two interpretation gaps and one route-ordering issue:

1. Colloquial day-planning requests could route to planning and expose `propose_schedule`, while the shared semantic frame had no task/calendar scope or even had `unknown` action. `isDraftToolAuthorized` therefore rejected the selected proposal.
2. Colloquial Persian replanning could select `propose_reschedule` but lacked the `task` domain and explicit `reschedule` action required by the server-derived authorization predicate.
3. `isExplicitCalendarRequest` considered the noun in “my schedule” an explicit calendar-write verb, so “What is on my schedule today?” was routed as a change and made a write tool eligible.

The bounded fix teaches `classifySemanticIntent` to recognize explicit day-plan and replan directives as planning/reschedule operations with the matching bounded scope. It does not authorize a direct calendar mutation: a new plan remains `operation=planning` and is eligible only for a draft proposal; rescheduling remains a draft proposal. Router selection adds the narrowly recognized Persian elliptical request `فردامو بچین` while excluding hypothetical, instructional, no-write, and replan forms. Calendar-write routing now requires semantic `write`/`mixed` evidence, while agenda and availability questions resolve to read-only calendar lookup. `tool-executor.ts` and existing approval controls remain in place.

## P1 fixture results

The following 12 deterministic cases pass after the change:

- Positive proposal cases: `برنامه فردامو بچین`, `فردامو بچین`, `برای فردا برنامه ریزی کن`, “Plan my day tomorrow”, and “Please replan my schedule after missed tasks”. Each selects the matching proposal and independently authorizes that draft; none exposes `commit_schedule`.
- Persian replan: `برنامه امروزمو دوباره بچین` selects/authorizes `propose_reschedule`.
- Negative/read cases: “What is on my schedule today?” and `برنامه‌مو تغییر نده، فقط بگو کِی وقت دارم` route to `workspace_insight`, retain My Work calendar reads, and do not expose proposal/commit/task-create tools. Instructional, negated task-create, and hypothetical cases remain tool-free and unauthorized.
- Repro test was red before the source change: 6/11 original acceptance cases failed. After the fix all 12 acceptance cases pass, including an additional explicit no-write control.

## Safety boundary and Prefetch checks

- `tool-executor.test.ts` checks matching draft authorization, wrong proposal operation rejection, explicit restriction rejection, a workspace-scoped approval lookup that does not dispatch a foreign-workspace action, and Prefetch denial for persistent drafts.
- Existing policy tests confirm proposal tools have `prefetch=false`; `chat-prefetch-policy.test.ts` confirms plan generation excludes proposal and mutation tools. Direct `chat-prefetch.test.ts` could not load in this checkout because importing Prisma requires the absent generated client; it is classified as **load failure**, not a test failure.
- Expired approval is covered by an existing integration test in `apps/api/tests/integration/ai.test.ts` (“expired actions cannot be approved”), but that DB-backed test was **not run** in this execution. No expiry behavior is newly claimed as verified here.
- Wrong workspace is checked at the shared approved-action boundary using user/workspace/status in the canonical DB lookup. This is a unit boundary test with a mocked absent result, not an end-to-end tenant isolation test.
- Insufficient application role/tenant membership is not represented by semantic intent and is still enforced by tool/workspace service policy. The existing authorization tests prove intent mismatch is rejected; no new role/tenant integration test is claimed.

## Verification

| Check | Result |
|---|---|
| Red-first P1 regression test before source edit | 6 failed / 5 passed in 11 cases; failures included planning authorization mismatch, Persian reschedule denial, and schedule query write-route regression. |
| Targeted offline unit set after edit: P1 fixture, intent resolution, chat router, semantic authorization, tool policy, bilingual stress, executor boundary, Prefetch policy | **8 files passed, 649 tests passed, 0 failed.** |
| `npm run ai:benchmark:stress` | **500/500 passed** (250 Persian, 250 English; 100/100 in each of five groups; provider calls 0; database writes 0). |
| `git diff --check` | Passed at last check. |
| `npm run typecheck` | **Blocked** before TypeScript compilation: Prisma engine download failed with TLS socket disconnect from `binaries.prisma.sh`. No lockfile/TLS/config workaround was applied. |
| `tests/unit/conversation-understanding.test.ts` and `tests/unit/chat-prefetch.test.ts` | **Could not load** because `src/generated/prisma/client.js` is absent. No assertions ran. |
| Database-backed integration (`tests/integration/ai.test.ts`, including expired approval) | **Not run**; no isolated integration DB/queue/provider setup was verified, and Prisma client generation was blocked. |
| Historical IDs `fa-route-instruction-7`, `en-route-reschedule-4` | No matches in checkout's `tests`, `scripts`, or `src`; not claimed as executed. |

## Residual limits and next step

P1 logic passes the bounded offline set and existing 500-case evaluator, but the repo-level typecheck and DB-backed approval/expiry/tenant integration path remain unverified. The production chat/provider loop was traced from source call sites but not executed end-to-end. Before treating this as a full release PASS, rerun typecheck and the isolated integration suite in an environment with the repository-pinned Prisma engine/generated client and an isolated test database/queue. No P2–P12 scope is included in this report.
