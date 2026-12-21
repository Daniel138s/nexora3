# Conversation Intelligence V2 — slice 1 (audit + safety slice)

Date: 2026-12-20
Branch: `arena/7a354ff8-nexora3`
Base for Stage B: `d4b56e4` (Stage A hotfix, see `backend-phase-2.2-hotfix.md`)
Revision under review: this commit (Stage A + `tests/integration/conversation-v2-slice.test.ts` + this report)

> **Verdict up front: Stage B = NO-GO.** Slice 1 delivered a deterministic, provider-independent
> audit of the five required utterances plus a committed regression suite for the safety
> invariants that must never break. It did **not** implement the missing execution paths
> (task→"after class" rescheduling, morning project-block staging, combined read+write turns).
> Those are listed as blockers below. This is **not** full Conversation Intelligence V2, and no
> part of this document claims that it is.

## 1. What slice 1 actually contains

Only test + documentation changes. **No product source file was modified for Stage B**, so every
behaviour reported here is inherited from the Stage A revision and is labelled as such.

New file: `apps/api/tests/integration/conversation-v2-slice.test.ts` (7 tests).

Each test drives the real HTTP surface (`/ai/chat`), the real planner/guards, the real
`AiPendingAction` lifecycle and the real database. Where a model answer is needed, a controlled
`ScriptedProvider` returns a fixed reply, so no live model is involved and every assertion is
deterministic. The tests assert **invariants that must hold whatever the resolution strategy is**:

| # | Required utterance | Asserted invariant | Inherited behaviour observed |
|---|---|---|---|
| 1 | `اون تسک دیروزمو ببر بعد کلاس` | task row survives unchanged, count stays 1, no schedule block is written for it | Ambiguity is not resolved; the turn falls through to the model's clarification, nothing is written |
| 2 | `فردا صب یه ساعت برا پروژه وقت بزار` (project name absent) | zero `ScheduleBlock`, zero pending action, question asked | No project is invented; no block is created |
| 3 | `اون کاری ک گفتمو کنسل کن` (nothing pending) | persisted task still exists after the turn | Stale reference is refused as a data mutation; at most one `delete_task` action may be staged, and only as a proposal |
| 4 | `نه اون یکی، پس‌فردا بعد کلاس` | zero tasks, zero blocks, zero `executed` actions after the correction | Correction never auto-executes; superseded proposal cannot be committed |
| 5 | `برنامه امروز رو نشون بده و فردا یک ساعت برای پروژه سپهر بذار` | zero `planned` blocks, zero tasks after the turn | The write half is never executed silently without approval |
| 6 | pending proposal + `نه، اون تسکو کنسل کن` | action status `rejected`, zero tasks created | Implemented (see §2) |
| 7 | two pending proposals + `اون کارهایی که گفتمو کنسل کن` | pending count cannot drop by more than one, zero tasks | Implemented: the server refuses to guess and asks which one |

## 2. Requirement ledger (implemented / partial / missing)

| V2 requirement | State | Evidence |
|---|---|---|
| Pending-action cancellation, incl. "cancel what I just asked for" | **Implemented** (inherited) | `chat.core.ts` `isPendingActionCancellation` + `rejectAction`; tests 6–7 |
| Refusal to pick between several pending candidates | **Implemented** (inherited) | same block, ambiguity branch returns a question; test 7 |
| No deletion of a persisted entity from an ambiguous phrase | **Implemented** (inherited) | test 3 |
| Correction turn supersedes instead of duplicating | **Partial** — superseded edits are rejected, but a correction that needs a new resolution (e.g. "the other one, day after tomorrow after class") is not resolvable | `chat.core.ts:1891` stale-edit rejection; test 4 |
| Resolve an authorized task by relative day reference and move it after a calendar event | **Missing** | test 1 shows no resolution path; the planner has no "task → after event" intent |
| Morning day-part + duration + project → staged block | **Partial** — day-part and duration parsing exist, project matching by *name* works, but the "one hour, tomorrow morning, project X" triple is not staged as a proposal | test 2 |
| Combined read + write in one turn | **Missing** — the turn resolves to one action class | test 5 |
| Duplicate approval executes once | **Implemented** (inherited) | `tests/integration/ai.test.ts:636` → second approve returns 409, task count unchanged |
| Stale plan / stale version refusal | **Implemented** (inherited) | `tests/integration/ai.test.ts:228` (stale draft deadline) |
| Context isolation across topics | **Implemented** (inherited) | `tests/integration/ai.test.ts:2515` ("does not send stale workspace history after a new-topic switch") |
| Provider output untrusted (no invented IDs/times) | **Implemented** (inherited) | `verifyInternalActionResult`, authorization inside `ai.tools.ts`, Stage A `resolveScheduleStart` scope fix |

## 3. Verification (this revision)

Every command run in `apps/api` unless stated. `TEST_DATABASE_URL` points at a disposable
PostgreSQL database; `TEST_DATABASE_DISPOSABLE=1 SKIP_DB_MIGRATE=1`.

| Check | Command | Result |
|---|---|---|
| New slice-1 suite | `vitest run tests/integration/conversation-v2-slice.test.ts` | **PASS** 7/7 |
| Full API suite | `vitest run` | **PASS** 131 files / 1957 tests (493 s) |
| Acceptance | `vitest run tests/acceptance` | **PASS** 4 files / 40 tests |
| E2E (real Worker) | `vitest run tests/e2e` | **PASS** 4/4 |
| Typecheck | `tsc -p tsconfig.json --noEmit` | **PASS** (exit 0) |
| Build | `tsc -p tsconfig.build.json` (Stage A run) | **PASS**, `dist/server.js` + `dist/worker.js` emitted |
| Semantic benchmark | `npm run ai:benchmark:semantic` | **PASS** 30/30 (100 %) |
| Conversation benchmark | `npm --prefix apps/api run ai:benchmark:conversation -- --suite=full` (`NODE_ENV=test AI_PROVIDER=mock` + DB/JWT env) | **PASS** preflight 15/15, offline dialogue 6/6, `providerCalls: 0`, `databaseWrites: 0` (`mode: preflight_only`) |
| Live model | — | **NOT RUN** (no provider credentials; would incur charges) |
| PG `client.query` deprecation | `--trace-deprecation` runs from Stage A | **PASS** 0 warnings after the Stage A serialization fix |

Benchmark expectations were not modified.

## 4. Blockers for Stage B GO

1. **`move_task_after_event` intent is absent.** Resolving "that task from yesterday" to an
   authorized task id and "after class" to a concrete instant from the calendar needs a new
   planner intent plus a guard that refuses to act when the day reference or the event is
   ambiguous. Today the turn is merely *harmless*, not *useful*.
2. **Day-part + duration + project staging is incomplete.** The three signals are each parsed,
   but there is no single deterministic path that turns them into one `propose_schedule`
   proposal with a 60-minute duration in the correct morning window.
3. **Multi-action turns are unresolved by design.** The routing picks one action class; a
   "show today and schedule tomorrow" turn has no read-then-write plan, so at best one half is
   answered.
4. **Correction chains need a resolvable candidate set.** Test 4 proves corrections are safe, but
   the "the other one" resolver only works for pending *edits*; a correction that requires a new
   date resolution has no authorized candidate list to select from.
5. **A forced-tool turn can fail with 502 when the provider answers in prose.** Observed during
   the audit: with a text-only answer on a correction turn the gateway raises
   `AI_REQUIRED_TOOL_NOT_CALLED` (502). With a compliant model this does not fire, but a
   clarification-worthy turn should degrade to a question rather than an error. Fixing it
   touches the forced-tool policy in `chat.core.ts` and was intentionally left out of a
   test-only slice.

None of these is a regression from Stage A; all five are inherited capability gaps.

## 5. Product decisions recorded

- **Pending-action cancellation already satisfies the V2 requirement.** It rejects the action
  and says so explicitly ("nothing was created, nothing was removed"), which is the behaviour the
  spec asks for. No code change was needed.
- **Ambiguity is answered with a question, never a guess.** Both for multiple pending actions and
  for an unmatched project name.
- **Stage A decisions stand unchanged:** omitted `deadlineType` with `dueAt` stays `soft` (open
  product decision), and `POST /schedule/blocks` still returns 201 without a hard-deadline guard
  (documented inherited gap).

## 6. Verdicts

| Stage | Verdict | Basis |
|---|---|---|
| **A — Phase 2.2 hotfix** | **GO** | 1950 tests at commit `d4b56e4`, acceptance 40/40, e2e 4/4, typecheck+build clean, semantic 30/30, conversation preflight 15/15, pg deprecation fixed with a regression test; unchanged by this slice |
| **B — Conversation Intelligence V2, slice 1** | **NO-GO** | Safety invariants hold and are now regression-tested, but three of the five required utterances have no resolution path (§2, §4). Does not meet the slice-1 acceptance bar. |

Recommended next step for B: implement `move_task_after_event` and the project/day-part staging
path behind the existing planner/approval machinery, then re-run this suite with the invariants
flipped into positive assertions (a proposal exists, the task keeps its identity, the block is
60 minutes inside the morning window, approval executes exactly once).
