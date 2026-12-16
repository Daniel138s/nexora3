# NEXORA v18.7 — Initial Backend Audit & Reliability Hardening

**Audit type:** source-code inspection and targeted hardening  
**Repository:** uploaded `NEXORA_v18_7_AI_Action_Orchestration(1).zip`  
**Application version confirmed in source:** `18.7` (`apps/api/src/config/version.ts`, `NEXORA_AI_VERSION.txt`)  
**Status:** initial code-level audit; not a production-readiness certification

## 1. Repository and architecture map

The repository is a two-app workspace:

- `apps/api`: Express 5, TypeScript, Prisma 7, PostgreSQL.
- `apps/web`: Next.js frontend.
- `apps/api/prisma/schema.prisma`: current data model.
- `apps/api/prisma/migrations`: 28 migration directories, from initial schema through the latest Agent Center status change.
- `apps/api/src/worker.ts`: durable Agent worker process.
- `apps/api/src/scheduler.ts`: scheduled maintenance, reminders, email outbox, calendar sync, recurrence and cleanup workers.
- `docker-compose.production.yml`: PostgreSQL, migration job, API, Agent worker, scheduler and web services.
- `.github/workflows/ci.yml`: PostgreSQL-backed CI workflow.

### Backend request and execution flow

```mermaid
flowchart TD
  Client[Next.js Client] --> API[Express API]
  API --> Auth[Authentication and Session Middleware]
  Auth --> Scope[Workspace Context and Authorization]
  Scope --> Routes[Domain Routes]
  Routes --> Services[Deterministic Domain Services]
  Services --> Prisma[Prisma 7 / PostgreSQL]
  Routes --> AI[AI Chat and Agent Services]
  AI --> Gateway[AI Gateway]
  Gateway --> Providers[Provider Adapters]
  AI --> Registry[AI Tool Registry]
  Registry --> Approval[Persisted Pending Actions]
  Approval --> Execution[Deterministic Tool Execution]
  Execution --> Services
  Worker[Agent Worker] --> AgentRuns[Persisted Agent Runs and Steps]
  AgentRuns --> Gateway
  Scheduler[Scheduler Process] --> Maintenance[Recovery, Expiry and Background Workers]
  Maintenance --> Prisma
```

### Backend domains found

`adaptive`, `admin`, `ai`, `analytics`, `assistant`, `auth`, `billing`, `calendar`, `dashboard`, `documents`, `focus`, `goals`, `my-work`, `notifications`, `projects`, `push`, `recurrence`, `reminders`, `routines`, `schedule`, `search`, `tasks`, `users`, `workflows`, and `workspaces`.

The API route index mounts the domain routers. Calendar OAuth callback is intentionally public but protected by one-use server-side OAuth state; the remaining calendar integration routes apply authentication and workspace context inside their router.

### Test inventory (static count only)

- 33 unit-test files.
- 21 integration-test files.
- Approximately 529 `it(...)` declarations found by a source scan.
- These counts do **not** mean the tests passed; the test runner could not be installed in this environment.

## 2. Confirmed findings and actions

| ID | Severity | Finding | Evidence / root cause | Status |
|---|---|---|---|---|
| REL-01 | High | Interrupted AI actions could remain `executing` indefinitely. | `recoverStaleExecutingActions()` existed and had an integration test, but `scheduler.ts` only called `expirePendingActions()`. | **Fixed in this patch:** scheduler now invokes stale-action recovery every minute and logs recovered counts. |
| REL-02 | High | Identical pending actions could be duplicated by concurrent API requests. | `queuePendingAction()` previously performed a read-then-create sequence without a transaction or database-level serialization. Two API replicas could both observe no duplicate and insert. | **Fixed in this patch:** lookup and insert now run in one transaction under the existing per-user mutation lock. Added a concurrent-request regression test. |
| REL-03 | High | Approval could execute stale arguments when a pending action was edited concurrently. | `approveAction()` previously read and validated `action.args`, then separately claimed the row. A concurrent follow-up could update the pending action between those operations. | **Fixed in this patch:** approval now locks and re-reads the action row in the same transaction that changes it to `executing`. Added a race regression test. |
| SEC-01 | Medium | API runtime container ran as root and the Node image tag was not pinned to the repository's declared runtime patch. | `Dockerfile` used `node:22-bookworm-slim` and did not set a runtime user; `.nvmrc` and CI specify Node `22.22.2`. | **Fixed in this patch:** Docker stages now use `node:22.22.2-bookworm-slim`; runtime uses the built-in unprivileged `node` user. |
| AI-01 | High | Direct OpenAI provider is not supported. | `AI_PROVIDER` and `AiProviderName` currently allow `anthropic`, `gemini`, `orcarouter`, `groq`, `gapgpt`, and test-only `mock`; no direct OpenAI adapter or `OPENAI_API_KEY` exists. | Open gap; provider adapter and configuration work required. |
| AI-02 | High | Usage accounting does not record every provider attempt. | `AiGateway.execute()` reserves once, iterates through fallback providers, and records only the final provider result (or one final failure). Intermediate failed provider attempts and their costs are not represented as individual ledger events. | Open gap; needs attempt-level ledger design and tests. |
| AI-03 | High | Production sample configuration leaves AI prices at zero. | `.env.production.example` sets `AI_INPUT_PRICE_PER_MILLION_USD=0` and `AI_OUTPUT_PRICE_PER_MILLION_USD=0`. The ledger uses two global prices rather than provider/model/version-specific price records. | Open gap; commercial cost reporting is unpriced until operators configure values, and pricing is not versioned by provider/model. |
| AI-04 | Medium | No circuit-breaker implementation was found. | The gateway supports configured fallback providers and bounded per-process concurrency, but no provider circuit-breaker state or health-based recovery window was found. | **Partially fixed in Phase 2A:** process-local closed/open/half-open breaker added with stale-lease protection. Distributed circuit state remains an open gap. |
| AI-05 | Medium | Dialogue state is not persisted as a dedicated structured state object. | Conversations persist messages and message metadata; semantic intent and pending action IDs are stored in message metadata, while action arguments are stored separately. There is no dedicated persisted dialogue-state record for pending intent, missing fields, entity references and resolution state. | Open gap; current conversation history provides partial continuity but does not meet the full structured-state requirement. |
| AI-06 | Medium | Action lifecycle is narrower than the target specification. | `ActionStatus` currently contains `pending`, `executing`, `executed`, `rejected`, and `failed`; expiry and uncertain interruption are represented as `failed`. There is no explicit action version or reconciliation-required state. | Open gap; requires a backward-compatible lifecycle migration and API/UI contract design. |
| AI-07 | Medium | AI calendar tools do not cover external calendar CRUD. | Google and Microsoft calendar API services expose create/update/delete and scheduled synchronization, but the AI Tool Registry contains internal NEXORA calendar-block tools rather than external-connection event tools. | Open gap; external actions need explicit consent, provider confirmation and reconciliation. |
| AI-08 | Medium | External calendar synchronization is polling-based; webhook processing was not found. | `calendar.worker.ts` calls `syncDueCalendarConnections()` on a timer. No Google/Microsoft webhook receiver or subscription-renewal flow was found. | Open gap. |
| BILL-01 | High | Commercial payment processing is not implemented in the inspected billing domain. | Plan catalog, subscription/payment ledger models, user cancel/reactivate and admin grant flows exist. No payment-provider checkout, signed billing webhook endpoint, refund workflow or invoice-generation service was found. `BillingWebhookEvent` exists as a model but is not wired to a webhook route. | Open gap; billing cannot be considered production-complete. |
| SCALE-01 | Medium | AI concurrency protection is process-local. | `AiConcurrencyGate` explicitly documents that it protects one process only. No distributed AI semaphore or shared provider concurrency coordinator was found. | Open gap; measure actual concurrency before choosing Redis or another shared primitive. |
| SRE-01 | High | Production observability and operational validation are incomplete. | Pino structured logging and request IDs exist, but no OpenTelemetry tracing, metrics exporter, alert configuration, load-test harness, backup/restore test or disaster-recovery runbook was found. | Open gap. |
| CI-01 | Medium | CI does not include dedicated lint/security/migration-drift/load-test stages. | Current workflow runs Prisma generation, typecheck, API tests, web smoke tests and builds; no dedicated lint, dependency/security audit, schema drift validation or load test stage was found. | Open gap. |
| VOICE-01 | Low for current scope | No provider-independent audio interface was found. | No Speech-to-Text/Text-to-Speech/audio provider abstraction was found. | Deferred by product scope; keep voice on the same AI execution core when implemented. |

## 3. Changes in this patch

### `apps/api/src/scheduler.ts`

- Added `recoverStaleExecutingActions()` to the recurring AI artifact cleanup job.
- Recovery and pending-action/proposal expiry run together.
- Structured log reports recovered interrupted actions separately from expired pending actions.

### `apps/api/src/modules/ai/chat.service.ts`

- Made pending-action deduplication atomic across API replicas by taking the existing per-user mutation lock around the duplicate lookup and insert.
- Changed approval to lock the `AiPendingAction` row, re-read its latest arguments, validate those arguments, and claim the action in the same database transaction.
- Actual tool execution remains outside the transaction; deterministic tool services continue to enforce ownership and workspace permissions.

### `apps/api/tests/integration/ai.test.ts`

Added regression coverage for:

- Two concurrent chat requests proposing the same pending action.
- Approval racing with an update to pending action arguments; approval must execute the latest committed arguments.

### `apps/api/Dockerfile`

- Pinned build/runtime images to Node `22.22.2` to match `.nvmrc`, package engines and CI.
- Runtime container now runs as the unprivileged `node` user.

## 4. Verification status

| Check | Result | Notes |
|---|---|---|
| Repository extraction and source inventory | Passed | Uploaded ZIP extracted and inspected. |
| TypeScript syntax transpilation of changed files | Passed | Global TypeScript transpilation reported no syntax diagnostics for `scheduler.ts`, `chat.service.ts`, and `ai.test.ts`. This is not a full typecheck. |
| `npm ci` | Blocked | Registry requests failed with `EAI_AGAIN`; installation timed out. |
| Node engine | Environment mismatch | Audit container has Node `22.16.0`; repository requires `>=22.22.2` and `.nvmrc` specifies `22.22.2`. |
| API typecheck | Not run | `prisma` binary unavailable because dependencies could not be installed (`prisma: not found`). |
| API tests | Not run | `prisma` binary unavailable; Vitest dependencies are also not installed. |
| API build | Not run | `prisma` binary unavailable. |
| Prisma migration validation | Not run | Prisma CLI and a PostgreSQL test service are unavailable. |
| Docker build/runtime verification | Not run | Docker/Podman CLI is unavailable in this environment. |
| Load testing | Not run | No load-test harness or runtime environment was present. |

**No test suite, typecheck, build, migration deployment, or load test is claimed as passing.**

## 5. Next implementation order

1. Run the new regression tests, full API typecheck, API tests and build under Node `22.22.2` with PostgreSQL 16.
2. Add attempt-level AI usage accounting and provider/model/versioned pricing without changing user quota semantics accidentally.
3. Complete the Action Lifecycle with explicit versioning, cancellation, expiry and reconciliation semantics; add stale-version rejection to the approval API and frontend.
4. Add direct OpenAI support and provider capability declarations; add provider health metrics and decide whether a shared circuit store is justified by multi-replica measurements.
5. Add a dedicated persisted dialogue-state model with expiry and workspace/user isolation.
6. Add external calendar AI tools with explicit approval, webhook/polling reconciliation and provider-confirmed result verification.
7. Complete payment-provider integration and signed webhook processing before enabling paid self-service checkout.
8. Add OpenTelemetry/metrics/alerts, worker/scheduler health signals, security checks, load tests, and tested backup/restore procedures.

## 6. Production-readiness statement

NEXORA has substantial working backend foundations: persistent conversations, an AI gateway with provider adapters and fallback, a registered tool system, approval-gated writes, durable Agent runs, task/calendar services, workspace authorization, OAuth calendar connections, billing data models, rate limiting, structured logs and CI.

However, based on the source inspected and the verification blocked in this environment, **NEXORA is not yet demonstrated production-ready for commercial operation or a 10,000-user target**. The highest-risk remaining areas are provider-attempt cost accounting, structured dialogue state, complete action-version/reconciliation semantics, payment webhooks, distributed concurrency, operational observability and measured load/restore testing.

## 7. Phase 2A — provider resilience update

The follow-up implementation adds `apps/api/src/modules/ai/provider-resilience.ts` and integrates it into `AiGateway`:

- Provider health is keyed by provider and model, so one model's failures do not disable another model on the same vendor.
- The breaker uses closed, open and half-open states, a configurable failure threshold and a cooldown.
- Only one half-open probe is admitted at a time.
- Generation-based leases prevent a late success from an older in-flight request from closing a circuit opened by newer failures.
- Cancellation, oversized context, malformed output and missing required-tool responses do not count as provider availability failures. Malformed output and missing required-tool responses may still fail over to another provider.
- If every configured provider is open, the gateway returns `AI_PROVIDER_CIRCUIT_OPEN` without reserving a model-request quota unit.
- Circuit settings are configurable through `AI_PROVIDER_CIRCUIT_BREAKER_ENABLED`, `AI_PROVIDER_CIRCUIT_BREAKER_FAILURE_THRESHOLD` and `AI_PROVIDER_CIRCUIT_BREAKER_OPEN_MS`.

**Scope limitation:** this is process-local protection, not a distributed circuit registry. Each API/worker process maintains its own health state. A shared store should only be introduced after load and multi-replica measurements establish the need.

**Verification limitation:** new unit and gateway regression tests were authored. TypeScript syntax transpilation passed for all changed TypeScript files. The full TypeScript typecheck and Vitest suite were not run because this environment has Node `22.16.0` (the repository requires `>=22.22.2`) and the dependency tree is not installed; npm registry access was unavailable during the prior audit.
