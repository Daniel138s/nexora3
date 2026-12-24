# Assistant continuity browser E2E

Runs the real web app, the real API and an isolated PostgreSQL database through the
real Assistant UI. Only the external AI provider is substituted.

## Prerequisites

- Node 22+, npm 10+
- An isolated PostgreSQL database (never a real-user database)
- `npx playwright install --with-deps chromium` (downloads a browser; needs network
  access to the Playwright CDN)
- The API started with a non-live provider mode. Today the repository only exposes
  `AI_PROVIDER=mock`, which answers immediately. The continuity scenarios need a
  *slow, controllable* stream, which requires a test-only provider switch in
  `apps/api/src/modules/ai/providers/index.ts`. That switch is a product-code change
  and is therefore reported as a blocker rather than added silently.

## Run

```bash
# 1. isolated database
export TEST_DATABASE_URL="postgresql://postgres@127.0.0.1:5432/nexora_test?schema=public"

# 2. API (terminal 1)
cd apps/api
NODE_ENV=test AI_PROVIDER=mock DATABASE_URL="$TEST_DATABASE_URL" \
JWT_ACCESS_SECRET="e2e-secret-e2e-secret-e2e-secret" npm run dev

# 3. web (terminal 2)
cd apps/web
NEXT_PUBLIC_API_ORIGIN=http://127.0.0.1:4000 npm run dev

# 4. browser tests (terminal 3)
cd apps/web
E2E_BASE_URL=http://127.0.0.1:3000 E2E_API_ORIGIN=http://127.0.0.1:4000 \
npx playwright test e2e/assistant-continuity.spec.ts
```

`scripts/e2e-assistant.sh` performs steps 1-4 (it stops if a browser is missing).

## Status in this sandbox

BLOCKED: no browser binary is installed, `cdn.playwright.dev` and
`playwright.azureedge.net` are unreachable, and `@playwright/test` is not a
dependency of the workspace (installing it cannot download a browser here).
The specs are committed so an authorized CI job can execute them.
