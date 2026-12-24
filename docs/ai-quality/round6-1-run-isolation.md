# Round 6.1 — Chat Run Identity and Subscription Isolation

## Baseline and final revision

| | |
|---|---|
| Branch | `arena/7a354ff8-nexora3` |
| Baseline HEAD | `3688df1cd2611244fce0013d7f27f0a12808304e` (matches the expected baseline) |
| Baseline `git status` | clean |
| Final revision | see the commit that contains this file; tree clean after commit |

## Root cause

`chat-run-manager.ts` released the pending entry from `index` when a run received its
real conversation id, but kept the pending key alive in two other places:

1. `listenersFor(run)` **always** re-read `hubs.get(run.originKey)`. Subscriptions were
   stored as bare listeners, so any later subscriber on the same pending string joined
   the same hub and received the historical run's deltas.
2. `resolveForRead(key)` fell back to a registry scan by `originKey`, so the released
   pending address still resolved to the old run — `getChatRunState(pending)` returned
   `c1`, and a fresh New Chat context could inherit it.

Result: the pending address acted as a broadcast channel for an unrelated historical
run. Duplicate-send prevention was unaffected (it used `index`), which is why B could
start while still inheriting A's stream.

## Failing-before evidence (unmodified baseline)

`apps/web/tests/chat-run-subscription-isolation.test.ts`, run on `3688df1`:

```
× does not serve a historical run to a fresh subscriber   AssertionError: expected 'streaming' to be 'idle'
× starts B on the released pending key while A is streaming   AssertionError: expected 'A1A2' to be 'B1'
× supports three consecutive new conversations   AssertionError: expected false to be true
Tests  3 failed | 7 passed (10)
```

The third failure was a fault in the new test itself (it started three runs before
letting any of them bind); it was corrected to bind each run before starting the next,
and it then exercised the real contract. No other assertion was relaxed.

## Identity and ownership contract

- Every logical run has a stable `id` (`run-N`), independent of every address it answers.
- A subscription is a record `{ listener, runId }`. `runId === null` means "the run that
  currently owns this address" and is honoured only while that run is still the owner in
  `index`.
- When a run receives its real id, its subscriptions are **transferred** to the real key
  and bound to its run id; the pending key is left with no entries of that run.
- `resolveForRead(key)` is now a strict owner lookup. A released pending address returns
  `undefined` — it never resurrects a historical run.
- New backward-compatible extension: `getPendingOriginState(originKey)` — an explicit,
  read-only adoption channel that reports the newest run started from that address *only*
  if it already has a real id. It delivers no deltas and is not a state channel.

## Changed files

| File | Change |
|---|---|
| `apps/web/src/features/assistant/chat-run-manager.ts` | run ids, subscription ownership, subscription transfer on bind, strict `resolveForRead`, `getPendingOriginState`, reset detaches only its own subscriptions |
| `apps/web/src/components/product/assistant-page.tsx` | adoption of the server-assigned id now goes through `getPendingOriginState` (minimal change; required to consume the explicit identity API) |
| `apps/web/tests/chat-run-subscription-isolation.test.ts` | **new**: 10 deterministic regression tests |
| `apps/web/tests/chat-run-manager.test.tsx` | one assertion that encoded the defect (`getChatRunState(pending)` returning the real id) replaced by the new contract — real key and adoption read are now both asserted |
| `docs/ai-quality/round6-1-run-isolation.md` | this document |

## Commands and exact results (this revision)

```
npx vitest run tests/chat-run-manager.test.tsx tests/assistant-page-run-continuity.test.tsx \
  tests/chat-run-subscription-isolation.test.ts tests/chat-run-identity-lifecycle.test.tsx \
  tests/assistant-conversation-switching.test.tsx tests/chat-run-navigation-independent.test.ts
→ Test Files 6 passed (6); Tests 33 passed (33)

npx vitest run        → 12 files passed, 1 failed; 52 passed | 14 skipped
                        (only tests/pages.test.tsx: `fetch failed … ECONNREFUSED 127.0.0.1:4000`,
                        it needs the API server; environment, not a regression)
npx tsc --noEmit      → exit 0
npm run build         → exit 0
```

New suite coverage: fresh pending subscription after A binds; late delta while B
prepares; late delta after B binds; B finishes before A; A finishes before B; stop B
while A continues; clear B without losing A; three consecutive new conversations; scope
reset during pending creation; listener cleanup after unsubscribe; duplicate-send
prevention. All use deferred promises — no sleeps.

## Independent test hash

`apps/web/tests/chat-run-navigation-independent.test.ts`

- before: `603a7b314f417df2f3449c05ddc0ee8f53cb96890134bab24db98311575f8435`
- after:  `603a7b314f417df2f3449c05ddc0ee8f53cb96890134bab24db98311575f8435` (unchanged)

## Remaining risks and blocked checks

- **BLOCKED**: browser E2E (no browser binary, Playwright CDN unreachable) and
  `tests/pages.test.tsx` (needs the API on :4000). Not claimed as passing.
- Backend, scheduling, AI routing, schema and prompts were not touched.
- Another consumer could still read a released pending address through
  `getChatRunState`; it now gets `idle`, which is the intended contract.
- Gate A is **not** GO. Round 6.2 and Conversation Intelligence V2 were not started.

## Verdict

**R6.1 PASS** (web manager + assistant continuity suites, typecheck and build green; the
defect is reproduced on the baseline and fixed; browser E2E and API-dependent suites
remain BLOCKED and are not counted).
