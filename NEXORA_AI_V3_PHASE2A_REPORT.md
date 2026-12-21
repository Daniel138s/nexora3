# NEXORA AI Brain V3 — Phase 2A Report (LLM-native routing + dynamic tool discovery)

Status: **implemented and measured, NOT enabled.** The new pipeline is wired behind a flag whose
default is `shadow`; production behaviour is unchanged. The measured improvement criterion is **NOT met**
in this offline configuration and is reported as such below.

## 1. Source files modified / added

| File | Change |
|---|---|
| `apps/api/src/modules/ai/routing/native-routing.ts` | **new** — tool catalog, `interpretTurn`, `discoverTools`, rollout flag, shadow diagnostics |
| `apps/api/src/modules/ai/conversation-router.ts` | wired into the single routing decision point (`resolveConversationPlan`) behind `AI_ROUTING_V3` (`off`/`shadow`/`on`, default `shadow`) |
| `apps/api/scripts/ai-brain-v3-eval.mts` | added `--track=A|B`; track A preserved unchanged as the historical baseline |
| `apps/api/tests/unit/native-routing.test.ts` | **new** — 12 tests for interpretation, discovery and the safety boundary |
| `NEXORA_AI_V3_PHASE2A_REPORT.md` | this report |

No frontend change, no Prisma model change, no public API change, no approval/idempotency change.

## 2. Architecture changes

- **Interpretation is separated from authorization.** `interpretTurn` decides *what* the turn means; it
  never grants execution. A model-inferred write (`explicitness !== "explicit"`) returns
  `requiresClarification: true` and `actionable: false`, so it cannot unlock a write tool.
- **Dynamic tool discovery replaces bucket lists when enabled.** `discoverTools` ranks a server-owned
  allowlisted catalog (`TOOL_CATALOG`, 23 tools with domains, mode and approval requirement) against the
  request tokens, the detected domains and the semantic frame. Write tools are withheld unless the turn is
  actionable and explicit; approval-gated *proposal* tools may appear in a planning turn because they
  never write.
- **Three distinct notions preserved:** discoverability (catalog) → exposure (what the model sees) →
  execution (existing policy, ownership, approval, idempotency — untouched).
- **Rollout:** `AI_ROUTING_V3=shadow` (default) computes the new decision and records divergences without
  changing behaviour; `on` replaces intent + tool exposure; `off` is the old path. Shadow never executes.

## 3. Before / after benchmark results (same 156-case corpus, same labels)

| Track | Pipeline | Result |
|---|---|---|
| A (baseline, historical) | deterministic cascade only | **82/156 (52.6 %)** |
| B (Phase 2A, `on`) | interpretation + discovery, deterministic inputs, no model | **75/156 (48.1 %)** |

Track B is **worse** than the baseline: `intent_mismatch` 73, `missing_tool` 7, `forbidden_tool_exposed` 4.
The two tracks are not interchangeable measurements: track A measures the old cascade, track B measures the
new pipeline fed with **no model understanding at all** (`understanding: null` in the evaluator).

## 4. Remaining failures — why

1. **The information is not there.** The corpus failures are mostly *upstream* of discovery: 46 baseline
   failures fall to `general_assistance`. Without a model reading, `interpretTurn` has nothing better than
   the same semantic frame, so it cannot recover them. This is the honest limit of an offline track.
2. **`classifySemanticIntent` returns `operation: "unknown"` for colloquial Persian/Finglish**, so the
   semantic fallback stays conservative and the turn remains small talk.
3. **4 forbidden-tool exposures appear once proposal tools are allowed in planning turns.** Safety signal:
   must be resolved before `AI_ROUTING_V3=on` is ever set in production.

## 5. Tool discovery behaviour (measured)

- Returns only catalog names (test: "only ever returns names from the server-owned catalog").
- Deterministic for the same input, honours the cap (`maxTools`, default 8).
- Write tools withheld for non-actionable turns and for model-inferred writes (2 dedicated tests).
- Deterministic router's tools are pinned so nothing silently disappears.
- Multi-domain request yields both planning and read tools (calendar + tasks).
- 12/12 unit tests green: `npx vitest run tests/unit/native-routing.test.ts`.

## 6. Authorization test results

- Existing safety boundary untouched: `blocksUnconfirmedWrite`, approval, ownership, idempotency all
  still run after routing.
- New tests prove exposure ≠ permission: an inferred delete never exposes `delete_task`; a non-actionable
  turn exposes zero write tools.
- **Not run in this phase:** the full authorization integration suites (need PostgreSQL; see §7).

## 7. PostgreSQL integration test results

**NOT RUN.** The sandbox was rebuilt between phases; `node_modules`, the PostgreSQL cluster and the Prisma
client were absent. `npm ci` was reinstalled, but `npx prisma generate` fails because
`binaries.prisma.sh` is unreachable, so no DB-backed suite (integration, e2e, acceptance) executed in this
phase. They are **NOT PASS**.

Reproduction once a DB + generated client exist:

```bash
cd apps/api
npx prisma generate && npx prisma migrate deploy
TEST_DATABASE_DISPOSABLE=1 SKIP_DB_MIGRATE=1 \
TEST_DATABASE_URL="postgresql://postgres@127.0.0.1:5432/nexora_test?schema=public" \
  npx vitest run tests/integration tests/acceptance tests/unit
```

## 8. GapGPT compatibility

Unchanged: the new layer sits above the provider. No tool name, schema or call shape changed, so the
provider contract (tool calls, `parallel_tool_calls: false`, non-streamed tool turns) is untouched.
Live provider verification: **NOT RUN** (no credentials/budget authorized).

## 9. Token and latency measurements

Not available in this phase: no live provider call was made (`Track B` uses deterministic inputs only).
Bounding is unchanged (existing agent budgets `AI_AGENT_MAX_TOOL_ROUNDS`,
`AI_AGENT_MAX_TOTAL_TOOL_CALLS`); the new path adds **zero** provider calls in shadow mode and at most one
catalog block to the prompt when enabled.

## 10. Remaining limitations, risks and the decision

- **Decision: do not enable.** `AI_ROUTING_V3` default is `shadow`; enabling now would regress quality
  (−4.5 points) and expose 4 forbidden tools in the corpus.
- **Next step (Phase 2B):** record a model-understanding fixture for the 156 cases (one bounded call per
  case, ~156 requests) and re-run track B with `understanding` populated. Only that measurement can show
  whether model-assisted interpretation beats the cascade. Exact command:
  `npx tsx scripts/ai-brain-v3-eval.mts --track=B --understanding=/path/to/recorded.json` (the flag is the
  one piece not yet implemented; the evaluator already accepts an understanding hook in `interpretTurn`).
- **Risks:** threshold-based interpretation may trade latency for accuracy; tool catalog maintenance becomes
  a product artifact; shadow divergence logs must be rotated (bounded to 200 entries in-process).
- **Unverified:** live-model quality, token cost, DB-level end-to-end execution — all explicitly NOT RUN.
