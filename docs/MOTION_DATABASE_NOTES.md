# Motion-like Database Notes

## Core workspace model

`User` belongs to one automatically-created Personal Workspace and may join multiple Team Workspaces through `WorkspaceMember`.

`Workspace` owns projects, tasks, labels, comments, activity, documents, conversations, AI actions, agent runs, reminders and focus sessions.

## Key invariants

- `WorkspaceMember` has a composite primary key `(workspaceId, userId)`.
- One Personal Workspace per owner is enforced by a PostgreSQL partial unique index.
- Project and Task carry `workspaceId`.
- Project `userId` is the nullable creator; `ownerId` is the optional current project owner.
- Task `userId` is the nullable creator; `assigneeId` is the current assignee.
- Deleting a creator sets creator references to NULL rather than deleting shared team content.
- Deleting a member clears their task assignments and project ownership before membership removal.
- Deleting an account is blocked while the user owns a Team Workspace; ownership must be transferred first.
- Task dependencies, labels, comments, parent/subtask links, project references, focus sessions and reminders are checked for workspace consistency by service logic and PostgreSQL triggers.
- Team tasks cannot reference personal Goals or Milestones.
- AI conversations, pending actions and agent runs carry `workspaceId`.
- Reminder and FocusSession carry `workspaceId`; team task references must be assigned to the current user.

## New tables

- `Workspace`
- `WorkspaceMember`
- `WorkspaceInvitation`
- `WorkspaceActivity`
- `WorkspaceLabel`
- `TaskLabel`
- `TaskComment`
- `TaskDependency` workspace extension
- `WorkspaceDocument`
- `DocumentRevision`

## Existing tables extended

- `Project`: workspaceId, ownerId, priority, color, startAt, dueAt, position; creator made nullable
- `Task`: workspaceId, assigneeId, parentTaskId, startAt, position; priority `urgent`; creator made nullable
- `AiConversation`: workspaceId
- `AiPendingAction`: workspaceId
- `AgentRun`: workspaceId
- `Reminder`: workspaceId
- `FocusSession`: workspaceId
- `EmailActionTokenType`: `workspace_invitation` for transactional outbox email

## Deployment warning

The migration contains custom PostgreSQL triggers and a partial unique index that are not fully represented by Prisma's schema language. Do not edit the migration after it has been applied to a shared database. Before production rollout:

1. Take a verified database backup.
2. Restore the backup to a staging database.
3. Run `prisma migrate deploy` on staging.
4. Verify row counts and workspace backfill for every existing user.
5. Run the integration and security tests.
6. Confirm no task, project, reminder, focus session or AI record is orphaned.
7. Only then schedule production deployment.
