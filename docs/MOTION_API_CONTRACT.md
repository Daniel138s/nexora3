# Motion-like Backend API Contract

Base path: `/api/v1`  
Auth: Bearer access token  
Workspace selection: `X-Workspace-Id: <uuid>`  
If the workspace header is omitted, the API resolves the caller's Personal Workspace.

## Workspaces

- `GET /workspaces` — list workspaces for the current user
- `POST /workspaces` — create a team workspace
- `GET /workspaces/:id` — workspace details
- `PATCH /workspaces/:id` — update workspace metadata
- `DELETE /workspaces/:id` — delete a team workspace; requires `{ "confirmName": "exact workspace name" }`
- `GET /workspaces/:id/members` — list members
- `PATCH /workspaces/:id/members/:memberId` — change a member role
- `DELETE /workspaces/:id/members/:memberId` — remove a member or leave
- `GET /workspaces/:id/invitations` — list active invitations (owner/admin)
- `POST /workspaces/:id/invitations` — invite by email; returns a one-time token for copy-link fallback
- `POST /workspaces/invitations/accept` — accept invitation
- `DELETE /workspaces/:id/invitations/:invitationId` — revoke invitation
- `POST /workspaces/:id/transfer-ownership` — transfer workspace ownership
- `GET /workspaces/:id/activity` — paginated activity feed
- `GET /workspaces/:id/labels` — list labels
- `POST /workspaces/:id/labels` — create label
- `DELETE /workspaces/:id/labels/:labelId` — delete label

## Projects

- `GET /projects`
- `POST /projects`
- `GET /projects/:id`
- `PATCH /projects/:id`
- `DELETE /projects/:id`

Projects are scoped to the selected workspace. A project can have an owner who must be a workspace member. Creator and owner are separate fields.

## Tasks

- `GET /tasks`
- `POST /tasks`
- `GET /tasks/:id`
- `PATCH /tasks/:id`
- `DELETE /tasks/:id`
- `GET /tasks/:id/comments`
- `POST /tasks/:id/comments`
- `PATCH /tasks/:id/comments/:commentId`
- `DELETE /tasks/:id/comments/:commentId`

Task filters include project, goal (personal workspace only), milestone (personal workspace only), assignee, status, priority, parent/root, and due-date range. Task writes validate project, parent, assignee, labels and dependencies against the selected workspace.

## Documents

- `GET /documents?q=...&archived=false`
- `POST /documents`
- `GET /documents/:id`
- `PATCH /documents/:id`
- `GET /documents/:id/revisions`

Document content is structured JSON (editor document tree), with a 500 KB request-content limit. Content/title changes create a revision.

## Search

- `GET /search?q=...&limit=8` — search tasks, projects, active document titles and workspace members in the selected workspace

## Analytics

- `GET /analytics/overview`
- `GET /analytics/capacity`

Capacity includes open assigned tasks, estimated workload, focus time, upcoming scheduled minutes and unassigned workload. Each member also receives next-seven-day availability minutes, deduplicated busy minutes, a workload percentage and a capacity state (`available`, `near_capacity`, `over_capacity` or `not_configured`). Busy time combines planned schedule blocks with connected calendar events without exposing event titles; available time is calculated from the member’s configured weekly availability and daily work limit.

## Scheduling, Focus and Reminders

Existing `/schedule/*` endpoints remain selected-workspace scoped. The `/my-work/*` planning endpoints and AI `propose_schedule` use the unified user scope: personal tasks plus schedulable team tasks assigned to the current user. Shared calendar busy blocks remain user-calendar scoped.

Focus sessions and reminders are scoped to the selected workspace. In team workspaces, linked tasks must be assigned to the current user.

## AI

Existing AI endpoints are workspace-aware. Conversations, pending actions and agent runs are isolated by workspace. New/updated tools include:

- `list_workspace_members`
- `list_projects`, `create_project`, `update_project`
- `list_tasks`, `create_task`, `update_task`
- `search_documents`, `create_document`, `update_document`
- `search_workspace`
- `get_team_analytics`
- `list_my_work_tasks` (personal tasks plus team tasks assigned to the current user across accessible workspaces)
- `get_my_work_calendar` (calendar blocks and external events across all workspaces connected to the current user)
- `propose_schedule` (unified My Work proposal across personal and schedulable assigned-team tasks; returns `proposalId`)
- `commit_schedule` (applies a unified proposal by `proposalId` + `scenarioId`, or accepts exact blocks for explicit-time writes; task-linked blocks resolve their workspace from the user's authorized personal/team task scope)

Write tools create pending actions and require explicit approval. The model never receives database credentials or unrestricted SQL access.

## Response conventions

The API retains the existing NEXORA response envelope, error format, pagination metadata and request-id logging. Swagger remains available at `/docs` in non-production environments.
