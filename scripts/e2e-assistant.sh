#!/usr/bin/env bash
# Boots an isolated stack and runs the assistant continuity browser E2E.
set -euo pipefail
cd "$(dirname "$0")/.."

: "${E2E_BASE_URL:=http://127.0.0.1:3000}"
: "${E2E_API_ORIGIN:=http://127.0.0.1:4000}"
: "${TEST_DATABASE_URL:=postgresql://postgres@127.0.0.1:5432/nexora_test?schema=public}"

if ! npx --yes playwright --version >/dev/null 2>&1; then
  echo "playwright is not available; run: npx playwright install --with-deps chromium" >&2
  exit 2
fi
if ! npx --yes playwright install --dry-run chromium >/dev/null 2>&1; then
  echo "no chromium binary; run: npx playwright install --with-deps chromium" >&2
  exit 2
fi

export TEST_DATABASE_DISPOSABLE=1 SKIP_DB_MIGRATE=1 TEST_DATABASE_URL
( cd apps/api && NODE_ENV=test AI_PROVIDER=mock DATABASE_URL="$TEST_DATABASE_URL" \
    JWT_ACCESS_SECRET="e2e-secret-e2e-secret-e2e-secret" npm run dev ) &
API_PID=$!
trap 'kill $API_PID 2>/dev/null || true' EXIT
( cd apps/web && NEXT_PUBLIC_API_ORIGIN="$E2E_API_ORIGIN" npm run dev ) &
WEB_PID=$!
trap 'kill $API_PID $WEB_PID 2>/dev/null || true' EXIT

for _ in $(seq 1 60); do
  curl -sf "$E2E_API_ORIGIN/api/v1/health" >/dev/null 2>&1 && break
  sleep 1
done
for _ in $(seq 1 60); do
  curl -sf "$E2E_BASE_URL" >/dev/null 2>&1 && break
  sleep 1
done

cd apps/web
E2E_BASE_URL="$E2E_BASE_URL" E2E_API_ORIGIN="$E2E_API_ORIGIN" npx playwright test e2e/assistant-continuity.spec.ts
