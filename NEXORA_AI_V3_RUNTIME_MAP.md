# NEXORA AI Brain V3 — Runtime Map (Phase 1)

All paths are relative to `apps/api/src/`.

## 1. Request lifecycle

```
POST /ai/chat (ai.routes.ts → ai.controller.ts)
  → chat.service.ts              auth, rate/concurrency gate, conversation ownership
  → chat/chat.core.ts (4 372 LOC) the orchestrator
      1. normalize + language detect        chat-language.ts, dialogue-intelligence.ts
      2. dialogue frame                     buildDialogueFrame()  (dialogue-intelligence.ts)
      3. deterministic intent               resolveChatContextIntent()   chat-context-router.ts:337
      4. semantic frame                     classifySemanticIntent()     semantic-intent.ts:224
      5. model understanding (optional)     conversation-understanding.ts
      6. single routing decision            resolveConversationPlan()    conversation-router.ts:32
           • trusted only at confidence ≥ 0.72 (:34, :53)
           • tool exposure: selectChatToolNames()
           • forced tool:   requiredToolForChatTurn()
      7. context assembly                   chat-context-budget.ts, workspace-context.ts,
                                            conversation-memory.ts, goal-context.ts, continuity-context.ts
      8. model call                         gateway.ts → providers/gapgpt.provider.ts
      9. tool execution                     ai.tools.ts (1 285 LOC) + ai-tool-policy.ts +
                                            ai-tool-authorization.ts
     10. server-side argument repair        e.g. schedule start: schedule-start-window.ts,
                                            applied in chat.core.ts:3672-3700
     11. persistence                       conversation.ts, dialogue-state.repository.ts, usage-ledger.ts
     12. pending approvals                 draft.service.ts + aprovação endpoints
POST /ai/chat/stream  → same path, SSE via gateway; tool-enabled turns are non-streamed (see §3)
Agent missions        → agent-run.service.ts (1 218 LOC) + agent-worker.ts
```

## 2. Who decides what

| Decision | Owner | Evidence |
|---|---|---|
| Is this a follow-up or a new topic? | deterministic dialogue frame | `dialogue-intelligence.ts` |
| Metalinguistic / hypothetical / negated / advice mode | deterministic | `user-utterance.ts`, `analyzeUserUtterance` |
| Intent (5 buckets) | deterministic cascade of regex cues | `chat-context-router.ts:337-…` |
| Semantic domain/action/operation | weighted phrase lexicon | `semantic-intent.ts:224` |
| Refinement of intent by the model | **only if confidence ≥ 0.72** | `conversation-router.ts:34,53` |
| Which tools are exposed | deterministic `selectChatToolNames` | `chat-context-router.ts` |
| Forced tool (tool_choice) | deterministic `requiredToolForChatTurn` | same file |
| Concrete arguments (dates, ids) | model fills, **server repairs/overrides** | `chat.core.ts:3672-3700`, `schedule-start-window.ts` |
| Authorization / ownership | domain services + policies | `ai-tool-authorization.ts`, `ai-tool-policy.ts` |
| Approval requirement | pending actions + draft service | `draft.service.ts`, approval endpoints |
| Budget of agent missions | env budgets | `agent-run.service.ts:682,717,873` |

## 3. Provider layer (`providers/gapgpt.provider.ts`)

- OpenAI-compatible chat completions; tool calls parsed from `message.tool_calls` (:143).
- `parallel_tool_calls: false` (:89, :128) — one tool per round.
- **Streaming and tools are mutually exclusive**: `if (request.onTextDelta && tools.length === 0)` (:131) —
  a tool-enabled turn is a blocking request; the SSE stream only carries prose.
- Forced structured output uses `tool_choice: {type:"function"}` (:128).

## 4. Agent runtime capabilities (evidence-based)

| Capability | Supported? | Evidence |
|---|---|---|
| Multi-step tool calling | yes | `agent-run.service.ts` loop with `round + 1` (:873) |
| Tool result feedback to the model | yes | steps recorded and appended to the conversation |
| Multiple rounds | yes, bounded | `env.AI_AGENT_MAX_TOOL_ROUNDS` (:873) |
| Total tool-call budget | yes | `env.AI_AGENT_MAX_TOTAL_TOOL_CALLS` (:682, :717) |
| Persistence of runs/steps | yes | `agent-run.service.ts`, `agent-worker.ts` |
| Clarification and continuation | yes | clarification steps + resume path (:561 comment) |
| Approval and resume | yes | pending actions + draft/approval services |
| Retry / recovery | partial | job retry with budget carry-over; no per-step idempotency key |
| Idempotency | partial | `idempotencyKey` on proposals/commits, not on tool execution |
| Parallel tool calls | **no** | provider sends `parallel_tool_calls:false` |
| Streaming with tools | **no** | provider falls back to non-streaming when tools exist (:131) |
| Per-step verification | partial | `verifyInternalActionResult` on internal actions |

## 5. Where the model is structurally prevented from reasoning

1. **Intent is decided before the model speaks** (`chat-context-router.ts:337`). The model cannot turn a
   turn classified as `general_assistance` into a planning turn; it only receives the tools of the chosen bucket.
2. **Model refinement is discarded below 0.72** (`conversation-router.ts:34`). A correct low-confidence
   reading loses to the regex cascade.
3. **Dates/ids are overwritten server-side** (`chat.core.ts:3672`). Correct for safety, but a valid model
   reading of an unusual date form is silently replaced by `clarification`.
4. **Tool-enabled turns cannot stream** (`gapgpt.provider.ts:131`), so any conversational turn that needs a
   tool shows no token-level progress.
