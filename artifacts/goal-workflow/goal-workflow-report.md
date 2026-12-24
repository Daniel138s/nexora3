# Goal → Plan → Tasks → Schedule: verification follow-up

**Status:** fixes applied and static/unit checks pass; database-backed E2E and live cost comparison remain blocked by missing local services/credentials.
**Branch:** `arena/97639e94-nexora3`
**Base commit:** `7fc40ba10ca3f0feb047666f71b134acdde3d3eb`
**Date:** 2026-12-16

## Fixes made

- Fixed two invalid Prisma `AiDraft.orderBy.updatedAt` queries; `AiDraft` has no `updatedAt`, so these now use `createdAt`.
- Fixed Prisma-inferred unions in `workspace-context.ts` by using an empty `never[]` branch when optional calendar reads are disabled.
- Corrected Persian instructional-question detection and routed advisory schedule-recovery requests consistently with the benchmark fixtures.
- Added state coverage for schedule approval, full and partial calendar completion, and rejection.
- Updated API and Web lockfiles to remove the reported dependency vulnerabilities.

## Verification

| Check | Result |
|---|---|
| API `npm run typecheck` | **Passed** using `PRISMA_SCHEMA_ENGINE_BINARY=/bin/true` for client generation. The normal CLI engine download is inaccessible in this sandbox; generation uses the bundled schema WASM and completed successfully. No migrations were run with this override. |
| API `npm run build` | **Passed** with the same generation workaround. |
| API unit suite | **Passed:** 64 files, 1,238 tests. Includes the 502-case bilingual stress and 167-case intent benchmark fixtures. |
| Web typecheck | **Passed** |
| Web production build | **Passed** on Next.js 16.5.3 |
| Web isolated smoke suites | **Passed:** 4 files, 11 tests. |
| API/Web `npm audit` | **Passed:** 0 vulnerabilities reported in either app after lockfile fixes. |
| Database-backed integration/E2E | **Not run:** no PostgreSQL server is listening on localhost:5432. These tests need a dedicated test database; real persistence, approval, and schedule-event creation are therefore not claimed as verified. |
| Full Web smoke suite | The `pages.test.tsx` suite requires an API at localhost:4000 and failed with `ECONNREFUSED`; the other four suites passed. |
| Matched live baseline/current quality and actual tokens/cost | **Not measured:** no real provider credentials or running test database were available. Static routing fixture tests are not a substitute for model quality or cost measurements. |

## Remaining acceptance work

1. Run integration tests against a dedicated PostgreSQL test database, including goal draft → apply → task links → proposal → approval → persisted calendar IDs, duplicate retries and partial failures.
2. Run matched real-provider conversations against the pre-change baseline and current code; capture actual usage-ledger tokens, tool/LLM call counts and configured model pricing for simple/medium/complex scenarios.
3. Run the complete Web smoke suite with the API/test database available and inspect the goal/proposal/result display in the product UI.

No persistence success or live benchmark values are fabricated in this report.
