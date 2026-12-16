# NEXORA API

Express 5 + TypeScript + Prisma 7 + PostgreSQL.

## First-time setup (PowerShell, from the repository root)

Start PostgreSQL and prepare the API environment from the repository root:

```powershell
docker compose up -d
Copy-Item apps/api/.env.example apps/api/.env
notepad apps/api/.env                # verify PostgreSQL credentials; set JWT_ACCESS_SECRET and GAPGPT_API_KEY
npm --prefix apps/api ci
npm --prefix apps/api run db:generate
npm --prefix apps/api run db:deploy
```

Run each process in its own terminal. From the repository root, use:

```powershell
npm run dev:api
npm run dev:worker
npm run dev:scheduler
npm run dev:web
```

The Web app needs no `.env.local` for local development; `API_ORIGIN` defaults to `http://localhost:4000`. If you override it, set only `API_ORIGIN` in `apps/web/.env.local`. Never copy backend provider keys into the Web environment.

## Scripts

| Script | Purpose |
|---|---|
| `npm run dev` | HTTP API with reload and `.env` loading |
| `npm run dev:worker` | Separate durable Agent Worker process |
| `npm run dev:scheduler` | Separate time-based Scheduler process |
| `npm test` | Generates the Prisma client, applies migrations to the **test** DB, runs all tests |
| `npm run typecheck` | Type-checks source and tests |
| `npm run build` / `npm start` | Compile to `dist/` and run it |
| `npm run db:migrate` | Create/apply a migration in development |
| `npm run db:studio` | Browse the database |
| `npm run ai:pricing:check` | Offline report of model/profile pricing; no provider call or database write |

Tests use `TEST_DATABASE_URL` (default `nexora_test`) rather than the development database. The Vitest config forcibly maps `DATABASE_URL` to this test URL in both the parent process and each worker, even if `.env` contains the development URL. Tests refuse to run unless the database name contains `test`, because they empty every table. Keep `TEST_DATABASE_URL` in `apps/api/.env` and never point it at a real environment.

From the repository root, run the focused NLU checks with:

```powershell
npm --prefix apps/api test -- --no-file-parallelism tests/unit/conversation-understanding.test.ts
npm --prefix apps/api test -- --no-file-parallelism tests/integration/ai.test.ts -t "obvious Persian title typo"
npm --prefix apps/api run typecheck
```

## Layout

```text
src/
  config/          environment validation (fails fast on bad config)
  infrastructure/  Prisma client, logger
  common/          errors, middleware, validation helpers, time utilities
  modules/
    auth/ users/ projects/ tasks/ goals/ schedule/ adaptive/ routines/
    focus/ reminders/ push/ assistant/ dashboard/ ai/
  routes/          mounts every module under /api/v1
  app.ts           builds the Express app (no port)
  server.ts        HTTP API entry point
  worker.ts        Agent Worker entry point
  scheduler.ts     time-based Scheduler entry point
prisma/            schema.prisma + migrations
tests/             unit/ (pure logic)  integration/ (HTTP + real database)
```

Each module follows `routes -> controller -> service -> Prisma`.
Controllers parse input and shape responses; services hold business rules and
always filter by the authenticated user's id.

## AI providers

The API supports multiple providers behind one shared contract. Claude requests use the current Anthropic API version (`2026-10-21`):

- **Gemini:** set `AI_PROVIDER=gemini`, `GEMINI_API_KEY`, and `GEMINI_MODEL`. Optionally set `GEMINI_PROXY_URL=socks5://127.0.0.1:10808` (or `http://127.0.0.1:10808` for an HTTP CONNECT proxy); this proxy is isolated to Gemini requests. Run `npm run ai:diagnose` to test text generation and function calling. The diagnostic can run even when Gemini is configured as a fallback provider.
- **Anthropic Claude:** set `AI_PROVIDER=anthropic`, `ANTHROPIC_API_KEY`, and an active Claude model ID returned by `GET https://api.anthropic.com/v1/models` (for example, `claude-sonnet-5-5` if it is active for your account).
- **Groq:** set `AI_PROVIDER=groq`, `GROQ_API_KEY`, and a Groq model ID such as `openai/gpt-oss-120b`. The provider uses Groq’s OpenAI-compatible Chat Completions endpoint and disables parallel tool calls for GPT-OSS compatibility. Run `npm run ai:diagnose:groq` to test text, function calling, and structured output.
- **GapGPT:** set `AI_PROVIDER=gapgpt`, `GAPGPT_API_KEY`, and optionally `GAPGPT_MODEL` (defaults to `gpt-5.6-terra`). The adapter uses `https://api.gapgpt.app/v1/chat/completions`, supports the Chat Completions tool-call flow used by NEXORA Agent Center, and runs one tool call per round. Run `npm run ai:diagnose:gapgpt` to test forced structured function calling and Agent tool calling.
- **OrcaRouter:** set `AI_PROVIDER=orcarouter`, `ORCAROUTER_API_KEY`, and `AI_MODEL`; run `npm run ai:diagnose:orcarouter`.
- **Mock:** available only with `NODE_ENV=test`; it is deterministic test data, not a development or production AI provider. Use a real provider for development.

Only the selected provider's key is required. Keys belong only in `apps/api/.env`; never put them in frontend variables or commit them. For local development, `apps/api/.env.example` is the canonical GapGPT-only template (copy it to `apps/api/.env`). The repository-root `.env.example` is the broader Docker Compose / production reference. Prisma and Vitest load `apps/api/.env` relative to their own config files, so commands work when launched from the repository root.

For Claude, after configuring `.env`, run `npm run ai:diagnose:anthropic`. It checks text generation, forced tool calling and structured output, covering the AI Planner and Agent Center request paths. This diagnostic sends three small billable requests. For Gemini, run `npm run ai:diagnose`.

Keep every provider key only in `apps/api/.env`. For GapGPT, the user-facing app surfaces the required provider disclosure and links to GapGPT terms. The GapGPT API supplies the model; it does not replace the NEXORA Agent Worker, allowlisted tools, memory, or approval flow. See `NEXORA-PHASE31-GAPGPT-INTEGRATION-FA.md` for setup steps.

## Production process model

Run the HTTP API, Agent Worker and Scheduler as separate processes/containers. The Agent Worker uses the PostgreSQL-backed `AgentRun` queue and an atomic status claim; multiple Agent Worker replicas can compete safely for queued runs. Keep the Scheduler at one replica unless a distributed leader lock is introduced. The HTTP API currently uses the default in-memory Express rate-limit store, so keep it at one replica until a shared store is configured. See `docs/SCALING_ARCHITECTURE_FA.md`.


## Central AI Gateway

All product AI calls must go through `apps/api/src/modules/ai/gateway.ts`. The gateway applies per-process concurrency control, feature-specific output-token budgets, and privacy-safe latency/usage logs. See `docs/AI_ARCHITECTURE_FA.md`.

## Account security (phase 3)

See `../../docs/ACCOUNT_SECURITY_PHASE3_FA.md` for email verification, password recovery, device sessions, shared PostgreSQL rate limiting, migration, and production email configuration.


## Central AI Hub

See [`../docs/NEXORA-CENTRAL-AI-HUB-FA.md`](../docs/NEXORA-CENTRAL-AI-HUB-FA.md) for the provider-independent gateway, ordered failover configuration, and runtime diagnostics.
## AI usage accounting (v18.29)

`AiUsageEvent` records one real provider attempt. Attempts are grouped by `gatewayRequestId`; chat model calls caused by the same user message share `conversationTurnId`. Configure exact model rates with `AI_MODEL_PRICING_JSON` using `provider:model` keys or `provider:*` defaults. Legacy `AI_INPUT_PRICE_PER_MILLION_USD` / `AI_OUTPUT_PRICE_PER_MILLION_USD` rates apply only to the primary provider. See `../../docs/AI_USAGE_METERING_FA.md`.


## Adaptive AI model routing (v18.32)

Chat requests are assigned a deterministic `fast`, `balanced`, or `reasoning` profile. By default all profiles continue to use the configured primary model. Optional `AI_CHAT_FAST_MODEL`, `AI_CHAT_BALANCED_MODEL`, and `AI_CHAT_REASONING_MODEL` values override only the primary provider model for that profile. Configure them only with verified model IDs and add exact `provider:model` rates to `AI_MODEL_PRICING_JSON`; unpriced overrides intentionally report `costUsd: null`. Fallback providers retain their existing model configuration. See `../../docs/PHASE54_ADAPTIVE_MODEL_ROUTING_FA.md`.
