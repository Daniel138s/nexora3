# NEXORA AI Brain V3 — Phase 2B Report

Status: **code changes implemented; measurement NOT RUN on this revision.** The environment reset repeatedly
during the phase (working tree reverted to the branch base with `node_modules`, the generated Prisma client
and PostgreSQL removed), so the benchmark and the new tests could not be executed here. Nothing is claimed
as passed. `AI_ROUTING_V3` remains **shadow**.

## 1. Changed files
| File | Change |
|---|---|
| `apps/api/src/modules/ai/routing/native-routing.ts` | model-first `interpretTurn` + `validateUnderstanding`; multi-intent `intents[]`; capability-based `requiredCapabilities`; `discoverTools` with one eligibility gate for ranked **and** pinned names, `rejected[]` for unknown/ineligible names |
| `apps/api/scripts/ai-brain-v3-eval.mts` | `--understanding=<file.json>` feeds recorded model understanding into Track B; the run mode is recorded in the JSON |
| `apps/api/tests/unit/native-routing.test.ts` | +6 tests: pinned write tool cannot bypass eligibility, unknown pinned name rejected, legitimate pin kept, model-first beats the deterministic candidate, invalid model readings rejected, multi-intent keeps both capabilities |

## 2. Confirmed root causes fixed (from Phase 2A code)
- **A** `interpretTurn` returned the deterministic intent before looking at the model. → A validated model
  reading is now preferred; the deterministic path is the fallback when no reading exists.
- **B** `discoverTools` merged pinned names after write filtering. → Pinned names now pass the same
  `eligible()` gate; anything unknown or ineligible is dropped and reported in `rejected`/`withheld`.
- **C** Ranking was English-lexicon overlap. → Ranking is capability-first
  (`requiredCapabilities` derives capabilities from domains/operation, language independent); lexical
  overlap is now a 0.5-weight tie-breaker.
- **D** One primary intent. → `TurnInterpretation.intents[]` (model `secondaryRoutes`, capped at 3), and
  discovery unions the capabilities of every intent.
- **E** Track B had no model input. → `--understanding=` fixture support (recording not produced here: no
  authorized live/budgeted calls).

## 3. Safety model
Interpretation is never authorization. A model reading is accepted only with: known intent, evidence
non-empty, confidence ≥ 0.35, no unstated write (an inferred write becomes `requiresClarification`).
Execution-time policy, ownership, approval and idempotency are untouched.

## 4. Measurements
| Track | Last measured | Revision |
|---|---|---|
| A (deterministic, historical) | 82/156 (52.6 %) | Phase 1 commit `667ef9f` |
| B (Phase 2A pipeline, no model input) | 75/156 (48.1 %) | Phase 2A commit `24fbcbb` |
| B on this revision | **NOT RUN** | environment reset |
| C (real chat + disposable PostgreSQL) | **NOT RUN** | no PostgreSQL / generated Prisma client |

## 5. Required commands (ready to run)
```bash
cd apps/api && npm ci && npx prisma generate && npx prisma migrate deploy
export TEST_DATABASE_DISPOSABLE=1 SKIP_DB_MIGRATE=1 \
  TEST_DATABASE_URL="postgresql://postgres@127.0.0.1:5432/nexora_test?schema=public"
npx vitest run tests/unit/native-routing.test.ts
npx tsx scripts/ai-brain-v3-eval.mts --track=A
npx tsx scripts/ai-brain-v3-eval.mts --track=B --understanding=/path/to/recorded.json
npx vitest run tests/integration tests/acceptance
```

## 6. Remaining risks
- Unmeasured change: the rewrite must be re-benchmarked before any `on` rollout.
- Track B still needs a recorded-understanding fixture; without it the pipeline cannot exceed the cascade.
- Track C scenarios (entity grounding, approval lifecycle, persisted state) remain unverified in this
  environment.
