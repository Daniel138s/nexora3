# Backend Rebuild Verification Report

**Date:** 2026-12-02

## Static checks completed in the build environment

- 207 TypeScript source and test files parsed through the TypeScript transpiler with zero syntax diagnostics.
- Prisma schema scan: 43 models, no duplicate fields, no unknown field types.
- Relative import scan: no missing project-relative imports (the generated Prisma client is intentionally produced by `prisma generate`).
- Named Prisma relation scan: all explicitly named relations have matching inverse declarations.
- Migration inspection: custom PostgreSQL trigger function delimiters are balanced; expected new table and trigger definitions are present.
- Archive inspection: no `.env`, private key or `node_modules` directory is included.

## Checks not completed

- Full `tsc --noEmit` type-check.
- `prisma validate` and `prisma generate`.
- Applying the migration to PostgreSQL.
- Vitest integration/unit test execution.
- Browser/API smoke test.
- Load test and concurrency test.

The build container has Node `22.16.0`, while the API package requires Node `>=22.22.2`. Dependency installation was attempted but timed out; Docker/PostgreSQL are not available in this environment. Therefore the source is syntax-checked but not runtime-verified. Do not treat this report as a passing production test suite.

## Required verification before production

1. Use Node `>=22.22.2`.
2. Install locked dependencies with `npm ci` in `apps/api`.
3. Run `npx prisma validate` and `npx prisma generate`.
4. Restore a production database backup into staging and run `npx prisma migrate deploy`.
5. Run `npm run typecheck` and `npm test`.
6. Run the new workspace integration tests against PostgreSQL.
7. Verify account deletion, ownership transfer, invite acceptance, guest read-only permissions, tenant isolation and task assignment constraints.
8. Run API and concurrency/load tests before public release.
