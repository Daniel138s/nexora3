# NEXORA v18.9 — Phase 2B: Persistent Dialogue Intelligence

## Scope

This release introduces a versioned, persisted dialogue-state layer for saved AI conversations. It is intentionally separate from the human-readable message history and does not replace the existing AI permission checks or action execution services.

## Implemented architecture

- `AiDialogueState` is a one-to-one child of `AiConversation`; deleting a conversation cascades to its dialogue state.
- State is JSONB with an explicit schema version and monotonically incremented revision.
- State parsing validates the schema version, status, timestamps, workspace scope, slots, pending operation, and question metadata before use.
- The state captures the original intent, normalized slots, missing slots, collected answers, workspace identity/scope, verified entity references, pending action reference, and the last clarification question.
- State has a 24-hour active TTL, a 7-day completed/idle TTL, and a 30-day post-expiry retention window.
- A PostgreSQL lease serializes turns for the same conversation across API replicas. It is time-limited and is not held as a database transaction while the model is running.
- User turns are persisted before provider I/O. The assistant message and final dialogue state are persisted atomically in one transaction.
- Context restoration adds a compact synthetic original-request/clarification pair only when the current turn is classified as a continuation and the relevant messages have fallen outside bounded history.
- Explicit new-topic messages do not restore the previous request.
- Workspace/entity identifiers are treated as references, not authorization. Tool services must re-check permissions and workspace scope for every operation.

## Main files

- `apps/api/src/modules/ai/dialogue-state.ts`
- `apps/api/src/modules/ai/dialogue-state.repository.ts`
- `apps/api/src/modules/ai/dialogue-intelligence.ts`
- `apps/api/src/modules/ai/semantic-intent.ts`
- `apps/api/src/modules/ai/chat.service.ts`
- `apps/api/prisma/schema.prisma`
- `apps/api/prisma/migrations/20261206100000_persistent_ai_dialogue_state/migration.sql`
- `apps/api/src/modules/ai/dialogue-state.test.ts`

## Operational notes

1. Apply the migration with `npm run db:deploy` before deploying the API version that reads/writes `AiDialogueState`.
2. Generate Prisma Client using `npm run db:generate` (also performed by the package build/typecheck/test scripts).
3. Deploy API replicas with the same migration level. The schema version is currently `1`; unknown state versions are rejected rather than interpreted unsafely.
4. Keep conversation access checks in front of state reads. The state table is keyed by conversation ID and cascades with its parent conversation.
5. The lease TTL is 15 minutes. A request that outlives the lease will fail closed when it attempts to persist; it must not claim the assistant turn was durably committed.

## Verification status

- Repository wiring and schema/migration references were inspected.
- A focused Vitest suite was added for Persian title-slot collection, original-request restoration, malformed/expired state rejection, TTL behavior, and explicit new-topic isolation.
- Full typecheck and Vitest execution were **not verified in this environment**: the supplied runtime is Node `v22.16.0` while the repository requires `>=22.22.2`, and dependencies are not installed. The global TypeScript invocation stops immediately because `@types/node` is unavailable. Do not treat the added tests as passed until run in the supported environment.
- No real-provider, PostgreSQL concurrency, multi-replica lease, or crash-recovery integration test is claimed by this report.

## Required verification commands

Run from `apps/api` after installing the locked dependencies under Node >=22.22.2 and configuring a disposable PostgreSQL test database:

```bash
npm ci
npm run db:generate
npm run typecheck
npx vitest run src/modules/ai/dialogue-state.test.ts
npm test
npm run build
npm run db:deploy
```

Before production rollout, add/execute PostgreSQL integration tests for concurrent lease acquisition, lease expiry/reclaim, atomic assistant-message/state commit, cascade deletion, and workspace isolation.
