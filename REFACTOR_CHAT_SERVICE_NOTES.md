# Chat Service Refactor Notes

## Scope and method mapping

The original 3,450-line `chat.service.ts` was confirmed byte-for-byte identical to the supplied standalone copy. Its 55 top-level functions were mapped as follows: conversation CRUD/persistence (`conversationTitle`, `createConversation`, `listConversations`, `getOwnedConversation`, `renameConversation`, `deleteConversation`, `listConversationMessages`); pending action creation/management (`queuePendingAction`, `updatePendingActionArgs`, `listActions`, `loadActions`, `toActionDto`); deterministic task intent handling (`parsePendingTaskArgs`, `normalizeTimedTaskCall`); calendar/event handling (`formatCalendarRange`, `prepareDeterministicCalendarMutation`, `calendarBlockCandidatesFromConversation`, `normalizeCalendarMutationCall`); routines (the routine branches inside `completeChat`); tool execution and gateway calls (`completeChat`, `runToolCall`, `processConversationTurn`); approval and verification (`getOwnedAction`, `verifyInternalActionResult`, `approveAction`, `rejectAction`); miscellaneous dialogue and parsing helpers (the remaining helpers from `assertChatActive` through `verifiedDialogueEntitiesFromCurrentTurn`).

## New module responsibilities

- `chat.core.ts`: behavior-preserving implementation core; all 55 original function bodies remain together because `completeChat` closes over and coordinates the deterministic handlers, persistence, dialogue state, tool loop, and approval transaction flow.
- `conversation.repository.ts`: public conversation CRUD boundary (6 methods).
- `pending-action.service.ts`: pending action listing boundary (1 method).
- `task.handlers.ts`, `calendar.handlers.ts`, `routine.handlers.ts`, `tool-execution.service.ts`: focused handler boundaries for the coupled chat execution pipeline (each exposes `chat`; 1 public method each).
- `approval.service.ts` and `verification.service.ts`: approval/rejection boundaries (2 public methods each; verification delegates through the same approval transaction).
- `misc.utils.ts`: shared utility boundary (`conversationTitle`, 1 method).
- `chat.types.ts`: shared `ChatMessage` and `ChatRequest` types.
- `index.ts`: consolidated public module surface.

## Preserved contract

The facade at `apps/api/src/modules/ai/chat.service.ts` preserves every original exported symbol: `ChatMessage`, `ChatRequest`, `conversationTitle`, `createConversation`, `listConversations`, `renameConversation`, `deleteConversation`, `listConversationMessages`, `chat`, `listActions`, `approveAction`, and `rejectAction`. The chat response implementation and its `reply`, `toolsUsed`, `pendingActions`, `semanticIntent`, and `verifiedEntities` fields were not changed.

## Verification

- Standalone and original project chat files: identical, 3,450 lines, SHA-256 `8e9af319c54f495658b1aaac7de622f395720a046693048178be8937bc07fb10`.
- Export parity: PASS (12 of 12 symbols).
- Function/method multiset: PASS (55 original and 55 in the refactored core plus facade).
- Relative import existence: PASS for all new chat files.
- Repo import scan: PASS; existing imports continue to target `./chat.service.js`.
- `npx tsc -p apps/api/tsconfig.json --noEmit`: existing project dependency/type issues remain, including missing test dependencies (`supertest`, `@google/genai`) and pre-existing implicit-any diagnostics now reported in `chat/chat.core.ts`; no missing-module or facade export errors were found.
- Structural brace check: PASS by direct structural equivalence with the original source; template literals in the source make naive brace counting unsuitable.

## Deferred items

The tightly coupled `completeChat` body was intentionally kept in `chat.core.ts` to avoid changing business logic, prompts, scheduling semantics, or database access patterns. A later pass can split its internal dependency graph with compiler-backed tests. The known duplicate schedule/my-work scheduling services and missing reactive rescheduling were not changed in this pass.
