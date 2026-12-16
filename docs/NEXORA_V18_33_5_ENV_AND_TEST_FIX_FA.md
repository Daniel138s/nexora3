# NEXORA v18.33.5 — Environment and Test Runner Reliability Repair

## What was repaired

This repair does not change the Prisma schema, migrations, production AI routing, frontend, or the Phase 55 NLU safety rules.

1. **Prisma environment loading**
   - `prisma.config.ts` now loads `apps/api/.env` using a path anchored to the config file, not the shell's current directory.
   - A missing `DATABASE_URL` now produces an actionable setup error instead of passing an empty string to Prisma 7.
   - Prisma schema and migration paths are resolved relative to `prisma.config.ts`.

2. **Vitest test environment isolation**
   - `vitest.config.ts` explicitly sets the API root and test-file include patterns.
   - It loads the optional API `.env` file by absolute path.
   - It forces `DATABASE_URL` to the dedicated `TEST_DATABASE_URL` before test workers import application modules. A development `DATABASE_URL` can no longer leak into tests.
   - It validates that the test database name contains `test`.
   - A worker setup file repeats the guard before application modules are imported.
   - Global setup runs Prisma migrations with the API directory as its working directory and the test database URL explicitly supplied.

3. **TypeScript and test scripts**
   - Typecheck and build now pass explicit `tsconfig` paths.
   - Vitest uses an explicit config path.
   - Added `test:unit` and `test:integration` convenience scripts.

4. **Setup documentation**
   - The API README now distinguishes the local API `.env.example` from the root Docker/production `.env.example`.
   - It documents the focused Persian NLU regression commands.

## Required local setup (Windows PowerShell)

Run from the repository root:

```powershell
Copy-Item apps/api/.env.example apps/api/.env
notepad apps/api/.env
```

In `apps/api/.env`, verify that `DATABASE_URL` and `TEST_DATABASE_URL` match your local PostgreSQL username/password. The local template currently uses the PostgreSQL password `dan` from the supplied development setup. If your local PostgreSQL uses another password, update both URLs.

Generate a dedicated JWT secret:

```powershell
node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
```

Paste it into `JWT_ACCESS_SECRET`. Add your real GapGPT key to `GAPGPT_API_KEY`. Never commit `apps/api/.env`.

Then run:

```powershell
npm --prefix apps/api ci
npm --prefix apps/api run db:generate
npm --prefix apps/api run db:deploy
npm --prefix apps/api test -- --no-file-parallelism tests/unit/conversation-understanding.test.ts
npm --prefix apps/api test -- --no-file-parallelism tests/integration/ai.test.ts -t "obvious Persian title typo"
npm --prefix apps/api run typecheck
```

The integration tests truncate the dedicated `nexora_test` database. Never set `TEST_DATABASE_URL` to `nexora_dev` or any production database.

If npm 11 reports that dependency install scripts were blocked, inspect the list with `npm install-scripts ls`. This is an npm install-script policy notice, separate from the NEXORA test failures. Only approve scripts for trusted packages in this project's lockfile when needed (for example Prisma engines or esbuild), using `npm install-scripts approve <package>`, then rerun `npm ci`. Do not approve unknown packages blindly.

The Web install also reported one moderate audit finding. It was not auto-fixed because an automatic dependency upgrade could introduce an unrelated breaking change; inspect it with `npm --prefix apps/web audit` before choosing a targeted update.

## Verification status

The source archive was inspected and the configuration changes were applied. This execution environment does not contain the project's installed `node_modules` and runs Node 22.16.0, below the repository's declared minimum Node 22.22.2. Therefore a full Prisma/Vitest/TypeScript run could not be truthfully reported here. Run the commands above on the Windows development machine using the project's supported Node version. A successful `db:generate` alone does not prove that migrations, integration tests, typecheck, or build passed.

## Phase 55 NLU status

The Phase 55 files and regression tests are present in this archive:
- `src/modules/ai/intent-typo-detection.ts`
- `src/modules/ai/conversation-understanding.ts`
- `tests/unit/conversation-understanding.test.ts`
- the integration regression in `tests/integration/ai.test.ts`

The implementation keeps typo detection as a signal to invoke model-assisted understanding. It does not grant write permission. Extracted values must retain evidence from a user message, and writes remain subject to the existing pending-action approval lifecycle.
