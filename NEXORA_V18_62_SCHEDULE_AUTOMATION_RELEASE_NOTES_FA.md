# NEXORA v18.62.0 — تقویم، بازچینی و رضایت خودکارسازی

## خلاصه

این نسخه سه فاز هم‌بسته را مستند می‌کند: همگام‌سازی Push تقویم، بازچینی زمان‌بندی مبتنی بر تریگر و سطوح اعتماد، و ثبت تغییرات خودکار با Undo. خودکارسازی محدود به سیاست‌های مصوب است؛ تغییر داده‌های وظیفه، حذف، اثر بر اعضای دیگر، بلوک کاربر و رویداد خارجی خودکار نمی‌شود.

## فاز Push تقویم

- دریافت و اعتبارسنجی اعلان‌های Push تقویم و همگام‌سازی incremental برای Google و Microsoft.
- نگهداری cursor/window همگام‌سازی و fallback به polling؛ همگام‌سازی ناقص برای تصمیم‌های زمان‌بندی fail-closed می‌ماند.
- تست‌های واحد و integration برای Push و sync اضافه/به‌روز شدند.

### فایل‌ها

- `apps/api/prisma/migrations/20261220120000_calendar_push_incremental_sync/migration.sql`
- `apps/api/prisma/schema.prisma`
- `apps/api/src/config/env.ts`
- `apps/api/.env.example` و `.env.example`
- `apps/api/src/modules/calendar/calendar-push.ts`
- `apps/api/src/modules/calendar/calendar.controller.ts`
- `apps/api/src/modules/calendar/calendar.routes.ts`
- `apps/api/src/modules/calendar/calendar.service.ts`
- `apps/api/src/modules/calendar/calendar.worker.ts`
- `apps/api/tests/unit/calendar-push.test.ts`
- `apps/api/tests/integration/calendar-push.test.ts`
- `apps/api/tests/integration/calendar-sync.test.ts`

## فاز Replan و سطوح اعتماد

- سطوح `manual`, `suggest`, `auto_schedule`, `auto_reschedule` با پیش‌فرض `suggest`.
- `manual` تریگر پس‌زمینه را بدون برنامه‌ریزی یا proposal مصرف می‌کند؛ `suggest` فقط proposal پایدار می‌سازد.
- `auto_schedule` فقط امکان افزودن بلوکِ وظیفهٔ شخصی تازه را دارد؛ `auto_reschedule` فقط می‌تواند بلوک‌های AI واجد شرایط را با سقف و policy محدود جابه‌جا کند.
- planner قطعی است و مسیر replan از LLM استفاده نمی‌کند. freshness تقویم، ظرفیت، availability، deadline و dependency دوباره در تراکنش بررسی می‌شوند.
- تریگرها در تراکنش نوشتن ایجاد و coalesce می‌شوند؛ مسیرهای task عادی، طرح AI و recurrence پوشش داده شدند.

### فایل‌ها

- `apps/api/prisma/migrations/20261221120000_automatic_schedule_replanning/migration.sql`
- `apps/api/prisma/schema.prisma`
- `apps/api/src/config/env.ts`
- `apps/api/src/scheduler.ts`
- `apps/api/src/modules/schedule/planner.ts`
- `apps/api/src/modules/schedule/schedule-replan.policy.ts`
- `apps/api/src/modules/schedule/schedule-replan.service.ts`
- `apps/api/src/modules/schedule/schedule-replan.worker.ts`
- `apps/api/src/modules/schedule/schedule-trigger.service.ts`
- `apps/api/src/modules/schedule/schedule.schema.ts`
- `apps/api/src/modules/schedule/schedule.service.ts`
- `apps/api/src/modules/schedule/schedule.controller.ts`
- `apps/api/src/modules/schedule/schedule.routes.ts`
- `apps/api/src/modules/my-work/my-work.controller.ts`
- `apps/api/src/modules/my-work/my-work.routes.ts`
- `apps/api/src/modules/my-work/scheduling.service.ts`
- `apps/api/src/modules/tasks/task.schema.ts`
- `apps/api/src/modules/tasks/task.service.ts`
- `apps/api/src/modules/users/user.schema.ts`
- `apps/api/src/modules/users/user.service.ts`
- `apps/api/src/modules/focus/focus.service.ts`
- `apps/api/src/modules/routines/routine.service.ts`
- `apps/api/src/modules/workspaces/workspace.service.ts`
- `apps/api/src/modules/workflows/workflow.worker.ts`
- `apps/api/src/modules/ai/draft.service.ts`
- `apps/api/src/modules/recurrence/task-recurrence.worker.ts`
- `apps/api/tests/unit/planner.test.ts`
- `apps/api/tests/unit/schedule-replan.policy.test.ts`
- `apps/api/tests/integration/schedule-replan.test.ts`
- `apps/api/tests/integration/schedule-triggers.test.ts`
- `apps/api/tests/integration/my-work-scheduling.test.ts`
- `apps/web/src/app/(app)/my-work/page.tsx`
- `apps/web/src/features/my-work/queries.ts`
- `apps/web/src/app/(app)/settings/page.tsx`
- `apps/web/src/lib/api/types.ts`

## فاز Consent و Undo

- هر auto-apply، `ScheduleChangeSet` با actor صریح `ai_auto`، تریگر و snapshot قبل/بعد شامل version بلوک‌ها ایجاد می‌کند.
- `AuditLog` actor مشخص دارد. اعلان خلاصه‌دار با `dedupeKey` و دادهٔ action برای Undo ثبت می‌شود.
- `POST /schedule/changesets/:id/revert` به‌صورت idempotent عمل می‌کند؛ تغییر هم‌زمان یا پس از apply با conflict متوقف می‌شود و snapshot را overwrite نمی‌کند.
- ابزار read-only `get_recent_auto_changes` برای مشاهدهٔ تغییرات خودکار ثبت شده است.

### فایل‌ها

- `apps/api/prisma/migrations/20261222120000_schedule_automation_consent_undo/migration.sql`
- `apps/api/prisma/schema.prisma`
- `apps/api/src/modules/schedule/schedule-replan.service.ts`
- `apps/api/src/modules/schedule/schedule.controller.ts`
- `apps/api/src/modules/schedule/schedule.routes.ts`
- `apps/api/src/modules/schedule/schedule.service.ts`
- `apps/api/src/modules/routines/routine.service.ts`
- `apps/api/src/modules/tasks/task.service.ts`
- `apps/api/src/modules/workspaces/workspace.service.ts`
- `apps/api/src/modules/ai/ai.tools.ts`
- `apps/api/src/modules/ai/ai-tool-policy.ts`
- `apps/api/src/modules/users/user.schema.ts`
- `apps/api/src/modules/users/user.service.ts`
- `apps/api/tests/unit/ai-tools.test.ts`
- `apps/api/tests/integration/schedule-replan.test.ts`
- `apps/web/src/app/(app)/settings/page.tsx`
- `apps/web/src/app/(app)/my-work/page.tsx`
- `apps/web/src/features/my-work/queries.ts`
- `apps/web/src/lib/api/types.ts`

## اصلاحات پایداری و typecheck

- `get_recent_auto_changes` به allowlist ابزارهای query افزوده شد تا registry fail-closed هنگام import خطا ندهد.
- فیلدهای اختیاری Microsoft sync فقط در صورت وجود به Prisma update افزوده می‌شوند.
- status snapshot با union معتبر `ScheduleBlockStatus` parse می‌شود؛ signal اختیاری فقط هنگام وجود ارسال می‌شود.
- fixtureهای `PlannerResult` به `overflow` اجباری به‌روز شدند و integration test، token را از خروجی واقعی helper می‌گیرد.
- fixture گفت‌وگوی تحلیل هدف به‌جای نام ناموجود `update_goal` از ابزار واقعی `update_task` برای سنجش عدم پیشنهاد mutation استفاده می‌کند. ابزار `update_goal` ساخته نشده، چون این سناریو باید صرفاً خواندنی بماند.

## اصلاحات پایداری و typecheck

- `get_recent_auto_changes` در `QUERY_TOOLS` ثبت و برای policy آن تست مستقل افزوده شد؛ بررسی registry نشان داد هر ۳۴ ابزار ثبت‌شده دارای پوشش query/draft/effect هستند.
- فیلدهای Microsoft sync فقط در صورت وجود به Prisma update افزوده می‌شوند.
- status snapshot با نوع `ScheduleBlockStatus` parse می‌شود؛ `signal` اختیاری فقط هنگام وجود به تابع تقویم فرستاده می‌شود.
- fixtureهای `PlannerResult` به `overflow` اجباری به‌روز شدند و integration test توکن را از خروجی واقعی helper می‌گیرد.
- fixture گفت‌وگوی تحلیل هدف به‌جای نام ناموجود `update_goal` از ابزار واقعی `update_task` برای سنجش عدم پیشنهاد mutation استفاده می‌کند. ابزار `update_goal` ساخته نشد، چون این سناریو باید صرفاً خواندنی بماند.

### فایل‌های اصلاح پایداری

- `apps/api/src/modules/ai/ai-tool-policy.ts`
- `apps/api/tests/unit/ai-tool-policy.test.ts`
- `apps/api/src/modules/calendar/calendar.service.ts`
- `apps/api/src/modules/schedule/schedule-replan.service.ts`
- `apps/api/src/modules/schedule/adaptive-rescheduling.test.ts`
- `apps/api/tests/integration/schedule-replan.test.ts`
- `apps/api/src/modules/ai/chat/chat.core.ts`
- `apps/api/tests/fixtures/ai-conversation-quality-benchmark.ts`
- `apps/api/src/config/version.ts`
- `NEXORA_AI_VERSION.txt`

## نسخه

`NEXORA_AI_VERSION` در config و فایل نسخه به `18.62.0` ارتقا یافت.
