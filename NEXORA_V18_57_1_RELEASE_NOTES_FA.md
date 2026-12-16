# NEXORA v18.57.1 — Phase 57.1.1: AI Task Execution Reliability

این نسخه ادامهٔ Phase 57 است و دامنهٔ اصلاح را به اجرای واقعی Task از مسیر API و AI محدود می‌کند.

## تغییرات اصلی

- عملیات `createTaskWithSchedule` نیز از همان TaskCommand و Idempotency Key استفاده می‌کند؛ Task و ScheduleBlock و رسید فرمان در یک تراکنش ثبت می‌شوند.
- Hash ورودی فرمان به‌صورت canonical ساخته می‌شود تا تفاوت ترتیب کلیدهای Object و نمایش Date باعث fingerprint متفاوت نشود.
- مسیرهای Create، Update و Delete در API در صورت ارسال `Idempotency-Key` از رسید پایدار TaskCommand استفاده می‌کنند؛ مسیر AI به‌صورت خودکار کلید ثابت مبتنی بر actionId می‌سازد.
- Pending Actionهای `update_task` و `delete_task` نسخهٔ Task را هنگام پیشنهاد ذخیره می‌کنند.
- هنگام تأیید، نسخهٔ فعلی Task دوباره بررسی می‌شود؛ اگر Task بعد از پیشنهاد تغییر کرده باشد، عملیات با `409 TASK_VERSION_CONFLICT` متوقف و Pending Action به وضعیت failed منتقل می‌شود.
- عملیات AI برای Task از کلید پایدار `ai-action:<actionId>` استفاده می‌کنند.
- Update و Delete پس از اجرا با رسید TaskCommand و وضعیت ذخیره‌شده بررسی می‌شوند.
- مسیرهای تغییر مستقیم Task در Replan، Schedule Block، Workflow و حذف عضو Workspace نیز `Task.version` را افزایش می‌دهند.
- اجرای Task Actionهایی که بیش از دو دقیقه در وضعیت executing مانده‌اند، فقط با کلید idempotency ثابت قابل بازیابی است. اگر رسید فرمان قبلاً commit شده باشد، اجرای مجدد فقط همان نتیجه را بازپخش می‌کند.

## تست‌های Regression افزوده‌شده

- ثبت نسخهٔ Task در زمان ایجاد Pending Action.
- جلوگیری از اجرای تأیید قدیمی پس از تغییر Task.
- اجرای موفق Update تأییدشده و ثبت TaskCommand receipt.
- ثبت رسید مستقل برای ساخت Task همراه با Calendar Block.

## دیتابیس و Migration

Migration جدیدی در این نسخه اضافه نشده است. این تغییرات از مدل `TaskCommand` و فیلد `AiPendingAction.taskVersion` استفاده می‌کنند که Migrationهای زیر در بستهٔ ورودی وجود دارند:

- `20261216120000_phase57_task_command_engine`
- `20261217120000_phase58_task_command_replay`
- `20261217120100_phase58_approval_version`

قبل از اجرای نسخه، وضعیت Migrationهای محیط مقصد بررسی و Migrationهای موجود با `prisma migrate deploy` اعمال شوند.

## محدوده و محدودیت اعتبارسنجی

در محیط بسته‌بندی این تغییر، `npm ci --offline` به‌دلیل نبود بستهٔ `zod@4.6.7` در cache موفق نشد. Node نصب‌شده `22.16.0` است، درحالی‌که پروژه حداقل `22.22.2` می‌خواهد. بنابراین Full Typecheck، Vitest، Prisma validation و Build در این محیط اجرا نشده‌اند. فایل‌های TypeScript تغییرکرده از نظر Syntax با parser نسخهٔ سراسری TypeScript بررسی شدند و خطای Parse نداشتند.

برای اعلام تکمیل این فاز، اجرای تست‌های Integration و Build در محیط توسعه با Node و PostgreSQL موردنیاز الزامی است.
