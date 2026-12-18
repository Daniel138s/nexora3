# Goal → Plan → Tasks → Schedule workflow

**Status:** implementation work in progress; unit-tested, but not acceptance-complete.
**Branch:** `arena/eac5283b-nexora3`
**Baseline commit:** `c9c7a9a379a03f34288a8fbcf40971e66ad57a30`
**Report date:** 2026-12-16

## Implemented in this workspace

- Added a typed goal context with user-grounded provenance/confidence, duration/capacity extraction, eight-week interpretation for a two-month goal, goal-reference resolution, and ambiguity detection.
- Reuses existing `AiDraft`, dialogue-state, goal/task and schedule-proposal records; no new database table or migration was introduced.
- Loads goal-plan drafts scoped by user and workspace, merges persisted goal metadata back into dialogue context, and records verified task IDs, proposal IDs and calendar-event IDs on the existing applied draft.
- Keeps task/calendar writes behind the existing Planner apply and pending-action approval flows. A schedule commit is constrained to a persisted successful proposal and its recommended scenario; failure/rejection leave the plan available for review rather than claiming completion.
- Extends dialogue state to carry active goal/plan/execution context and reflect schedule proposal approval and result state.
- Adds unit coverage for goal interpretation, references, provenance bounds, eight-week duration, persisted goal metadata, and state transitions.

## Verification performed

| Check | Result |
|---|---|
| Targeted tests (`goal-context.test.ts`, `dialogue-state.test.ts`) | **Passed:** 2 files, 26 tests |
| esbuild syntax/transpile check of the six changed AI modules | **Passed** |
| `git diff --check` | **Passed** |
| API TypeScript typecheck | **Blocked / failed:** generated Prisma Client is absent; `prisma generate` previously failed because TLS to `binaries.prisma.sh` could not be established. Current `tsc` exits 2 with 366 diagnostics, including 4 missing generated-client imports and cascading implicit-`any` errors. No clean typecheck is claimed. |
| API build | **Not verified:** build requires Prisma Client generation, which is blocked by the same engine-download issue. |
| Web build | **Not verified:** `next` is not installed in this checkout. |
| Database-backed E2E / persistence / approval run | **Not run:** no verified database-backed workflow run is available in this environment. Thus persistence and side-effect completion are not claimed. |
| Baseline-vs-new dialogue benchmark, simple/medium/complex quality and actual cost | **Not run:** no matched baseline measurement or real token/cost telemetry was captured. No results are fabricated. |

## Acceptance items still open

1. Regenerate Prisma Client in a network-enabled environment, then resolve any genuine type errors and pass API typecheck/build.
2. Run database-backed end-to-end verification for goal draft → preview/apply → task creation → schedule proposal → explicit approval → persisted event IDs; include duplicate/retry and partial-failure cases.
3. Run the same representative conversations against baseline and changed code, reporting quality and actual token/tool-call/cost data for simple, medium and complex cases.
4. Review the existing UI path for visible goal/plan/proposal/approval/result states (no UI changes are included in this patch yet).
5. Re-run the complete relevant test suite and produce final acceptance evidence.

## Notes

- The targeted tests cover pure goal/dialogue-state behavior, not Prisma transaction behavior or real persistence.
- Earlier `npm ci --ignore-scripts` in `apps/api` reported one critical dependency audit finding; it was not remediated as part of this workflow change.
- No user data, credentials, or fabricated benchmark values are included.
