# NEXORA AI Brain V3 — Audit (Phase 1)

Scope: backend only. Method: read the real code, then measure it with a 156-case corpus executed
through the same functions the request path uses. No architecture was rewritten.

## Headline measurement

- **82/156 (52.6 %)** of realistic turns are routed correctly by the deterministic layer
  (`NEXORA_AI_V3_BENCHMARK_REPORT.md`).
- 46 of the 74 failures land on `general_assistance`; 16 land on `workspace_insight`.
- Root shape: intent is chosen by an ordered regex cascade **before** the model is consulted, and a model
  reading below confidence 0.72 is thrown away.

## Confirmed defects (measured, with evidence)

### D1 — Intent cascade defaults to small talk (Severity: High)
- **Where:** `src/modules/ai/chat-context-router.ts:337` (`resolveChatContextIntent`), ~660 lines of
  `if (CUE.test(latest))` in priority order.
- **Symptom:** unknown phrasings fall to `frame.turnKind === "new_topic" → general_assistance` (:376).
- **Measured:** D (Finglish) 3/13, I (scheduling) 4/13, J (goal planning) 4/13, B (informal Persian) 6/13.
- **Root cause:** the lexicon is the decision procedure; anything outside it is "small talk".
- **Expected:** unknown-but-actionable phrasing should be resolved by the model with the full tool set,
  not by the regex fallthrough.

### D2 — Model understanding is discarded below a hard threshold (Severity: High)
- **Where:** `src/modules/ai/conversation-router.ts:34` and `:53` (`understanding.confidence >= 0.72`).
- **Symptom:** a correct model classification at 0.6 has no effect; a wrong regex wins.
- **Risk:** the model's conversational flexibility is capped by the router's; this is the single largest
  blocker for "LLM-native" behaviour.

### D3 — Tool exposure is a coarse bucket (Severity: Medium-High)
- **Where:** `selectChatToolNames(intent, text)` — tools are chosen per intent bucket, not per request.
- **Measured:** 7 cases never expose the tool the turn needs (e.g. H-03 "Show my calendar for tomorrow"
  does not expose `get_calendar`), and 1 case exposes a forbidden tool.
- **Consequence:** the model cannot "just call" a capability that its bucket does not carry, which is the
  structural reason a ChatGPT-like assistant cannot work here yet.

### D4 — Scheduling language is understood only through curated forms (Severity: Medium)
- **Where:** `chat/schedule-start-window.ts`, `user-utterance.ts`.
- **Measured:** I-01 «از فردا شروع کن», I-07 "Can I fit a two-hour review before Friday?", I-13
  "Show me free slots this afternoon" all miss their intent.
- **Note:** when the form *is* recognised the server-side contract is strict and correct (offset 0–30,
  inclusive window, server overrides the model's date). The defect is coverage, not arithmetic.

### D5 — Finglish has no real support (Severity: Medium)
- **Measured:** 10/13 failures; the lexicon contains no transliteration mapping
  (grep for `taske|barname|karamo` finds a handful of incidental strings, not a mapping).
- Bars a large share of real Iranian users who type Latin Persian.

### D6 — Multi-intent turns are collapsed to one bucket (Severity: Medium)
- **Where:** the cascade returns a single `ChatContextIntent`.
- **Measured:** G 5/13; G-01 mixes a read ("show today's plan") and a write ("schedule overdue from
  the day after tomorrow") and is currently routed to one bucket.
- **Consequence:** one half of the request is silently dropped.

### D7 — Tool-enabled turns cannot stream (Severity: Medium, UX)
- **Where:** `providers/gapgpt.provider.ts:131` (`if (request.onTextDelta && tools.length === 0)`).
- **Consequence:** exactly the turns where NEXORA acts (scheduling, task creation) have no streaming
  feedback; perceived latency equals the full model round.

### D8 — No parallel tool calls (Severity: Low-Medium)
- **Where:** `gapgpt.provider.ts:89,128` (`parallel_tool_calls: false`).
- **Consequence:** multi-entity requests cost N sequential rounds; see token cost section.

### D9 — False-insight routing for emotional/ambiguous text (Severity: Low)
- **Measured:** A-07 "I feel overwhelmed by my workload lately." → `workspace_insight` (expected
  `general_assistance`). Word-level cues ("workload") leak into data-retrieval routing.

## Risks (not proven defects)

- **R1** The 0.72 threshold may be tuned for one provider; a model change can silently shift behaviour.
- **R2** Forced tool + non-streaming path means a slow provider blocks the whole request; the worker
  budgets bound it, but the user sees nothing meanwhile.
- **R3** Server-side date override is safe but can convert a valid unusual date into a clarification
  loop (observed in K: 9/13).
- **R4** Category L failures are routing failures; no unauthorized action was executed in any test.

## What is *not* broken (verified)

- Server-authorized scheduling contract (offset bounds, inclusive windows, immutable dates).
- Approval/idempotency plumbing (`draft.service.ts`, `idempotencyKey`, `verifyInternalActionResult`).
- Agent runtime budgets and multi-round tool loops (`agent-run.service.ts:682,717,873`).

## Confidence

- **High** for D1–D8: each is measured by the corpus and anchored to a source line.
- **Medium** for D9: single case.
- **Unverified:** model-side quality, provider latency, token cost per turn — they require a live,
  budgeted run which was **NOT RUN** in this phase.
