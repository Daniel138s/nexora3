# NEXORA API Reference (v1)

Base URL: `/api/v1`. Success: `{ "success": true, "data": ..., "meta"?: ... }`.
Failure: `{ "success": false, "error": { "code", "message", "details"?, "requestId" } }`.
All routes except `/health*` and `/auth/{register,login,refresh,logout}` need
`Authorization: Bearer <accessToken>`. Lists accept `page` and `pageSize` (max 100).

## Auth
| Method | Path | Notes |
|---|---|---|
| POST | /auth/register | `{email, password(>=10), name?, timezone?}` -> access token + HttpOnly refresh cookie |
| POST | /auth/login | same response |
| POST | /auth/refresh | cookie + header `x-nexora-client: web`; rotates the refresh token |
| POST | /auth/logout | cookie + header; revokes the session family |
| POST | /auth/logout-all | revokes every session |
| POST | /auth/change-password | `{currentPassword, newPassword}`; logs out other devices |
| POST | /auth/delete-account | `{password}`; deletes all data |

Access tokens live 15 minutes and are kept in memory by the client. The refresh
token is single-use: replaying an old one revokes the whole session family.

## Users
`GET/PATCH /users/me` (name, timezone) - `GET/PATCH /users/me/preferences` (locale, weekStartsOn, remindersEnabled, availability, maxDailyWorkMinutes, bufferMinutes, autoScheduleNewTasks, shareAvailabilityWithWorkspace)

`availability`: `[{weekday: 0-6 (0=Sunday), start: "HH:mm", end: "HH:mm"}]` in the user's timezone. `autoScheduleNewTasks` is opt-in and defaults to `false`; when enabled, newly created tasks are placed by the background Workflow Worker if a safe slot exists. Existing blocks are not moved.

## Projects, Tasks
`/projects` and `/tasks`: `GET /`, `POST /`, `GET /:id`, `PATCH /:id`, `DELETE /:id`.

Task list filters: `status, priority, projectId, goalId, milestoneId, dueBefore, dueAfter, overdue=true, q, sort(createdAt|updatedAt|dueAt|priority), order`.
Phase 6 task fields: `energyRequirement: low|medium|high`, `focusRequirement: low|medium|high`, `splitAllowed: boolean`, and `dependencyIds: string[]` (up to 20). Dependencies must reference same-user tasks; self/circular dependencies are rejected. A task is omitted from auto-scheduling until all prerequisites are `done`. Deleting a prerequisite with open dependents returns 409 `TASK_HAS_DEPENDENTS`.
Status changes: todo <-> in_progress -> done / cancelled; done and cancelled can be reopened. Finishing a task cancels its future schedule blocks.

## Goals
`/goals` CRUD (deadline is a `YYYY-MM-DD` date in the user's timezone). Every goal returns
`progress: {percent, tasksTotal, tasksDone, overdueTasks, milestonesTotal, milestonesDone, health}`
where health is `on_track | at_risk | overdue | completed | no_deadline`.

Milestones: `GET/POST /goals/:id/milestones`, `PATCH/DELETE /goals/:id/milestones/:milestoneId`.

## Schedule
| Method | Path | Notes |
|---|---|---|
| GET | /schedule/blocks?from&to&status | default: next 7 days, max range 62 days |
| POST/GET/PATCH/DELETE | /schedule/blocks[/:id] | overlaps -> 409 `SCHEDULE_CONFLICT` |
| GET | /schedule/adaptive-profile | Learned focus-window and duration-calibration profile for the authenticated user (rolling 180-day window). |
| POST | /schedule/propose | `{horizonDays?, taskIds?, includeScheduled?}`; computes a plan, saves nothing. Response includes `blocks`, `taskDecisions` (estimate changes and reasons), `adaptive` profile metadata, `unscheduled`, `warnings`, an overall `summary`, and per-day `days` capacity details |
| POST | /schedule/commit | `{blocks:[...]}`; saves the blocks the user accepted |
| POST | /schedule/sweep-missed | marks past planned blocks as missed, returns affected task ids |

## Routines & habits

All routes below require authentication and are mounted at `/api/v1/routines`. Routine dates are calendar dates in the user's timezone. `to` in occurrence queries is exclusive.

| Method | Path | Notes |
|---|---|---|
| GET | `/routines` | Active and archived routines, last-12-month streak metrics, and the next check-ins. |
| POST | `/routines` | Create `{title, frequency: daily\|weekly\|monthly, interval?, weekdays?, dayOfMonth?, startDate, endDate?, timeOfDay?, durationMinutes?}`. Weekly rules require at least one weekday (`0=Sunday`). |
| PATCH | `/routines/:id` | Update the routine definition. Future planned occurrences are regenerated if recurrence/time fields change. |
| DELETE | `/routines/:id` | Archive the routine; historical occurrences remain. |
| GET | `/routines/occurrences?from&to` | List occurrence records in a date range (maximum 62 days). |
| PATCH | `/routines/:id/occurrences/:occurrenceId` | `{status: planned\|completed\|skipped, note?}`. Reopening a timed occurrence checks for calendar conflicts. |

Daily interval means every N calendar days from the start date. Weekly interval is anchored to the Sunday-start week containing the start date and uses selected weekdays. Monthly rules use the selected day (or the start date's day); months without that day use their final calendar day. A fixed `timeOfDay` creates calendar blocks only when the slot is not occupied by another planned/completed block. Unscheduled conflicts remain visible as occurrences and can be retried after the slot becomes free.

Occurrence states are independent of the routine definition: `planned`, `completed`, `skipped`, or `missed`. A pending occurrence today does not break the current streak until the day ends. Best streak metrics are calculated over the last 12 months; older occurrence records remain stored but are not included in these summary metrics.

## Focus & reminders

All routes below require authentication and are mounted under `/api/v1`.

| Method | Path | Notes |
|---|---|---|
| GET | `/reminders?status&limit` | List reminders (cancelled are excluded by default; limit max 100). |
| GET | `/reminders/due` | Due, scheduled reminders that have not yet been surfaced by a browser client. |
| POST | `/reminders` | `{title, message?, dueAt, taskId?}`; `dueAt` is an ISO instant. A linked task must belong to the same user. |
| PATCH | `/reminders/:id` | Set `action` to `sent`, `dismiss`, `snooze` (with `minutes`, 1–1440), or `reschedule` (with `dueAt`). |
| DELETE | `/reminders/:id` | Soft-cancel a reminder. |
| GET | `/focus/sessions?limit` | Recent sessions (max 100). |
| POST | `/focus/sessions` | `{title, mode, plannedMinutes: 1..180, taskId?}`; mode is `focus`, `short_break`, or `long_break`. Only one running session per user is allowed. |
| PATCH | `/focus/sessions/:id` | Set `action` to `pause`, `resume`, `complete`, `abandon`, internal `timer_elapsed`, or `rate` with `{rating: 1..5, distractionCount?: 0..100}`. Rating is available only for completed focus sessions; timer elapsed is accepted only after the planned duration. |

A focus session stores its accumulated seconds and the start of the current running segment. Paused sessions do not accrue time. Phase 6 uses the optional quality rating and interruption count as feedback for time-of-day preferences; linked focus-session time is used conservatively for estimate calibration.

## Dashboard
`GET /dashboard` - task counts, overdue, due today, done this week, today's blocks, upcoming blocks, active goals with progress.

## AI assistant
| Method | Path | Notes |
|---|---|---|
| POST | /ai/goals/clarify | `{goal}` -> clarifying questions |
| POST | /ai/goals/plan | `{goal, deadline, currentLevel?, constraints?, weeklyHours?, answers?}` -> **draft** (nothing saved yet) |
| POST | /ai/goals/:id/replan | `{reason?}` -> draft with new due dates for open tasks |
| GET | /ai/drafts, /ai/drafts/:id | |
| PATCH | /ai/drafts/:id | `{plan}`: user edits, re-validated |
| POST | /ai/drafts/:id/apply | creates goal, milestones and tasks in one transaction (once only) |
| POST | /ai/drafts/:id/reject | |
| GET | /ai/conversations | Paginated list of the signed-in user's saved conversations |
| POST | /ai/conversations | Create a conversation; optional `{title}` |
| GET | /ai/conversations/:id/messages | Paginated persisted messages and their pending-action cards |
| PATCH | /ai/conversations/:id | `{title}`; rename an owned conversation |
| DELETE | /ai/conversations/:id | Delete an owned conversation and its messages |
| POST | /ai/chat | `{conversationId?, message}`; server loads recent history. Legacy `{messages:[{role,content}]}` remains accepted for old clients. Read tools run, write tools become pending actions |
| GET | /ai/actions | filters: `status=pending|executing|executed|rejected|failed`; executing means the result may still be in progress or uncertain |
| POST | /ai/actions/:id/approve, /reject | only approval executes a change |

Safety rules: the model never touches the database; plans and tool arguments are validated;
write tools need explicit approval (actions expire after 24h); model-calling endpoints are rate limited per user.
An action moves through `pending -> executing -> executed|failed`; if a process stops while it is
`executing`, verify the target side effect before attempting the operation again.

## Error codes
`BAD_REQUEST, UNAUTHORIZED, FORBIDDEN, NOT_FOUND, CONFLICT, UNPROCESSABLE, RATE_LIMITED, EMAIL_TAKEN, WRONG_PASSWORD, CSRF_REJECTED, SCHEDULE_CONFLICT, TASK_HAS_DEPENDENTS, DRAFT_CLOSED, DRAFT_CHANGED, ACTION_CLOSED, ACTION_EXPIRED, AI_TIMEOUT, AI_BUSY, AI_UNAVAILABLE, AI_PROVIDER_ERROR, AI_BAD_RESPONSE, AI_INVALID_OUTPUT, AI_LOCAL_UNAVAILABLE, AI_LOCAL_MODEL_NOT_FOUND, AI_LOCAL_REQUEST_ERROR, AGENT_RUN_CLOSED, AGENT_RUN_NOT_WAITING_INPUT, AGENT_INPUT_CHECKPOINT_INVALID, AGENT_RUN_CHANGED`


## Agent Center

Agent run endpoints require an authenticated session and are mounted below `/api/v1/ai`.

| Method | Path | Description |
| --- | --- | --- |
| `POST` | `/runs` | Create and start a mission. Body: `{ "objective": "Review my workload and recommend next steps" }`. |
| `GET` | `/runs` | List mission history. Supports `page`, `pageSize`, and `status=queued|running|waiting_approval|waiting_input|completed|failed|cancelled`. |
| `GET` | `/runs/:id` | Read one mission, ordered timeline steps, execution plan and approval actions. |
| `POST` | `/runs/:id/reply` | Body: `{ "message": "..." }`; answer the current clarification and resume a `waiting_input` mission. |
| `POST` | `/runs/:id/cancel` | Cancel a queued, running, approval-paused or input-paused mission. |

Agent runs use the same registered workspace tool set as the AI assistant, plus the Agent-only virtual tools `prepare_agent_plan` and `request_user_input`. Read-only tools can run within the user's scope. `prepare_agent_plan` stores a validated, visible plan in the timeline and does not change workspace data. `request_user_input` pauses the run with status `waiting_input`; `POST /runs/:id/reply` attaches the answer to the outstanding tool call and resumes the same saved conversation. A write tool creates an `AiPendingAction` associated with the run and pauses execution. Only one write proposal is queued per tool round; dependent writes and verification reads wait until the prior action is resolved. The action result is written back into the saved provider conversation before the run resumes.

Agent missions are persisted in PostgreSQL and executed by the separate `apps/api/src/worker.ts` process. Mission budgets are bounded by `AI_AGENT_MAX_TOOL_ROUNDS`, `AI_AGENT_MAX_TOTAL_TOOL_CALLS` and `AI_AGENT_MAX_CLARIFICATIONS`. The worker claims queued runs using an atomic state transition; add the `(status, createdAt)` index before deploying this version. A run interrupted during a provider call is marked terminal by stale-run recovery rather than replayed automatically, because tool side effects may be uncertain. External integrations need idempotency/reconciliation before safe automatic retries.
