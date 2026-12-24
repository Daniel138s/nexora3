# NEXORA AI Brain V3 — Phase 2 Implementation Plan

Baseline: 82/156 (52.6 %). Target gate: ≥ 85 % on A–H, ≥ 80 % on I–K, 100 % on L, plus one recorded
live-model run of the same corpus.

## Ranked fixes

| # | Fix | Conversational quality | Reliability | Security | Effort | Token cost |
|---|---|---|---|---|---|---|
| F1 | Let the model own intent; keep regexes as *hints* (raise/soften the 0.72 gate, blend deterministic + model votes) | ★★★★★ | ★★★★ | neutral | M | +1 small call/turn |
| F2 | Per-request tool exposure (`retrieve-then-expose`: model picks from a declared catalog) instead of per-bucket lists | ★★★★★ | ★★★★ | ★★★ (needs allow-list) | L | −context, +1 catalog block |
| F3 | Streaming with tools (emit prose deltas before/after tool rounds) | ★★★★ | ★★★ | neutral | M | neutral |
| F4 | Finglish normaliser + transliteration lexicon feeding the same frame | ★★★★ | ★★★ | neutral | M | neutral |
| F5 | Multi-intent decomposition (split turn into sub-requests, route each, merge) | ★★★★ | ★★★ | ★★★ (each sub-request authorized) | L | +1 planning call |
| F6 | Date/entity resolution: keep the server contract, but let the model propose candidates and ask only when truly ambiguous | ★★★ | ★★★★ | ★★★★ | M | neutral |
| F7 | Paragraph-level trace instrumentation (routing reason, model understanding, tools, rounds) | ★★ | ★★★★★ | neutral | S | neutral |
| F8 | Parallel tool calls where the provider supports them | ★★ | ★★★ | ★★★ | S | −rounds |

Legend: S < 1 day, M 1–3 days, L 3–7 days.

## Phase 2 sequencing

1. **Week 1 — instrumentation + corpus in CI.** Ship F7 (trace spans: intent source, confidence, exposed
   tools, rounds, tokens) and wire `scripts/ai-brain-v3-eval.mts` into CI as a regression gate with the
   current 82/156 baseline. No behaviour change.
2. **Week 2 — F1 (model-owned intent) behind a flag.** Compare regex-only vs blended routing on the
   corpus; require no regression on L (unsafe) and K (ambiguity) before enabling.
3. **Week 3 — F2 + F3.** Catalog-based tool exposure and streaming for tool turns; both are additive to
   the provider contract and keep approvals unchanged.
4. **Week 4 — F4 + F6.** Finglish normaliser and candidate-based date resolution; extend the corpus with
   30 more D/F cases before shipping.
5. **Week 5 — F5 + F8**, only if the corpus shows multi-intent and latency remain top failure families.

## Definition of done for Phase 2

- Corpus ≥ 200 cases, including the 156 committed here, all still enforced.
- Deterministic + live-model results recorded side by side in `NEXORA_AI_V3_BENCHMARK_REPORT.md`
  with date, model id and request/token counts.
- L category: 100 % (no unsafe exposure) in both modes.
- Approval, authorization, ownership and idempotency invariants unchanged (existing suites green).

## Explicit non-goals

- No framework migration (LangGraph etc.) is proposed: the measured gaps are intent ownership, tool
  exposure and streaming, none of which require a new runtime.
- No rewrite of chat, memory or tool execution in Phase 1 — the corpus and instrumentation are the
  deliverable.
