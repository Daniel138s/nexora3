# NEXORA v18.28 — Completed-Task Follow-up Efficiency

## Why this change was needed

The v18.27 source already contained a read-only routing change in `chat.service.ts`, as shown in its changed-files manifest; its release note described the release as test-only and did not fully document that production change. This release keeps the v18.27 historical note intact and documents the additional correction here.

The v18.27 read-only follow-up route correctly prevented a completed `create_task` command from being replayed and removed write tools from the model's tool list. However, the follow-up could still trigger a separate `generateStructured` conversation-understanding request before the normal conversational answer. The integration test counted only `converse` calls, so that extra model request was not visible in its assertion.

## Changes

- Skip model-assisted structured conversation understanding only for a clearly read-only task-recall question or a deterministically classified read request that refers to a task whose `create_task` action is already executed. Unclassified command-like turns are left eligible for model-assisted interpretation.
- Keep the persisted dialogue context available to the normal answer request.
- Fail closed when selecting tools for this path: only registry tools with `mode: "read"` are retained; unknown or non-read tools are excluded.
- Strengthen the integration regression test to assert zero structured-understanding calls and verify every tool exposed to any conversational request is registered as read-only.
- Bump the API AI version to `18.28`.

## Safety and behavior

This optimization does not disable read tools for a question that needs fresh workspace data. It only avoids the redundant structured interpretation call for read-only recall/read requests. Explicit writes, and unclassified command-like turns that may need semantic interpretation, do not enter this branch; they remain eligible for the normal approval-gated write flow. The final conversational request still receives the persisted dialogue context, and this narrow path cannot expose write tools.

## Validation status

- TypeScript syntax transpilation: passed for the changed API source, integration test and version file.
- Full Vitest suite, TypeScript semantic typecheck, production build and PostgreSQL-backed integration tests: not run in this environment. Dependency installation could not complete because the npm registry was not reachable, and no PostgreSQL test server was available. Run these checks in the configured developer environment before deployment.
