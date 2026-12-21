# Phase 2.2 hotfix — independent schedule-start verification (round 2)

Date: 2026-12-21
Branch: `arena/7a354ff8-nexora3`
Baseline commit: `880d38abee3c77dbe5f8e1be43ca102f85cee600` (HEAD at start of this round, clean worktree)
Independent test: `apps/api/tests/unit/schedule-start-independent.test.ts`
SHA-256: `e239f8dc3774216e03085a1b93ba5c4d0367db073efda035adc3ffcf6e6b3fd2` (matches the provided file byte for byte; untouched)

## 1. Headline

The independent 9-assertion suite **failed 9/9** on the baseline revision. Every failure was a real
defect of `resolveScheduleStart`, not a test artefact. After the rewrite in
`apps/api/src/modules/ai/chat/schedule-start-window.ts` the suite is **9/9 PASS** and the previous
schedule-start suites stay green (80/80, later 96/96 with the new boundary file).

The full backend suite is **1981 passed / 1 failed**. The single failure is an inherited,
time-of-day-dependent test that is unrelated to this change and is proven below with an injected
clock. Per the gate rule this keeps **Gate A = NO-GO**, therefore **Stage B was not started**.

This round supersedes the optimistic Stage A verdict recorded in
`docs/ai-quality/backend-phase-2.2-hotfix.md`: the earlier suite was written together with the
implementation and did not cover relative day offsets, slash dates or clause roles at all.

## 2. Baseline evidence (before any change)

```
$ cd apps/api && TEST_DATABASE_DISPOSABLE=1 SKIP_DB_MIGRATE=1 \
  TEST_DATABASE_URL="postgresql://postgres@127.0.0.1:5432/nexora_test?schema=public" \
  npx vitest run tests/unit/schedule-start-independent.test.ts
Tests  9 failed (9)
```

| Utterance | expected | actual (baseline) | root cause |
|---|---|---|---|
| `کارهای امروزمو از پسفردا بچین` | 2 | 0 | first temporal candidate wins; «امروز» (a source filter) beat «از پس فردا» |
| `کارهای دیروزمو از فردا بچین` | 1 | `clarify` | the past *source* date was validated as a start date |
| `schedule my tasks due Friday starting tomorrow` | 1 | 6 | «due Friday» (deadline) read as the start |
| `کارامو تا جمعه بچین` | null | 6 | «تا جمعه» (end bound) read as the start |
| `برای امروز فقط گزارش بده و از 2027-02-30 شروع کن` | `clarify` | 0 | the read-only clause date masked an impossible date in the actionable clause |
| `از ۳۱ روز دیگه شروع کن` | `clarify` | null | no `N روز دیگه` pattern at all |
| `start in 31 days` | `clarify` | null | no `in N days` pattern at all |
| `از 2027/02/30 شروع کن` | `clarify` | null | only `YYYY-MM-DD` was scanned, slash dates were invisible |
| `از ۲۰ روز دیگه به مدت ۱۴ روز برنامه بچین` | 20 or `clarify` | null | same missing offset pattern; duration not modelled |

## 3. What changed (one production file)

`apps/api/src/modules/ai/chat/schedule-start-window.ts` — `resolveScheduleStart(text, now, timezone)`
keeps its public signature (`number | null | "clarify"`); the legacy
`extractScheduleStartAfterDays` and `localScheduleDateAfter` are unchanged. The analyzer behind them
was rewritten to be role-aware:

1. **Duration is read first and masked** («به مدت ۱۴ روز»، «for 14 days»؛ ساعت/هفته) so a duration
   can never be mistaken for a start offset.
2. **Every temporal expression is collected with its position**: relative days, `N روز دیگه/بعد`,
   `in N days`, `N days from now`, Persian/English weekdays, `YYYY-MM-DD`, `YYYY/MM/DD`,
   `YYYY.MM.DD` and Jalali/Hijri years (`13xx`/`14xx` → unsupported calendar).
3. **Role per expression**: `start` (preceded by «از/starting/from»), `deadline`
   («تا/until/by/due/before»), `source` (a task noun immediately before the date: «کارهای دیروزمو»),
   `ignored` (read-only, negated, advisory, hypothetical, or quoted spans), else `bare`.
4. **Role-aware selection**: an explicit `start` wins; a single bare day in a planning clause is a
   start; a bare date in a fragment without a planning verb is deprioritised («برنامه امروز رو» +
   «نشون بده» + «ولی فردا رو بچین» → 1); two competing days, or two days joined by «یا»/«or»,
   produce `clarify`.
5. **Read-only intent is decided for the whole utterance** («برای امروز فقط گزارش بده» is split
   into two fragments by the clause splitter, and the read verb lives in the second one).
6. **Validation stays strict**: impossible Gregorian dates, past dates, unsupported calendars and
   offsets outside 0..30 are `clarify`; `null` only means "no start stated".
7. **Duration versus horizon**: the last planned local day is `start + duration - 1`, so
   `S=20, D=14 → 33 > 30 → clarify`; `S=20, D=11 → 30` is allowed; `S=30, D=1` allowed,
   `D=2` not. The 0..30 cap itself was not raised.

## 4. Contract after the change

| Input | Result |
|---|---|
| `از امروز شروع کن` / `از 0 روز دیگه` | `0` (offset 0 is valid) |
| `از 30 روز دیگه`, `start in 30 days`, `2027-03-22` | `30` |
| `از 31 روز دیگه`, `start in 31 days`, `2027-03-23` | `clarify` (`beyond_horizon`) |
| `از ۳۱ روز دیگه` (Persian digits) | `clarify` |
| `از 2027/02/30`, `از 2027-02-29`, `از 2028-02-29` on 2027-02-20 | `clarify` (`invalid_date`, `invalid_date`, `beyond_horizon`) |
| `از 2028-02-29` on 2028-02-20 | `9` (leap day valid) |
| `کارهای دیروزمو از فردا تا جمعه بچین` | `1`, `endAfterDays: 6` |
| `کارامو تا جمعه بچین` / `show me tomorrow's schedule` | `null` |
| `از فردا یا پس فردا شروع کن` | `clarify` (`ambiguous_date_scope`) |
| `از امروز نچین` | `clarify` (`negated_date_scope`) |
| `از دیروز شروع کن` | `clarify` (`date_in_past`) |

## 5. Verification (this revision, real commands)

Environment: Node 22.22.3, npm 10.9.8, `pg` 8.23.1, `pg-pool` 3.14.0, `prisma` 7.10.1,
`@prisma/client` 7.10.1, `@prisma/adapter-pg` 7.10.1, PostgreSQL 19.0 (UTF8), vitest 5.0.5.

| Check | Command | Result |
|---|---|---|
| Independent suite | `vitest run tests/unit/schedule-start-independent.test.ts` | **PASS 9/9** |
| Schedule-start suites (independent + legacy + new boundaries) | `vitest run tests/unit/schedule-start-*.test.ts tests/unit/conversation-v2-start.test.ts` | **PASS 96/96** |
| Unit tier | `vitest run tests/unit` | **PASS 1510/1510** |
| Acceptance (original 40) | `vitest run tests/acceptance` | **PASS 40/40** |
| Worker E2E | `vitest run tests/e2e` | **PASS 4/4** |
| Full backend suite | `vitest run` | **FAIL 1981 passed / 1 failed** (133 files; inherited, see §6) |
| PostgreSQL integration | included in the full run | **PASS** except §6 |
| pg deprecation trace | `NODE_OPTIONS=--trace-deprecation vitest run tests/integration/pg-transaction-serialization.test.ts` | **PASS**, 0 occurrences of `already executing a query` |
| Typecheck | `tsc -p tsconfig.json --noEmit` | **PASS** |
| Build | `tsc -p tsconfig.build.json` | **NOT RUN this round** (no production build change; previous round emitted `dist/server.js` + `dist/worker.js`) |
| Semantic benchmark | `npm run ai:benchmark:semantic` | **PASS 30/30**, accuracy 100 |
| Conversation benchmark | `npm --prefix apps/api run ai:benchmark:conversation -- --suite=full` | **NOT RUN this round** (ran preflight 15/15 with `providerCalls: 0` in the previous round) |
| Live model | — | **NOT RUN** (out of gate, would incur provider charges) |
| CI checks | GitHub Actions run `50703174071` | **FAIL** at the Web smoke step, inherited: the same step fails on `c2cf371`, the commit before this work; backend steps of that run are green |

## 6. The one failing test (inherited, proven time-dependent)

`tests/integration/scheduling-verification.test.ts > accounts a protected 60-minute commitment once
against a 120-minute task during real trigger replanning`

It builds a locked block at `now + 4h .. now + 5h` with a real `Date.now()` and then asserts that
**every** added block starts at or after the locked block's end. The planner fills the earliest free
slot of the day, so the assertion only holds when the current local hour happens to be before the
availability window. Reproduced with an injected clock (same fixture, three batch times):

```
now=2027-01-05T03:30:00Z (07:00 Tehran) locked=07:30-08:30 added=04:30-05:30 overlap=false allAfterLocked=false
now=2027-01-05T09:00:00Z (12:30 Tehran) locked=13:00-14:00 added=09:05-10:05 overlap=false allAfterLocked=false
now=2027-01-05T19:00:00Z (22:30 Tehran) locked=23:00-00:00 added=04:30-05:30 overlap=false allAfterLocked=true
```

The product invariant does hold in all three cases: the protected block is never overlapped and the
task total stays 120 minutes. The failing assertion is a test-design defect (time-of-day dependent),
not a scheduling regression. It was **not** modified, skipped or weakened, as required.

Recommended (needs your decision, it changes a test's assertion): pin the clock with an injected
`batchTime`/`now` and assert "no overlap with the locked block, starts after `now`, total 120 minutes"
instead of "everything is after the locked block".

## 7. Gate and verdicts

| Item | Verdict |
|---|---|
| Independent 9/9 | **PASS** |
| Acceptance 40/40, Worker E2E 4/4, unit 1510/1510, typecheck, benchmarks | **PASS** |
| Full backend suite | **FAIL** — 1 inherited time-dependent test |
| **Gate A** | **NO-GO** |
| **Stage B** | **NOT STARTED** (gate not proven) |

## 8. Reproducing this round

```bash
# environment: UTF8 PostgreSQL + generated Prisma client are prerequisites (see §9)
export TEST_DATABASE_DISPOSABLE=1 SKIP_DB_MIGRATE=1
export TEST_DATABASE_URL="postgresql://postgres@127.0.0.1:5432/nexora_test?schema=public"
cd apps/api
npx vitest run tests/unit/schedule-start-independent.test.ts      # 9/9
npx vitest run tests/unit                                         # 1510/1510
npx vitest run --reporter=dot                                     # 1981 pass, 1 fail (§6)
```

## 9. Environment notes (sandbox only, no repository change)

- The sandbox ships no PostgreSQL: a UTF8 cluster was created from the `embedded-postgres` npm
  package (PostgreSQL 19). A `SQL_ASCII` cluster must not be used — it makes
  `varchar(120)` count bytes and every Persian title insertion fails with P2000.
- `prisma migrate deploy` needs the native `schema-engine` binary from `binaries.prisma.sh`, which
  this sandbox cannot reach. Migration SQL was applied directly from `prisma/migrations/*/migration.sql`
  in order with `SKIP_DB_MIGRATE=1`, and `prisma generate` was allowed to run against a local stub
  placed at `node_modules/@prisma/engines/schema-engine-debian-openssl-3.0.x` (client generation
  itself is the WASM path). Nothing in the repository was modified for this.

## 10. Product decisions still open

1. Omitted `deadlineType` with `dueAt` stays `soft` while the migration backfilled old rows `hard`
   (unchanged from the previous round).
2. `POST /schedule/blocks` still accepts a manual block that breaks a hard deadline (returns 201);
   documented, not changed.
3. Whether a replan may fill time *before* a protected commitment (the behaviour behind §6) is a
   product question; the current planner does, and the failing test disagrees.
