# NEXORA v18.19 — AI Task & Calendar Integrity

## Root cause

The deterministic AI task-creation path saved `startAt` and `dueAt` when the user supplied an exact time range, but created `calendarBlock` only when the text explicitly mentioned the calendar. A request such as «برای فردا یک تسک بساز ساعت ۶ تا ۸ به عنوان فیزیک ۲» could therefore create a Task without a ScheduleBlock, leaving the Calendar page empty.

## Changes

- Exact task start/end ranges now automatically include a linked calendar block, even when the user does not say «تقویم».
- Model-generated `create_task` calls receive the same server-side normalization if the model omits `calendarBlock`.
- Task and calendar block continue to use one atomic approval path; conflicts must not leave a partial Task.
- The assistant recognizes calendar-missing reports such as «توی تقویم نیست» / «توی تقویم نیومده».
- Legacy conversations are repaired by reusing the verified Task ID and preparing only a `commit_schedule` action; no duplicate Task is created.
- Existing calendar blocks are detected to prevent duplicate scheduling.
- `commit_schedule` results are checked against persisted ScheduleBlock rows before an action can be marked executed.
- Task and block IDs from a linked `commit_schedule` action are preserved across dialogue-state revisions.
- Natural confirmations such as «تأیید کردم که» after Action Center approval are recognized and answered from the persisted calendar state rather than a model guess.
- Persian success messaging confirms that the calendar block was actually saved.

No Prisma migration or frontend code change is required. The Calendar page already reads ScheduleBlock records, and approving an AI action invalidates the query cache.

## Local verification

Run from `apps/api`:

```powershell
npx vitest run tests/unit/chat-action-planner.test.ts tests/unit/dialogue-state.test.ts
npx vitest run tests/integration/ai.test.ts
npm run typecheck
npm run build
npm audit
```

Then run the full backend suite:

```powershell
npx vitest run
```

The packaging environment used Node 22.16.0 (the project requires Node >=22.22.2) and could not install dependencies because npm Registry access was unavailable. Therefore full Vitest, typecheck and production build are **not claimed as passed** for this archive. TypeScript syntax transpilation passed for all changed TypeScript files, and a standalone parser smoke check confirmed that the Persian request «برای فردا یک تسک بساز ساعت ۶ تا ۸ به عنوان فیزیک ۲» plus «بعد از ظهر» extracts the title «فیزیک ۲» and resolves to 18:00–20:00 Asia/Tehran.
