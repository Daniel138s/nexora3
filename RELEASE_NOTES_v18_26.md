# NEXORA v18.26 — Test Fixture Alignment

This release does not change production runtime code. It aligns two regression tests
with the intended behavior already implemented in v18.25.

## Changes

- The dialogue-state unit test now expects a user-supplied task title to retain
  `source: "user"` and confidence `0.96` after an identical create action is queued.
  Verified task identity remains sourced from the verified action.
- The persistent-conversation integration test now scripts only the provider response
  that is actually consumed. The initial clarification and task-action preparation are
  deterministic server-side paths and do not call the model provider.
- The integration test additionally checks that the post-approval follow-up does not
  create a duplicate task or leave a pending action, and that the dialogue remains
  `completed` with the executed operation retained.

## Validation

The source changes were reviewed and the archive was checked for ZIP integrity.
Vitest, TypeScript, and production build must be run in the developer's configured
environment before treating this release as fully verified.
