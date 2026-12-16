# راهنمای نصب NEXORA v18.57.1 — Phase 57.1.1

## پیش‌نیازها

- Node.js نسخه `22.22.2` یا بالاتر
- PostgreSQL مطابق تنظیمات پروژه
- تنظیم `DATABASE_URL` و `TEST_DATABASE_URL` در `apps/api/.env`
- دیتابیس تست مجزا که نام آن شامل `test` باشد

## نصب وابستگی‌ها

از ریشهٔ مخزن:

```powershell
npm --prefix apps/api ci
```

## بررسی و اعمال Migrationهای موجود

```powershell
npm --prefix apps/api run db:generate
npm --prefix apps/api exec -- prisma validate
npm --prefix apps/api run db:deploy
```

این نسخه Migration جدیدی اضافه نمی‌کند؛ اما اجرای کد به ستون `AiPendingAction.taskVersion` و جدول/ایندکس‌های TaskCommand نیاز دارد. Migrationهای Phase 57 و Phase 58 موجود در مخزن باید در محیط مقصد اعمال شده باشند.

## اجرای تست‌های مرتبط

ابتدا مطمئن شوید `TEST_DATABASE_URL` به دیتابیس تست اشاره می‌کند:

```powershell
npm --prefix apps/api test -- tests/integration/task-command.test.ts
npm --prefix apps/api test -- tests/integration/ai.test.ts
```

سپس بررسی کامل:

```powershell
npm --prefix apps/api run typecheck
npm --prefix apps/api test
npm --prefix apps/api run build
```

## رفتارهای مورد انتظار

1. درخواست Create با یک `Idempotency-Key` ثابت، در ارسال مجدد همان Task را برمی‌گرداند.
2. درخواست Update با `version` قدیمی باید `409 TASK_VERSION_CONFLICT` بدهد.
3. Pending Action از نوع `update_task` یا `delete_task` نسخهٔ Task را ذخیره می‌کند.
4. اگر Task پس از ایجاد Pending Action تغییر کند، تأیید آن نباید تغییری روی Task اعمال کند.
5. تأیید موفق AI برای Create/Update/Delete باید یک TaskCommand با کلید `ai-action:<actionId>` و وضعیت `completed` بسازد.
6. ساخت Task همراه با ScheduleBlock باید در یک تراکنش باشد و Replay نباید Task یا Calendar Block تکراری بسازد.

## نکتهٔ استقرار

قبل از deploy روی دیتابیس واقعی Backup بگیرید. این نسخه روی فرانت‌اند تغییری اعمال نمی‌کند. اگر Migrationهای Phase 57/58 قبلاً روی محیط اجرا نشده‌اند، ابتدا وضعیت آن‌ها را با `prisma migrate status` بررسی کنید و سپس `db:deploy` را اجرا کنید.
