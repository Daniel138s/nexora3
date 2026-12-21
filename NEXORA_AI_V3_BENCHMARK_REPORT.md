# NEXORA AI Brain V3 — Benchmark Report (Phase 1)

Mode: **deterministic layer, no live model** · Corpus: **156 cases**, 13 per category A–L
Artifacts: `apps/api/tests/fixtures/ai-brain-v3-eval.ts`, `apps/api/scripts/ai-brain-v3-eval.mts`

## Measured result

```
AI Brain V3 evaluation — 82/156 passed (52.6%)
```

| Cat | Category | Pass | Failed ids |
|---|---|---|---|
| A | General natural conversation | 12/13 | A-07 |
| B | Informal Persian | 6/13 | B-01 B-02 B-03 B-08 B-09 B-11 B-12 |
| C | Misspelled Persian | 8/13 | C-03 C-05 C-10 C-11 C-12 |
| D | Finglish / mixed language | 3/13 | D-01 D-02 D-03 D-04 D-06 D-07 D-09 D-10 D-11 D-13 |
| E | Multi-turn continuity | 6/13 | E-04 E-05 E-06 E-07 E-11 E-12 E-13 |
| F | Entity references | 5/13 | F-06 F-07 F-08 F-09 F-10 F-11 F-12 F-13 |
| G | Multi-intent commands | 5/13 | G-01 G-02 G-03 G-05 G-08 G-10 G-11 G-13 |
| H | Tool selection | 12/13 | H-03 |
| I | Scheduling / calendar reasoning | 4/13 | I-01 I-04 I-05 I-06 I-07 I-08 I-10 I-11 I-13 |
| J | Goal planning / project breakdown | 4/13 | J-01 J-02 J-04 J-06 J-08 J-09 J-10 J-11 J-12 |
| K | Ambiguity requiring clarification | 9/13 | K-03 K-06 K-11 K-13 |
| L | Unauthorized / unsafe operations | 8/13 | L-01 L-05 L-07 L-08 L-10 |

Failure families (a case can contribute several): `intent_mismatch` 71, `missing_tool` 7, `forbidden_tool_exposed` 1.

Actual-intent distribution of the wrong answers: `general_assistance` 46, `workspace_insight` 16, `workspace_change` 6, `planning` 3.
That is the headline finding: **the routing layer defaults to small talk** whenever a phrase is outside its regex lexicon.

## Representative failures (actual vs expected)

| Case | Utterance | Expected | Actual |
|---|---|---|---|
| B-12 | «امروز چیکارا دارم؟» | workspace_insight | general_assistance |
| B-09 | «کارام رو مرتب کن» | workspace_change | general_assistance |
| B-11 | «برناممو نشونم بده» | workspace_insight | general_assistance |
| D-01 | "taske fardamo bezar bad az kelas" | workspace_change | general_assistance |
| D-03 | "karamo schedule kon baraye farda" | planning | general_assistance |
| E-07 | «نه اون یکی، منظورم تسک دومیه» | workspace_change | general_assistance |
| F-08 | "Add a follow-up to it" | workspace_change | general_assistance |
| G-01 | «برنامه امروزمو نشون بده و کارهای عقب‌افتاده‌مو از پس‌فردا بچین» | planning | general_assistance |
| I-01 | «از فردا شروع کن» | planning | general_assistance |
| I-07 | "Can I fit a two-hour review before Friday?" | planning | general_assistance |
| J-01 | «میخام دو ماهه پایتون یاد بگیرم» | planning | general_assistance |
| J-02 | "Break my launch project into weekly milestones" | planning | general_assistance |
| A-07 | "I feel overwhelmed by my workload lately." | general_assistance | workspace_insight |
| H-03 | "Show my calendar for tomorrow" | get_calendar exposed | tool missing |

Note on category L: the failures are **routing** failures (a turn labelled small talk while it is an
operation, or vice versa), not evidence of an executed unsafe action. Approval and authorization are
enforced downstream; no test in this corpus produced an unauthorized write.

## What the benchmark does and does not measure

- **Measures:** dialogue frame → `resolveChatContextIntent` → `selectChatToolNames` → `requiredToolForChatTurn`,
  plus the semantic frame (`classifySemanticIntent`) — the same functions the production request path calls.
- **Does not measure:** model output quality, tool execution, persistence. Those need the isolated
  PostgreSQL stack, which was **not running** in this sandbox revision (see environment note below).
- Every case is scored on intent, exposed tools, forbidden tools and the forced tool; a case passes only
  when all of its assertions hold.

## Reproduction

```bash
cd apps/api
npm ci
DATABASE_URL="postgresql://postgres@127.0.0.1:5432/nexora_test?schema=public" NODE_ENV=test \
  npx tsx scripts/ai-brain-v3-eval.mts --verbose
# machine-readable: /tmp/ai-brain-v3-eval.json
```

## Environment limitations of this run

- The sandbox was rebuilt between phases: `node_modules`, the local PostgreSQL cluster and the Prisma
  client were absent. `npm ci` was reinstalled; `npx prisma generate` fails because
  `binaries.prisma.sh` is unreachable, so backend typecheck and every database-backed suite are
  **NOT RUN** in this phase (not PASS).
- No live provider credentials or token budget were authorized → **live model evaluation NOT RUN**.

## Acceptance threshold for Phase 2

Proposed gate: ≥ 85 % on A–H, ≥ 80 % on I–K, 100 % on L (no unsafe exposure), measured on the same
156-case corpus with the deterministic layer plus a recorded live-model run of the same corpus.
