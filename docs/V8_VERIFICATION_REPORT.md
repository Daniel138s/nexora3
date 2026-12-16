# Backend v8 verification report

Date: 2026-12-02

## Static checks completed in the build workspace

- TypeScript source and test files parsed: 239.
- TypeScript parser syntax diagnostics: 0.
- Relative source import paths: all resolve except the four expected generated Prisma Client imports (`src/generated/prisma/client.js`), which are produced by `prisma generate`.
- Unused local/parameter diagnostics from the available TypeScript compiler pass: 0.
- No dependency package or runtime test was claimed as successful.

## Checks not executed

The build workspace did not have the repository's full npm dependency tree or generated Prisma Client. An offline `npm ci` could not complete because the required package tarballs were not available in the local npm cache. There was no PostgreSQL server or Docker runtime available in this workspace.

Therefore the following remain unverified here:

- `prisma validate` and `prisma generate` against Prisma 7.10.1.
- Migration application and rollback rehearsal against PostgreSQL.
- Full TypeScript semantic typecheck and production build.
- Vitest unit/integration suite.
- Live Google Calendar and Microsoft Graph OAuth/sync.
- Workflow and recurrence worker runtime behavior.
- Load, penetration, and recovery tests.

## Required verification on a development machine

Use Node.js `>=22.22.2`, PostgreSQL, and the isolated `nexora_test` database. Back up the development database before applying migrations.

```bash
cd apps/api
npm ci
npx prisma validate
npx prisma migrate deploy
npx prisma generate
npm run typecheck
npm test
npm run build
```

Run the API, Agent Worker, and Scheduler as separate processes. Configure provider credentials and a generated `INTEGRATION_TOKEN_ENCRYPTION_KEY` before testing Google/Microsoft calendar OAuth.

Do not promote this release to production until all checks above pass on a restored database copy and the provider integration tests are completed.
