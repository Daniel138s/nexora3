# Round 5 — re-run on the current revision (addendum)

Date: 2026-12-21 · Branch `arena/7a354ff8-nexora3` · HEAD `dad5945`
(descends from the Round 5 implementation commit `5edab4c` and the Phase 2A/2B routing
commits; the reviewed Round 4 archive `77893f7` is an ancestor).

## Brief integrity

The Round 5 instruction supplied to this run is **truncated at A2.1**
(«Establish the authoritative scheduling contract»); everything after it — including the
remaining A2 requirements and Stage B — was not present. No `Nexora-Round5` document
exists in the workspace. Work was therefore limited to the sections that are available,
plus the still-applicable Round 3/4 requirements.

## Independent regression files (immutable)

| File | SHA-256 (repo == attachment) |
|---|---|
| `apps/web/tests/chat-run-navigation-independent.test.ts` | `603a7b314f417df2f3449c05ddc0ee8f53cb96890134bab24db98311575f8435` |
| `apps/api/tests/unit/schedule-start-independent.test.ts` | `e239f8dc3774216e03085a1b93ba5c4d0367db073efda035adc3ffcf6e6b3fd2` |
| `apps/api/tests/unit/schedule-constraints-round3.test.ts` | `39a8723cf5e7e83c56edf88a5f58c74033ccff409ac2af8a7474225b6bcd660a` |

All three verified byte-identical to the attachments; none edited, copied or excluded.

## Executed on `dad5945`

| Check | Command | Result |
|---|---|---|
| Web A0 suites (independent + manager + identity lifecycle + conversation switching + remount) | `apps/web: npx vitest run tests/chat-run-navigation-independent.test.ts tests/chat-run-manager.test.tsx tests/chat-run-identity-lifecycle.test.tsx tests/assistant-conversation-switching.test.tsx tests/assistant-page-run-continuity.test.tsx` | **5 files / 23 tests PASS** |
| Web typecheck | `apps/web: npx tsc --noEmit` | **PASS** |
| Web production build | `apps/web: npm run build` | **PASS (exit 0)** |

## NOT RUN (environment, not PASS)

| Check | Blocker |
|---|---|
| `schedule-start-independent`, `schedule-constraints-round3`, `schedule-round4` | The workspace was rebuilt without a generated Prisma client; `npx prisma generate` fails because `binaries.prisma.sh` is unreachable, so the API test runner cannot start (`code.charCodeAt` startup error). |
| Backend typecheck, API integration/acceptance/e2e, schedule worker, replan, `scheduling-verification` | Same blocker plus no PostgreSQL cluster in this environment. |
| Browser E2E (E2E-01…E2E-10) | No browser binary, Playwright CDN unreachable, no `@playwright/test` dependency. Specs and runner are committed (`apps/web/e2e/`, `scripts/e2e-assistant.sh`, `.github/workflows/e2e-assistant.yml`). |
| Live model / token and latency measurement | No credentials or approved budget. |

## Stage status on this revision

- **A0.1 / A0.2 / A0.3**: implemented in `5edab4c` (action-specific navigation state, run
  identity transfer with released pending slot, current-key adoption guard). Covered here
  by 23 green web tests, including the immutable independent file (2/2).
- **A0.5 component scenarios**: C1/C2/C3 green in `assistant-conversation-switching.test.tsx`;
  C6/C7 in `assistant-page-run-continuity.test.tsx`; C4/C5/C8/C9/C10 covered at manager level.
- **A0 browser E2E**: **BLOCKED** (unchanged; prepared, not executed).
- **A1 temporal contract**: unchanged since Round 4/5; this revision could not re-execute the
  API resolver suites (blocker above), so no new pass is claimed.
- **A2 window durability**: unchanged — proposal/commit evidence stands from Round 4; the
  **Worker/Replan/Retry durability test remains NOT RUN**, and the requirement text after
  A2.1 was not available.

## Gate A decision

**NO-GO** on this revision: browser E2E BLOCKED and the database-backed verifications
(including the A2 Worker/Replan proof) NOT RUN. **Stage B not started.**
