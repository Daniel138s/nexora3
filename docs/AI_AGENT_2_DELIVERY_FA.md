# NEXORA AI Agent 2.0 — گزارش تحویل

## هدف

ارتقای Agent Center از اجرای Tool Callهای متوالی به مأموریت چندمرحله‌ای قابل مشاهده، قابل مکث و قابل ادامه؛ بدون دور زدن کنترل دسترسی و تأیید عملیات نوشتنی.

## تغییرات Backend

- ابزار مجازی `prepare_agent_plan` برای ذخیره Execution Plan ساختاریافته در Timeline. Plan شامل ۲ تا ۸ مرحله با شناسه پایدار، نوع مرحله و وابستگی‌ها است. شناسه تکراری، وابستگی ناموجود، self-reference، dependency تکراری، ترتیب وابستگی نامعتبر و چرخه رد می‌شوند. این ابزار فقط Timeline را تغییر می‌دهد و Workspace را دستکاری نمی‌کند.
- ابزار مجازی `request_user_input` برای توقف امن مأموریت هنگام نبود یک داده ضروری. در همان نوبت هیچ Tool Call دیگری اجرا یا به Action تبدیل نمی‌شود؛ بقیه Callها با نتیجه Deferred به مدل برگردانده می‌شوند.
- وضعیت جدید `waiting_input` و Endpoint جدید `POST /api/v1/ai/runs/:id/reply`. پاسخ کاربر به همان Tool Call معلق متصل می‌شود و همان مکالمه Agent از صف پایدار دوباره اجرا می‌شود.
- ثبت وضعیت و Checkpoint سؤال در یک Transaction تا UI نتواند وضعیت `waiting_input` را بدون متن سؤال مشاهده کند. ثبت پاسخ و تغییر وضعیت به `queued` نیز همراه Timeline در یک Transaction انجام می‌شود.
- محدودیت یک Write Action در هر دور. Writeهای بعدی و Readهای پس از پیشنهاد Write تا دریافت نتیجه واقعی تأیید به دور بعد موکول می‌شوند؛ این کار از اجرای موازی تغییرات وابسته و Verification زودهنگام جلوگیری می‌کند.
- Checkpoint قابل مشاهده پس از هر دور عادی ابزارها.
- سقف ثابت ۶ دور حذف و با بودجه‌های قابل تنظیم جایگزین شد: `AI_AGENT_MAX_TOOL_ROUNDS` (پیش‌فرض ۱۲)، `AI_AGENT_MAX_TOTAL_TOOL_CALLS` (پیش‌فرض ۴۰) و `AI_AGENT_MAX_CLARIFICATIONS` (پیش‌فرض ۳). تعداد دور و Tool Call از مکالمه Persist شده محاسبه می‌شود تا مکث برای تأیید یا پاسخ، بودجه مأموریت را reset نکند. درخواست clarification خالص، دور اجرایی مصرف نمی‌کند ولی در بودجه کل Tool Call حساب می‌شود.
- System Prompt به مراحل inspect → plan → execute → verify → summarize، sequential approval، سؤال ضروری، عدم ادعای موفقیت کاذب و بی‌اعتمادی به متن Tool Resultها/اسناد/Taskها/حافظه به‌عنوان دستور تقویت شد.

## تغییرات Frontend

- نمایش آخرین Execution Plan، خلاصه، نوع مرحله و وابستگی‌ها در Agent Center.
- نمایش سؤال Agent و دلیل آن با فرم پاسخ در همان مأموریت.
- ارسال پاسخ و ادامه همان Run؛ نیاز به ساخت مأموریت جدید نیست.
- نمایش وضعیت `waiting_input` و امکان لغو مأموریت در این وضعیت.
- Polling فهرست و جزئیات هنگام `waiting_approval` نیز ادامه دارد تا اگر Action از صفحه دیگری resolve شد، Agent Center وضعیت جدید را دریافت کند.
- تست Smoke برای نمایش صفحه Agent Center اضافه شد.

## فایل‌های اصلی تغییرکرده

- `apps/api/src/modules/ai/agent-run.service.ts`
- `apps/api/src/modules/ai/prompts.ts`
- `apps/api/src/modules/ai/ai.schema.ts`
- `apps/api/src/modules/ai/ai.controller.ts`
- `apps/api/src/modules/ai/ai.routes.ts`
- `apps/api/src/config/env.ts`
- `apps/api/prisma/schema.prisma`
- `apps/api/prisma/migrations/20261205093000_agent_waiting_input_status/migration.sql`
- `apps/api/tests/integration/agent-runs.test.ts`
- `apps/api/tests/unit/ai-prompts.test.ts`
- `apps/web/src/components/product/agent-center-page.tsx`
- `apps/web/src/features/ai/queries.ts`
- `apps/web/src/lib/api/types.ts`
- `apps/web/tests/pages.test.tsx`
- `apps/api/.env.production.example`
- `docs/AI_ARCHITECTURE_FA.md`
- `docs/PHASE20_DURABLE_AGENT_WORKER_FA.md`
- `docs/API.md`
- `docs/ROADMAP.md`
- `README.md`
- `NEXORA_AI_VERSION.txt`

## Migration

Migration جدید: `20261205093000_agent_waiting_input_status`

```sql
ALTER TYPE "AgentRunStatus" ADD VALUE IF NOT EXISTS 'waiting_input';
```

قبل از راه‌اندازی API و Worker، migration و Prisma Client را به‌روز کن.

## تنظیمات جدید

```env
AI_AGENT_MAX_TOOL_ROUNDS=12
AI_AGENT_MAX_TOTAL_TOOL_CALLS=40
AI_AGENT_MAX_CLARIFICATIONS=3
AI_AGENT_MAX_OUTPUT_TOKENS=1536
AGENT_WORKER_POLL_MS=1000
AGENT_WORKER_CONCURRENCY=1
```

این‌ها سقف هستند، نه هدف مصرف. برای مدل‌های کم‌ظرفیت یا محدودیت TPM، `AI_AGENT_MAX_OUTPUT_TOKENS` و concurrency را محافظه‌کارانه تنظیم کن.

## تست‌های اضافه‌شده

- Integration: ذخیره Execution Plan و نمایش Tool مجازی در Registry درخواست Agent.
- Integration: توقف برای سؤال، عدم اجرای Write هم‌زمان با سؤال، ارسال پاسخ، ادامه همان Run، ساخت Action و اجرا فقط پس از Approval.
- Integration: محدودیت یک Write Action در هر دور.
- Integration: لغو مأموریت در وضعیت `waiting_input` و رد پاسخ دیرهنگام.
- Integration موجود Approval به‌روزرسانی شد تا پس از اجرای Write، یک Read Tool برای Verification فراخوانی شود.
- Unit: الزام Prompt به Plan ساختاریافته، درخواست clarification، اجرای sequential، Verification و بی‌اعتمادی به Tool Resultها به‌عنوان دستور.
- Frontend Smoke: نمایش Agent Center و Composer مأموریت.

## وابستگی‌ها

هیچ dependency یا package lock جدیدی اضافه نشده است.

## وضعیت اعتبارسنجی در این محیط

- TypeScript/TSX syntax transpilation برای ۱۲ فایل تغییرکرده: موفق.
- اجرای `npm ci` برای API به‌علت محدودیت زمان/دسترسی Registry کامل نشد؛ حالت Offline نیز نشان داد بسته `zod@4.6.7` در cache موجود نیست.
- Node موجود `v22.16.0` است؛ پروژه `>=22.22.2` می‌خواهد.
- Full Typecheck، Prisma Generate/Validate، Vitest، Build، PostgreSQL Migration و تست واقعی Provider اجرا نشده‌اند.
- Migration SQL و تغییرات Schema به‌صورت ایستا بازبینی شده‌اند؛ اجرای واقعی دیتابیس تأیید نشده است.

## راه‌اندازی و تست در محیط توسعه

از Node `22.22.2` یا بالاتر استفاده کن.

```powershell
# project root
npm ci --prefix apps/api
npm ci --prefix apps/web

npm run db:deploy --prefix apps/api
npm run db:generate --prefix apps/api
npm run typecheck
npm run test:api
npm run test:web:smoke
npm run build
```

برای Agent Center، فرایند Worker مستقل را هم اجرا کن: `npm run dev:worker`. بدون Worker، مأموریت‌ها در وضعیت `queued` باقی می‌مانند.

## سناریوهای پذیرش دستی

1. «برای این مأموریت از من یک تصمیم ضروری بپرس» → وضعیت `waiting_input` و نمایش سؤال در Agent Center.
2. پاسخ به سؤال → همان Run به `queued` برگردد و Worker آن را ادامه دهد.
3. مأموریت چندمرحله‌ای → Execution Plan با وابستگی‌ها در صفحه دیده شود.
4. چند Write وابسته در یک دور → فقط یک Pending Action ایجاد شود؛ بقیه Deferred بمانند.
5. تأیید Action → وضعیت واقعی `executed` به مکالمه Agent برگردد و Agent بتواند Read Verification انجام دهد.
6. رد Action → Agent نباید موفقیت اعلام کند و باید مسیر جایگزین یا مانع را توضیح دهد.
7. لغو Run در حالت `waiting_input` → پاسخ بعدی نباید بتواند آن را دوباره صف کند.

## محدودیت‌های باقی‌مانده

- `prepare_agent_plan` یک Plan قابل مشاهده در Timeline است، نه موتور گرافی کامل برای اجرای deterministic هر dependency. Agent همچنان با مدل و Tool Resultها ترتیب عملیاتی را انتخاب می‌کند؛ Backend با اعتبارسنجی و Approval جلوی اجرای مستقیم Write را می‌گیرد.
- Verification پس از Write در System Prompt الزام شده و مدل باید Read Tool مناسب را فراخوانی کند؛ برای هر Tool هنوز verifier دامنه‌ای اجباری و قطعی تعریف نشده است.
- Crash recovery عمداً Runهای `running` را Replay نمی‌کند تا side effect تکراری ایجاد نشود. Checkpointهای این نسخه برای مشاهده و ادامه پس از پاسخ/تأیید هستند، نه replay خودکار یک اجرای قطع‌شده.
- اجرای تست واقعی با PostgreSQL و Provider باید در محیط مقصد انجام شود.
