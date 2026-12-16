# NEXORA Database Design

PostgreSQL, managed with Prisma migrations (`apps/api/prisma`). IDs are UUIDv7
(time-ordered). Timestamps are stored in UTC; calendar dates typed by users are
converted using the user's IANA timezone.

```text
User 1-1 UserPreference
User 1-* RefreshToken | Project | Goal | Task | ScheduleBlock | AiDraft | AiPendingAction | AgentRun | AuditLog
Goal 1-* Milestone;  Goal/Milestone/Project 1-* Task;  Task 1-* ScheduleBlock; Task self-relation via TaskDependency; AgentRun 1-* AgentRunStep/AiPendingAction
```

Decisions
- **Ownership:** every user-owned table has `userId`; every query filters by it. Foreign resources return 404, not 403, so existence is not leaked.
- **Deletes:** deleting a user cascades to all their data. Deleting a project/goal/milestone keeps tasks (`SET NULL`). `AuditLog.userId` is `SET NULL` so history survives account deletion.
- **Refresh tokens:** only a SHA-256 hash is stored. `familyId` groups tokens descended from one login so theft can revoke the whole chain.
- **AI drafts:** the model's plan is stored as JSON in `AiDraft` and becomes real rows only on `apply`.
- **Indexes** follow actual queries: `(userId,status,dueAt)` for task lists, `(userId,startsAt,endsAt)` for calendar overlap checks.
- **Enums** are native PostgreSQL enums (task status, priority, goal status, task demand level, ...).
- **Adaptive planning:** `Task.energyRequirement`, `Task.focusRequirement` and `Task.splitAllowed` describe scheduling signals; `TaskDependency` stores directed prerequisites. `FocusSession.qualityRating` and `distractionCount` are explicit user feedback, not passive activity tracking. The adaptive profile is derived from a rolling 180-day query and is not persisted as a guessed user trait.


## Agent execution records

- `AgentRun`: owner, mission objective, lifecycle status, final summary/error, lifecycle timestamps and serialized provider conversation needed to resume after approvals.
- `AgentRunStep`: ordered timeline entry with kind, status, user-visible title/detail and a bounded payload preview for tool output.
- `AiPendingAction.agentRunId`: associates an approval with its mission. `providerCallId` links the approval result back to the matching model tool call.

The conversation is only necessary while a run may continue after approval. Current implementation retains it for run troubleshooting/history; apply a retention policy or clear sensitive conversation data when production data-retention requirements are defined.
