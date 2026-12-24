# Round 6.1.1 — Conversation Subscription Continuity Hotfix

## Baseline and final state

| | |
|---|---|
| Branch | `arena/7a354ff8-nexora3` |
| Expected baseline HEAD | `e057fc3712adcf547d33f7e8e72ab3f42bd9569f` |
| Actual baseline HEAD | `e057fc3` (identical) |
| Baseline `git status` | clean (the sandbox had reset to `7fc40ba`; the working tree was preserved in a `git stash` entry and the branch restored to `origin/arena/7a354ff8-nexora3`) |
| Final state | committed on this branch, tree clean |

## Regression reproduction (baseline `e057fc3`)

`apps/web/tests/chat-run-multiturn-continuity.test.ts`, run before any production change:

```
× delivers a second run to a subscription made during the first run
    AssertionError: expected '' to be 'follow answer'
× keeps one run and one listener per conversation
    AssertionError: expected 5 to be 1
Tests  2 failed | 11 passed (13)
```

M1 is the reported defect: a subscription made on `u:w:c1` while a run was active
received `settled`, then `idle` after `clearChatRun`, and then **nothing** for the next
turn, although `getChatRunState("u:w:c1")` held `follow answer`. M10 showed the second
half of the same root cause: five sequential turns left five runs in the registry.

M2–M8, M11, M12 are guards that already held; M9 verifies that a superseded run cannot
publish into the newer turn (it holds structurally because `stopChatRun` aborts the old
run and the new run rebinds the address).

## Root cause

Round 6.1 bound every subscription to a concrete `run.id` at subscribe time and delivered
only to `runId === run.id` (plus unbound entries on an address the run currently owned).
A `clearChatRun` removed the run from the registry, but the subscription kept
`runId = A.id`; the next run on `c1` had a different id, so the listener was never
notified. Nothing was ever unbound, so the same entries also accumulated one dead run per
message.

## Contract: conversation ownership vs run ownership

- **Address ownership (delivery):** a subscription follows the *address* it was made on
  and is served by whichever run currently owns that address in `index`. Real conversation
  addresses therefore survive settle → clear → next send without remount or resubscribe.
- **Run identity (isolation):** an explicit `runId` binding still exists and is what
  carries a *pending* subscriber across the pending → real transfer; the released pending
  address is never re-owned by a historical run and never broadcasts it.
- **Rebinding on start:** when a run starts on an address, every subscription already in
  that address's hub is rebound to the new run, so a superseded run can neither deliver
  nor settle the newer turn.
- **Retirement:** starting a run on an address retires the previous finished run there
  (index + registry), so the registry holds one run per conversation, not per message.

## Registry and listener cleanup

- `retireRun()` removes every alias and the origin key that still point at a finished run
  and drops it from the registry (M10: 5 turns → 1 run).
- `clearChatRun()` notifies the listeners that belong to the run, keeps the subscription
  (the page owns its lifetime), and removes the run.
- `resetChatRuns()` aborts runs, detaches only *its own* subscriptions and (without a
  predicate) clears the hubs; M12 shows zero further notifications after reset.
- Unsubscribe removes the exact subscription object from whichever hub holds it (M11).

## Changed files

| File | Change |
|---|---|
| `apps/web/src/features/assistant/chat-run-manager.ts` | address-ownership delivery rule, rebinding on start, `retireRun()` for superseded runs |
| `apps/web/tests/chat-run-multiturn-continuity.test.ts` | **new** — M1–M12, 13 tests, deferred promises only |
| `docs/ai-quality/round6-1-1-multiturn-hotfix.md` | this document |

`assistant-page.tsx`, backend, scheduling, API contracts, schema, prompts and routing were
not touched. The Round 6.1 pending isolation fix is preserved (M5, M7 and the 6.1 suite).

## Existing test hashes (before == after)

| File | SHA-256 |
|---|---|
| `apps/web/tests/chat-run-manager.test.tsx` | `3ba087b22513f7a8aa8a2d9bb92cfe4f9990ae319e6c71cd0cc67ec07ef7b598` |
| `apps/web/tests/chat-run-subscription-isolation.test.ts` | `c405de48e3b03921ddcf2fe7435a2bd322e7ba113d790d48b39117eab5b3272f` |
| `apps/web/tests/chat-run-navigation-independent.test.ts` | `603a7b314f417df2f3449c05ddc0ee8f53cb96890134bab24db98311575f8435` |

None of them was edited; the immutable independent file is unchanged. No existing
assertion conflicted with the fix.

## Validation (this revision)

| Command | Result |
|---|---|
| `npx vitest run` on manager, page continuity, 6.1 isolation, identity lifecycle, conversation switching, independent, multiturn | **7 files / 46 tests passed**, 0 skipped |
| `npx tsc --noEmit` | exit 0 |
| `npm run build` | exit 0 |
| Full web suite (`npx vitest run`) | 13 files passed, 1 failed: **65 passed / 14 skipped / 1 file blocked** |
| `tests/pages.test.tsx` | **BLOCKED** — `fetch failed … ECONNREFUSED 127.0.0.1:4000` (needs the API server); not a regression, not counted as passing |
| Browser E2E | **NOT RUN** (no browser binary / Playwright CDN unreachable) |

## Separate review note — `getPendingOriginState`

Yes: after A binds to `c1` and **before** any B is started, `getPendingOriginState("u:w:pending")`
returns A's state and therefore `conversationId: "c1"`. That is intentional for the pending
context that is still waiting for its own id, but it is indistinguishable — from inside the
manager — from a *fresh* New Chat context that the user just opened. The page guards the
call with `inPendingContext`, which the current code cannot prove for that case.
**Reserved for Round 6.2** as a required integration scenario: "open New Chat while a
previous pending run has already bound, before sending anything, and prove the page does
not adopt the previous conversation id". No UI change was made in this task and no browser
behaviour is claimed as proven here.

## Remaining risks

- A settled run stays in the registry until the next send on the same address or a clear;
  that is bounded per conversation, not global growth (M10).
- Delivery is synchronous and address-scoped; a listener subscribed to `c1` will see runs
  started on `c1` by any caller in the same tab, which is the intended page contract.
- Browser-level continuity remains unproven (E2E NOT RUN), and API-dependent web tests are
  blocked in this environment.

## Verdict

**R6.1.1 PASS** — mandatory regression suite (13/13), all related existing suites
(46/46 across 7 files), web typecheck and web build pass; the two BLOCKED items are
environmental and are not claimed as passing. Gate A is **not** GO. Round 6.2 and
Conversation Intelligence V2 were not started.
