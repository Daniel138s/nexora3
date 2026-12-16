# API v8 additions

All timestamps are ISO-8601 instants with timezone offsets. All IDs are UUIDs. Workspace-scoped endpoints resolve membership server-side; never trust a workspace ID without membership validation. Schedule blocks are stored with a required `workspaceId`; reads and mutations are restricted to the selected workspace. Scheduling conflict checks still consider the same user's other workspaces and connected calendars as busy time, without returning their titles.

## Unified calendar feed

```http
GET /api/v1/schedule/calendar?from=2026-12-01T00:00:00Z&to=2026-12-08T00:00:00Z&limit=200&includeExternal=true
```

Returns a chronological union of the selected workspace's internal schedule blocks and the authenticated user's external calendar events connected in that workspace. Each item has `kind` (`schedule_block` or `external_event`), `source`, `startsAt`, `endsAt`, and `isAllDay`. `meta.hasMore` indicates whether the configured limit truncated the feed. External event details are returned only to the account owner.

## Calendar

Start OAuth:

```http
POST /api/v1/integrations/calendars/oauth/google/start
Authorization: Bearer <access-token>
X-Workspace-Id: <workspace-id>
```

Response contains `authorizationUrl` and `expiresInSeconds`. Redirect the browser to the returned URL. The provider returns to the public callback, which redirects back to `PUBLIC_APP_URL/settings/integrations`.

List connected calendars:

```http
GET /api/v1/integrations/calendars
```

Manual sync:

```http
POST /api/v1/integrations/calendars/<connectionId>/sync
```

Read events:

```http
GET /api/v1/integrations/calendars/<connectionId>/events?from=2026-12-01T00:00:00Z&to=2027-01-01T00:00:00Z&page=1&pageSize=50
```

Create event:

```json
{
  "title": "Product review",
  "description": "Review the next release",
  "location": "Online",
  "startAt": "2026-12-04T10:00:00Z",
  "endAt": "2026-12-04T10:30:00Z",
  "isAllDay": false
}
```

Only the member who connected the provider account can access, mutate, or disconnect that connection. Guest workspace members cannot connect calendars or write provider events. All-day event dates are interpreted in the selected workspace's IANA timezone.

## Project timeline

```http
GET /api/v1/projects/<projectId>/timeline?from=2026-12-01T00:00:00Z&to=2027-01-01T00:00:00Z
```

Returns project metadata, milestones, tasks, dependency edges, status counts, progress percentage, and a `truncated` flag if the 1,000-task response cap is reached.

Create milestone:

```json
{
  "name": "Design approved",
  "description": "Stakeholder sign-off",
  "startAt": "2026-12-03T09:00:00Z",
  "dueAt": "2026-12-05T17:00:00Z",
  "status": "in_progress",
  "position": 10
}
```

A task may set `projectMilestoneId` only when both `projectId` and milestone belong to the same workspace and project.

## Recurring task

```json
{
  "frequency": "weekly",
  "interval": 1,
  "weekdays": [1, 3, 5],
  "startDate": "2026-12-07",
  "endDate": null,
  "localTime": "09:00",
  "timezone": "Europe/Berlin",
  "maxOccurrences": 24
}
```

`weekdays` uses JavaScript weekday numbering: Sunday `0` through Saturday `6`. Weekly recurrence requires at least one weekday. `dayOfMonth` is valid only for monthly recurrence. Intervals are limited to 1–30 and maximum occurrences to 1–1,000.

The worker creates independent tasks from the template and sets the configured local time as the due time (not a fixed start time), allowing the AI scheduler to plan the work before the deadline. The recurrence endpoint does not delete prior generated tasks when the recurrence is deleted.

## Workflow

Allowed trigger events:
- `task.created`
- `task.updated`
- `project.created`
- `project.updated`

Allowed conditions: `title`, `status`, `priority`, `assigneeId`, `projectId`; operators `equals`, `not_equals`, `contains`.

Allowed actions:
- `{ "type": "task.set_status", "status": "todo|in_progress|done|cancelled" }`
- `{ "type": "task.assign", "assigneeId": "<uuid-or-null>" }`
- `{ "type": "project.set_status", "status": "active|archived" }`
- `{ "type": "notification.create", "audience": "actor|assignee|all_members", "title": "...", "body": "..." }`

Only workspace owners and admins can create, edit, or delete workflows. Actions are not arbitrary code and cannot call external URLs.

## Notifications

List notifications for the authenticated recipient in the selected workspace:

```http
GET /api/v1/notifications?unreadOnly=true&page=1&pageSize=20
```

The response metadata includes `unreadCount`. A member cannot read or delete another member's notification.
