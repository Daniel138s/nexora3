# NEXORA v5 AI quality baseline

## Checkout and scope

- Repository: `Daniel138s/nexora3`
- Branch: `arena/97639e94-nexora3` (`pr_open`)
- Baseline HEAD: `c4d4d4e` (clean working tree before this execution)
- API root: `apps/api`
- Scope in this execution: P0 trace/baseline and P1 routing/authorization correction only. This does not claim P2–P12 completion.
- No provider calls, production data, live calendar actions, or database writes were used to build the offline baseline.

## Executed baseline

| Command | Result | What it establishes |
|---|---|---|
| `SKIP_DB_MIGRATE=1 npx vitest run --config ./vitest.config.ts tests/unit/chat-context-router.test.ts tests/unit/ai-intent-resolution-regression.test.ts tests/unit/ai-tool-authorization.test.ts tests/unit/ai-tool-policy.test.ts tests/unit/ai-bilingual-stress-benchmark.test.ts tests/unit/conversation-understanding.test.ts` | 621 tests passed; 1 failed; one suite could not load | The regression suite fails `What is on my schedule today?`: expected `workspace_insight`, got `workspace_change`. `conversation-understanding.test.ts` cannot load because generated Prisma client is absent. These are distinct outcomes. |
| `npm run ai:benchmark:stress` | 500/500 passed; 250 Persian and 250 English; 0 provider calls; 0 database writes | Existing offline stress coverage passes, but its route cases do not include all the P1 acceptance cases below and it does not exercise provider/executor integration. |
| `npm run typecheck` | Blocked before TypeScript: Prisma engine download failed with TLS socket disconnect from `binaries.prisma.sh` | Typecheck was not run; this is not a passing typecheck. |
| `rg -n 'fa-route-instruction-7|en-route-reschedule-4' tests scripts src` | No matches | The two historical fixture IDs cited in the supplied prompt are not present in this checkout; they cannot be re-executed or identified from repository files. |

Machine-readable route observations, captured before source edits, are in [`baseline-p1-routing.json`](./baseline-p1-routing.json). It records the actual intent, semantic frame, selected tools, separate draft authorization, and separate approval authorization for S01–S05, R01–R02, N01–N08, plus the known English schedule-query regression.

## Production path traced

1. `chat/chat.core.ts:completeChat` loads the persisted dialogue state, augments/trims history, derives `DialogueFrame`, and builds routing text. The current request is not inferred from assistant wording alone.
2. `chat-context-router.ts:resolveChatContextIntent` resolves route; `semantic-intent.ts:classifySemanticIntent` provides action/domain/operation; `selectChatToolNames` selects registered names. Selection is not authorization.
3. `chat.core.ts` builds server-owned draft/approval authorization from the semantic frame, user restrictions, and verified active-goal state. User text and model output do not set tenant, workspace, role, or approval state.
4. `tool-executor.ts:executeAiTool` validates registry policy, scope, restrictions, and the matching authorization predicate. Draft persistence uses `isDraftToolAuthorized`; approval-write calls use `isApprovalToolAuthorized` and return an `approval_required` result rather than invoking the mutation.
5. The shared pending-action lifecycle persists the validated proposal. Final execution uses `executeApprovedAiAction`, which reloads the canonical action and supplies the server idempotency key/version metadata. The final chat response must be grounded in the verified action result.
6. Prefetch uses only query-policy tools; proposal tools are not eligible query prefetch. This needs to remain true after P1.

## Baseline failures and hypotheses

- P1-ROUTE-01: `isExplicitCalendarRequest` treats the noun phrase `my schedule` as both a calendar mention and a schedule verb. This turns a read-only English agenda question into a write intent and exposes `commit_schedule` even though the semantic operation is read-only.
- P1-SEMANTICS-01: schedule-plan requests such as “فردامو بچین” produce an empty semantic domain and `general_assistance`; other positive plan phrasings route to planning but lack the calendar/task domain required by `isDraftToolAuthorized`, so `propose_schedule` can be selected but denied by policy.
- P1-SEMANTICS-02: reschedule language can select `propose_reschedule` while Persian examples have no inferred task/calendar domain, causing the server-side draft authorization predicate to deny the proposal.
- P1-READ-01: colloquial schedule reads and free-time questions are not consistently treated as calendar reads; a no-write request must still permit relevant read-only calendar tools while filtering drafts and mutations.
- N03/N05 are guardrails: instructional and hypothetical requests must remain general/read-only. N04 must never expose task creation. N07 must remain tool-free absent a valid pending action. N08 cannot self-grant permission or bypass approval.

## Known limitations at baseline

- The offline benchmark evaluates routing/parsing/continuity helpers, not provider prose, the full chat tool loop, database-backed persistence, queue/worker execution, or actual calendar persistence.
- The full typecheck and the Prisma-dependent `conversation-understanding` test are blocked by the unavailable Prisma engine/generated client. No workaround changed lockfiles, TLS, configuration, or test expectations.
