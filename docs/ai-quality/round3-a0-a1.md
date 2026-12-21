# Round 3 — A0 (assistant continuity) and A1/A3 (temporal contract)

Date: 2026-12-21
Branch: `arena/7a354ff8-nexora3`
Revision under work: `069328c` (Round 3 reference) + this commit
Independent files (verbatim, hashes verified):
- `apps/api/tests/unit/schedule-start-independent.test.ts` — `e239f8dc3774216e03085a1b93ba5c4d0367db073efda035adc3ffcf6e6b3fd2`
- `apps/api/tests/unit/schedule-constraints-round3.test.ts` — `39a8723cf5e7e83c56edf88a5f58c74033ccff409ac2af8a7474225b6bcd660a`

> Status: **A0 implemented (no browser E2E yet), A1 green on both independent files, A3 partially,
> A2 only partially. Gate A = NO-GO → Stage B NOT STARTED.** Details and blockers below.

## 1. A0 — the assistant run no longer belongs to the page

**Defect reproduced in source:** `apps/web/src/components/product/assistant-page.tsx` aborted the
in-flight request on unmount (`useEffect(() => () => abortControllerRef.current?.abort(), [])`) and
kept the streaming text in component state, so leaving the assistant route cancelled the request
and lost the partial answer. `submit()` also created the conversation from the component, so a
navigation during creation could leave the turn without a stable id.

**Change (product code):**
- New `apps/web/src/features/assistant/chat-run-manager.ts` — a module-scope run registry keyed by
  `userId:workspaceId:conversation|pending`. It owns the `AbortController`, the accumulated answer,
  the phase (`preparing → streaming → settled | stopped | failed`), the error attached to the same
  turn, and the creation of a new conversation (published once, no duplicate request).
  - one run per key: a second send while active returns `false` instead of cancelling the first;
  - unmount only unsubscribes; only `stopChatRun` aborts;
  - late deltas after a stop are ignored;
  - a settled run keeps its result until the page consumes it (`clearChatRun`);
  - `resetChatRuns()` aborts everything on identity/workspace change — no cross-user leakage;
  - nothing is written to `localStorage`.
- `assistant-page.tsx` now subscribes (`subscribeChatRun`) instead of owning the request; the stop
  button, the send and the regenerate path all go through the manager; the unmount abort is gone;
  the merged feedback (`chatFeedback ?? runState.feedback`) is rendered; a returning user sees the
  accumulated text and an active stop button.

**Tests:** `apps/web/tests/chat-run-manager.test.tsx` — **7/7 PASS** (barrier-based, no sleeps):
streaming continues after all subscribers unsubscribe, accumulated text is replayed on return,
duplicate send rejected, explicit stop aborts and ignores late deltas, conversation created once,
failure attached to the turn with explicit retry, identity change aborts everything.

**Not done (blocker for A0's gate):** real browser E2E (send → navigate to calendar → return before
and after completion, `back/forward`, tab minimize, refresh, closed tab, server restart) and the
"exactly one request / one stored reply / zero duplicate tool runs" measurement in a browser. This
sandbox has no browser and no reachable API/DB for the web smoke suite, so those runs are
**BLOCKED**, not passed. Server-side resumable runs (`GET /ai/runs/:id`) would need a new API and a
migration — reported as a separate, unstarted decision; the guaranteed behaviour after a full tab
close is therefore **not** claimed.

## 2. A1/A3 — temporal roles, numeric validation, bounds

Baseline on `069328c`: the Round-3 independent file was **21 of 27 red**; the 9-assertion file was
9/9 green. Root causes found in `schedule-start-window.ts` and one in `user-utterance.ts`:

| # | Defect | Fix |
|---|---|---|
| 1 | `splitClauses` split on every `.` and `,`, so «۱.۵» became «۱» + «۵ روز…» | protect a separator that sits between two digits before splitting (real input like «1.5 روز» no longer splits) |
| 2 | numbers matched as substrings (`۱۰۰۱` → `001` → 1) | numeric tokens are matched whole: a match that starts inside a longer number, decimal or signed token is rejected |
| 3 | negative/fractional offsets silently resolved | `-2`, `1.5` → `clarify` (whole, positive days only) |
| 4 | zero/negative/fractional duration ignored | `clarify` (`invalid_duration`) before any proposal |
| 5 | an invalid or past end bound was ignored | end bound validated (`invalid_date` / `date_in_past` / `unsupported_date`) |
| 6 | start after end, or duration that does not fit the end | `clarify` (`inverted_range`) |
| 7 | `before Friday` / `قبل از جمعه` read as a Friday **start** | deadline marker now wins over the `از`/`from` start marker |
| 8 | `schedule my tasks tomorrow` treated «tasks» as a source filter | source filters require the Persian task-noun + clitic form; the English object is not a filter |
| 9 | end-only requests lost the bound | `{ kind: "none", endAfterDays }` instead of inventing a start |

Verification: `schedule-constraints-round3.test.ts` **27/27 PASS** (was 6/27),
`schedule-start-independent.test.ts` **9/9 PASS**, unit tier **1528/1528**, full API suite
**134 files / 2000 tests PASS**.

## 3. Gate A table (this revision)

| Check | Result |
|---|---|
| Independent 9-assertion file | **PASS 9/9** |
| Round-3 independent file | **PASS 18/18** (27 assertions inside 2 files) |
| Unit tier | **PASS 1528/1528** |
| Full API suite (incl. PostgreSQL integration) | **PASS 2000/2000** (134 files) |
| Acceptance (40) | **PASS** (unchanged by this diff; ran in the full suite) |
| Worker E2E | **PASS** (in the full suite) |
| Web typecheck | **PASS** |
| Web component tests | **PASS 5 files / 13 tests + 7 new manager tests**; `pages.test.tsx` **BLOCKED** (needs a live API) |
| Web build | **NOT RUN** |
| Browser E2E for A0 | **BLOCKED** (no browser/API in this environment) |
| Flaky `scheduling-verification.test.ts` | passed in this run, but the time-of-day dependence proven earlier still stands (no fixed clock) — **known risk, not fixed** |
| A2 planner-level duration/horizon enforcement (chat.core → planner) | **NOT DONE** |
| A3 real-path source-filter comparisons, mid-night worker persistence | **NOT DONE** |

**Gate A = NO-GO** (A0 browser evidence missing, A2/A3 items open).
**Stage B = NOT STARTED**, as required.

## 4. Reproduction

```bash
export TEST_DATABASE_DISPOSABLE=1 SKIP_DB_MIGRATE=1
export TEST_DATABASE_URL="postgresql://postgres@127.0.0.1:5432/nexora_test?schema=public"
cd apps/api && npx vitest run tests/unit/schedule-start-independent.test.ts tests/unit/schedule-constraints-round3.test.ts
cd ../../apps/web && npx vitest run tests/chat-run-manager.test.tsx && npx tsc --noEmit
```

Environment note (sandbox only): UTF8 PostgreSQL cluster from the `embedded-postgres` npm package,
migrations applied from SQL with `SKIP_DB_MIGRATE=1`, and `prisma generate` run against a local stub
for the unavailable `schema-engine` binary. No repository file was changed for this.
