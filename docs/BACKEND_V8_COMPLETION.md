# NEXORA Backend v8 — Motion-Oriented Completion

This release extends the existing v7 codebase. It does not replace the Express/TypeScript architecture or discard the existing AI gateway and adaptive scheduler.

## Included in this release

### Calendar integration
- Google Calendar and Microsoft Graph OAuth authorization-code flow.
- PKCE S256, one-use hashed state, 10-minute state expiry, and callback binding to the initiating user/workspace.
- AES-256-GCM encryption for access tokens, refresh tokens, and PKCE verifiers. A dedicated 32-byte base64url key is required when a provider is configured.
- Refresh-token rotation support and `reauth_required` state when a provider rejects the refresh token.
- Calendar event sync, event listing, create/update/delete operations.
- Scheduled sync every 15 minutes with a database lock to avoid overlapping sync jobs.
- External events are included in adaptive schedule proposals and schedule-write conflict checks.
- External event details remain private to the member who connected the calendar. Team capacity reports only busy minutes and event counts, not event titles.
- Removing a workspace membership revokes the member's calendar connection and clears encrypted credentials.
- All-day event boundaries are normalized using the current workspace IANA timezone.
- Cached external events older than 365 days are pruned by the scheduler.

The current sync implementation is bounded polling (up to 8 provider pages per sync, a rolling 30-day past / 180-day future window). Provider push webhooks and delta-token sync are not included yet.

### Workflow automation
- Workspace-scoped workflows triggered by `task.created`, `task.updated`, `project.created`, and `project.updated`.
- Conditions use a strict allowlist of fields/operators.
- Actions are allowlisted: task status, task assignment, project status, and inbox notification.
- Domain events are inserted in the same transaction as task/project mutations using a transactional outbox.
- Outbox workers claim events using `FOR UPDATE SKIP LOCKED`, reclaim stale processing locks, and cap event attempts.
- Workflow actions and the completed run record commit in one transaction; a worker crash cannot commit actions while leaving a run marked processing.
- Workflow runs are idempotent by `(workflowId, eventId)` and have bounded retries.
- Workflow chaining is limited to depth 3; a workflow does not re-trigger itself from its own action.
- Only workspace owners/admins can manage workflows. Guests cannot mutate workspace data.

### Project planning
- Project milestones are separate from personal Goal milestones.
- Tasks can be linked to a milestone belonging to the same project/workspace.
- Schedule blocks now have a required `workspaceId`; reads/updates/deletes are workspace-scoped, while overlap checks consider the user's other workspaces as busy time without exposing their titles.
- Gantt-ready timeline API returns milestones, tasks, dependencies, and progress summary.
- Database triggers enforce project/workspace consistency for milestones and task links.

### Recurring tasks
- Daily, weekly, and monthly task recurrence with interval, weekdays, month day, local time, IANA timezone, end date, and maximum occurrence count.
- Generated tasks are independent records; deleting the recurrence does not delete already generated tasks.
- Generation uses a transaction, workspace-owner plan limits, row-level claim locks, unique occurrence keys, retry delay, and transactional outbox events.
- A recurrence is paused if its creator leaves the workspace or becomes a guest; tasks assigned to a departed member are generated unassigned.
- Failed generation attempts use a retry timestamp without changing the original due occurrence; generated tasks are due at the configured local time and remain schedulable by the AI planner.

### Workspace inbox
- Workspace-scoped personal notifications.
- List, unread count, mark one read, mark all read, and delete operations.
- Notifications cannot be read or deleted by another workspace member.
- Database membership triggers enforce valid recipients and actors.
- Read notifications older than 180 days are pruned by the scheduler; unread notifications are retained.

### AI improvements
- `get_calendar` includes connected external calendar events.
- AI planning context includes a bounded sample of external calendar events.
- Team capacity includes per-member calendar busy minutes and event counts without exposing event names.
- New read tool: `get_project_timeline`.
- New approval-gated write tool: `create_task_recurrence`.
- Task creation tools accept project milestone IDs.

## New environment variables

```dotenv
PUBLIC_API_URL=http://localhost:4000
GOOGLE_CALENDAR_CLIENT_ID=
GOOGLE_CALENDAR_CLIENT_SECRET=
MICROSOFT_CALENDAR_CLIENT_ID=
MICROSOFT_CALENDAR_CLIENT_SECRET=
MICROSOFT_CALENDAR_TENANT_ID=common
INTEGRATION_TOKEN_ENCRYPTION_KEY=
```

Generate the encryption key with:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

Do not reuse `JWT_ACCESS_SECRET`. Store the key in the deployment secret manager. Losing this key makes existing provider tokens undecryptable. Key rotation requires a planned re-encryption migration.

### Provider redirect URIs
Register these exact HTTPS callback URLs in the provider consoles (replace the host with `PUBLIC_API_URL`):

- `/api/v1/integrations/calendars/oauth/google/callback`
- `/api/v1/integrations/calendars/oauth/microsoft/callback`

Google requests the `calendar` scope. Microsoft requests `offline_access`, `User.Read`, and `Calendars.ReadWrite`.

## New API endpoints

### Calendar integrations
- `POST /api/v1/integrations/calendars/oauth/:provider/start`
- `GET /api/v1/integrations/calendars/oauth/:provider/callback` (provider callback; public, state-protected)
- `GET /api/v1/integrations/calendars`
- `POST /api/v1/integrations/calendars/:connectionId/sync`
- `GET /api/v1/integrations/calendars/:connectionId/events?from=...&to=...`
- `POST /api/v1/integrations/calendars/:connectionId/events`
- `PATCH /api/v1/integrations/calendars/:connectionId/events/:eventId`
- `DELETE /api/v1/integrations/calendars/:connectionId/events/:eventId`
- `DELETE /api/v1/integrations/calendars/:connectionId`

Calendar connections are user-owned inside a workspace. Another member cannot access the connection or its cached events.

### Project planning
- `GET /api/v1/projects/:id/timeline?from=...&to=...`
- `GET /api/v1/projects/:id/milestones`
- `POST /api/v1/projects/:id/milestones`
- `PATCH /api/v1/projects/:id/milestones/:milestoneId`
- `DELETE /api/v1/projects/:id/milestones/:milestoneId`

### Recurring tasks
- `GET /api/v1/tasks/:id/recurrence`
- `POST /api/v1/tasks/:id/recurrence`
- `PATCH /api/v1/tasks/:id/recurrence`
- `DELETE /api/v1/tasks/:id/recurrence`

### Workflow automation
- `GET /api/v1/workflows`
- `POST /api/v1/workflows`
- `PATCH /api/v1/workflows/:id`
- `DELETE /api/v1/workflows/:id`
- `GET /api/v1/workflows/:id/runs`

### Workspace inbox
- `GET /api/v1/notifications`
- `GET /api/v1/notifications/unread-count`
- `POST /api/v1/notifications/read-all`
- `PATCH /api/v1/notifications/:id/read`
- `DELETE /api/v1/notifications/:id`

All workspace-scoped endpoints require an authenticated user and a membership-resolved `X-Workspace-Id` (or the user's personal workspace fallback).

## Local verification sequence

Use Node.js `>=22.22.2` (the repository's engine requirement), then run from `apps/api`:

```bash
npm ci
npx prisma validate
npx prisma migrate deploy
npx prisma generate
npm run typecheck
npm test
npm run build
```

The integration suite requires the isolated `nexora_test` database configured by `TEST_DATABASE_URL`. Never point tests at a production database. Static and runtime verification status is recorded in `docs/V8_VERIFICATION_REPORT.md`.

Start all three API processes in development:

```bash
npm run dev:api
npm run dev:worker
npm run dev:scheduler
```

The worker handles AI agents and workflow outbox events. The scheduler handles assistant/email work, calendar polling, recurring task generation, and retention cleanup. Processed/failed outbox events (and their workflow run history) are retained for 90 days.

## Explicitly not claimed as complete

This release does not yet include provider push webhooks/delta sync, full custom task statuses/fields, file storage and attachment scanning, workspace seat-based billing and real payment checkout, public API keys and outbound customer webhooks, meeting recording/transcription, or production load/security certification. These remain separate backend workstreams and must not be represented in the UI as available until implemented and verified.
