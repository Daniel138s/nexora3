# NEXORA — Phase 2A: AI Provider Resilience

**Scope:** provider failover reliability and process-local circuit breaking  
**Repository:** NEXORA v18.8 hardening branch  
**Database migration:** none required  
**API contract change:** none

## Why this phase was needed

The previous gateway attempted every configured provider in sequence for each request. It had no provider health memory, so a failing primary provider could be called repeatedly even after consecutive timeouts or availability failures.

The previous failover decision also depended only on `AppError` HTTP status (`429` or `5xx`). This did not distinguish provider availability failures from user cancellation, context-size errors, or semantic model-output failures.

## Implementation

### Circuit breaker

Added `src/modules/ai/provider-resilience.ts` with:

- `closed`, `open` and `half_open` states.
- Configurable consecutive-failure threshold and open duration.
- One admitted half-open probe at a time.
- Provider+model isolation.
- Generation-based leases so a late response from an older request cannot close a circuit opened by newer failures.
- Safe release of half-open probes when an outcome does not indicate provider availability.

### Gateway integration

`AiGateway` now:

1. Resolves the configured primary and fallback chain.
2. Skips providers whose circuits are open.
3. Reserves quota only when at least one provider is eligible for an actual attempt.
4. Uses a configured fallback for retryable provider failures and selected model protocol failures.
5. Records provider success/failure in the circuit breaker.
6. Returns `AI_PROVIDER_CIRCUIT_OPEN` without charging a model request when every configured provider is open.

### Failure classification

- Cancellation (`AI_CANCELLED`) and oversized context (`AI_CONTEXT_TOO_LARGE`) do not trigger failover.
- Availability errors (`429` and `5xx`) may trigger failover and count toward circuit health.
- Malformed output (`AI_BAD_RESPONSE`), missing required tools (`AI_REQUIRED_TOOL_NOT_CALLED`) and local token-budget overflow (`AI_TPM_REQUEST_TOO_LARGE`) may trigger failover but do not count as provider availability failures.
- Unexpected non-`AppError` exceptions do not fan out to another provider; they are treated as internal/unclassified failures.

### Configuration

| Variable | Default | Meaning |
|---|---:|---|
| `AI_PROVIDER_CIRCUIT_BREAKER_ENABLED` | `true` | Enable the process-local breaker |
| `AI_PROVIDER_CIRCUIT_BREAKER_FAILURE_THRESHOLD` | `3` | Consecutive availability failures before opening |
| `AI_PROVIDER_CIRCUIT_BREAKER_OPEN_MS` | `30000` | Cooldown before a half-open probe |

## Tests added

- Opens after the configured failure threshold.
- Allows only one half-open probe after cooldown.
- Reopens on a failed half-open probe.
- Closes on a successful half-open probe.
- Ignores stale in-flight success after a newer open transition.
- Keeps different models on the same provider isolated.
- Classifies cancellation, context-size, malformed-output and provider-availability errors.
- Gateway skips an open primary and uses the configured fallback.
- Gateway does not reserve a quota unit when all configured circuits are open.
- Malformed model output can fail over without poisoning provider availability health.

## Files changed in Phase 2A

- `apps/api/src/config/env.ts`
- `apps/api/src/config/version.ts`
- `apps/api/src/modules/ai/gateway.ts`
- `apps/api/src/modules/ai/provider-resilience.ts` (new)
- `apps/api/src/modules/ai/provider-resilience.test.ts` (new)
- `apps/api/src/modules/ai/gateway.test.ts` (new)
- `apps/api/tests/unit/ai-gateway.test.ts`
- `apps/api/.env.example`
- `apps/api/.env.production.example`
- `NEXORA_AI_VERSION.txt`
- `README.md`
- `START-HERE-FA.md`
- `docs/NEXORA_V18_7_BACKEND_AUDIT_AND_HARDENING.md`

## Verification

- TypeScript syntax transpilation: **passed** for all five changed TypeScript files.
- Full TypeScript typecheck: **not run**; installed Node is `22.16.0`, below the repository's declared minimum `22.22.2`, and npm dependencies are absent.
- Vitest: **not run**; Vitest and Prisma are not installed in the execution environment.
- PostgreSQL integration tests: **not run**.
- Production multi-replica behavior: **not verified**.

## Known limitations and next work

- Circuit state is per process. API replicas and Agent workers do not share health state.
- There is no provider-attempt-level cost ledger yet. The existing usage ledger still records the final logical gateway result, not a separate cost event for each provider attempt.
- Provider capability discovery and direct OpenAI support remain outstanding.
- Next high-priority phase: persisted structured dialogue state and versioned action lifecycle/reconciliation.

This phase improves provider resilience but does not make NEXORA production-ready.
