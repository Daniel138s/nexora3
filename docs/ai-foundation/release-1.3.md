# NEXORA AI Foundation — Release 1.3

## Status

**Implementation: substantially integrated; full release verification is blocked.** Registered-tool handler calls in Chat, Agent, Prefetch, deterministic Chat reads, and approved-action execution now cross the shared server-side executor. Approval creation remains in existing Chat/Agent orchestration; no approval-write handler is run by the ordinary executor. The full API typecheck and DB-backed integration checks are not verified because the generated Prisma client is missing and no isolated test database is configured. Do not treat this status as release acceptance.

## Previous-release verification

- **Release 1.1:** Current code contains the deterministic semantic-intent, date/time and timezone, planner, and scheduling regression work; relevant focused suites and planner/time checks have passed in prior evidence. No independent Release 1.1 acceptance report or reproducible full baseline verification was found. Compatibility is not recertified here.
- **Release 1.2:** The tool registry has server-owned closed-world policy metadata and effect classification; Prefetch is query-only; proposal/draft and approval-write paths are distinct. `docs/ai-foundation/release-1.2.md` explicitly records incomplete registry/integration, full typecheck, and isolated-DB gates. Current unit evidence is partial, not a complete Release 1.2 pass. Existing policy and authorization modules were reused, and their `NOT VERIFIED` status was not weakened.

Execution-path inventory was recorded before migration in [`release-1.3-execution-inventory.md`](./release-1.3-execution-inventory.md).

## Implementation

### Shared executor

`apps/api/src/modules/ai/tool-executor.ts` provides:

- Typed trusted context with source, authenticated actor, nullable workspace, conversation/Agent correlation, request metadata, AbortSignal, tool allowlist, and server-derived request restrictions/intent.
- One shared `isToolPolicyValid` invariant from `ai-tool-policy.ts`; registry initialization and dispatch both fail closed on absent or inconsistent metadata.
- Closed-world registry resolution, context and cancellation checks, source/allowlist restrictions, and Prefetch query-only enforcement.
- Canonical Zod validation before any handler invocation; safe issue projection does not include submitted values.
- Shared draft and approval-write eligibility via the existing Release 1.2 user-intent authorization policy. `approval_write` returns `approval_required` with validated internal arguments and never invokes its business handler.
- Query/draft handler invocation once per dispatch with server-derived user/workspace values and AbortSignal.
- An approval-only execution path that reloads a persisted `AiPendingAction` by action id, authenticated user, exact workspace, and `executing` state; derives tool and arguments from that row; retains `ai-action:<id>` idempotency and expected task version; and fails closed on stale/missing/unclassified actions. No caller-supplied `approved`, replacement arguments, or bypass boolean is accepted.
- Discriminated internal outcomes (`success`, `approval_required`, `denied`, `invalid_input`, `failed`, `cancelled`) and safe error normalization. Unexpected approved-handler errors are marked `indeterminate` / `EXECUTION_STATE_UNKNOWN`, not described as confirmed rollback.
- Safe structured telemetry includes tool/source/effect/outcome/duration and bounded correlation IDs; it excludes raw inputs and results. Logging errors are swallowed and cannot cause replay.

### Caller migration

- Chat model-selected query and draft calls plus deterministic calendar reads use `executeAiTool`. Existing intent normalization, tool allowlists, response ordering, result character budgets, and per-turn approval orchestration remain in Chat.
- Deterministic Chat pending-action preparation routes through the executor for shared authorization and schema validation before the existing deduplicated/transactional pending-action queue.
- Agent model-selected query/draft/write preparation and deterministic routine preparation use the executor. Existing run lifecycle, one-write-per-approval-cycle behavior, read deferral after a pending write, step history, and approval transitions remain in Agent orchestration.
- Prefetch invokes the executor with `source: "prefetch"`; the executor independently rejects any manually inserted draft, write, unknown, or non-prefetchable tool. Existing compaction, truncation, bounded parallel mapping, and fallback result shape remain.
- Approval execution uses the approval-only executor and still calls `verifyInternalActionResult`; the existing SQL row lock, expiry/state claim, stale task-version handling, action status transitions, audits, task receipts, and Agent resume remain in the approval boundary.
- A static unit regression test prevents `.execute(...)` handler calls from returning to Chat, Agent, or Prefetch; the executor is asserted to own the only two registered-handler dispatch expressions.

The model gateway's unrelated execution methods and non-execution `safeParse` uses for previews/DTOs/control payloads are not migrated.

## Verification evidence

| Gate | Result | Evidence / limitation |
|---|---|---|
| Executor focused regression | PASS | 11 tests cover unknown/malformed tools, validation-before-call, Prefetch denial, approval-required no-handler behavior, intent/restriction denial, read-only draft denial, external-effect restrictions, cancellation, error redaction, persisted approval scope, idempotency/version options, and indeterminate results. |
| Shared policy and authorization regression | PASS | Focused combined run passed **137 tests across 9 files** (executor, architecture guard, authorization, policy, Prefetch policy, chat router, semantic intent, action guards, ENV). |
| Registry metadata consistency | PASS (static construction check) | Parsed every `defineTool` registry entry and evaluated it through shared policy construction/validation; all entries passed. Runtime registry integration remains blocked by Prisma import. |
| Handler-call boundary search | PASS | `rg` shows only the two calls inside `tool-executor.ts` for registered AI handlers; gateway `.execute` was excluded as unrelated. Static test guards the caller files. |
| Syntax and whitespace | PASS | TypeScript `transpileModule` syntax check passed for all changed API TypeScript files; `git diff --check` passed. |
| Full Vitest sweep | PARTIAL / BLOCKED | **65 suites passed, 1,239 tests passed; 9 suites could not import** `src/generated/prisma/client.js`. No test assertion failures were reported among the executed suites. |
| Full API typecheck | BLOCKED | `tsc --noEmit` fails because `src/generated/prisma/client.js` is missing. The absent generated types cause downstream implicit-`any` errors. No executor-local type errors appeared in the filtered output; full type safety is not certified. |
| Chat/Agent/Prefetch integration | NOT VERIFIED | Import-blocked registry tests and no isolated DB prevented end-to-end verification. |
| Approval DB lifecycle / stale version / idempotency integration | NOT VERIFIED | No DB integration suite was run. Existing transactional claim and result verification code was retained; unit tests only cover executor-side canonical action resolution and handler options. |
| Production data safety | PASS (no DB writes attempted) | No production database was accessed. Integration execution was not attempted without a verified isolated test DB. |

## Remaining release gates

1. Generate Prisma client using an available schema-engine path, then run full API typecheck and the blocked registry/Prefetch tests.
2. Configure a verified isolated test database and run Chat/Agent dispatch plus approval/concurrency/idempotency and scheduling integration suites. Never substitute production data.
3. Review the full final diff against the preserved Release 1.2 baseline and rerun the complete suite after the environment blockers are resolved.
4. Do not claim Release 1.3, Release 1.2, or Release 1.1 acceptance until the relevant blocked gates have evidence.
