# راهنمای نصب NEXORA v18.57.2 — Phase 57.1.2

## نکتهٔ مهم

این نسخه بر پایهٔ آخرین Patch قبلی ساخته شده است. فایل `.env` واقعی خودت را حفظ کن؛ ZIP فقط فایل‌های نمونهٔ `.env.example` را بازسازی می‌کند و فایل‌های محرمانهٔ محلی را جایگزین نمی‌کند.

## نصب و بررسی

از ریشهٔ پروژه در PowerShell:

```powershell
npm --prefix apps/api ci
npm --prefix apps/api run db:generate
npm --prefix apps/api run db:validate
npm --prefix apps/api run db:deploy
```

برای دیتابیس تست مطمئن شو `TEST_DATABASE_URL` در `apps/api/.env` به دیتابیس مجزایی با نام شامل `test` اشاره می‌کند.

## تست‌های Regression

```powershell
npm --prefix apps/api test -- tests/integration/task-command.test.ts
npm --prefix apps/api test -- tests/integration/ai.test.ts
npm --prefix apps/api test -- tests/unit/env.test.ts
```

## بررسی کامل

```powershell
npm --prefix apps/api run typecheck
npm --prefix apps/api test
npm --prefix apps/api run build
```

## دربارهٔ تست امنیتی AI

درخواست تغییر Task متعلق به کاربر دیگر باید پیش از ایجاد Pending Action رد شود. نتیجهٔ مورد انتظار، `pendingActions: []` و ثابت ماندن عنوان Task کاربر دیگر است. برای چنین درخواست غیرمجاز نباید Approval ID ساخته شود.

## تنظیمات محیط

- `.env.example` در ریشه: مرجع کامل تنظیمات، شامل `API_ORIGIN` و هر دو دیتابیس توسعه و تست.
- `apps/api/.env.example`: قالب محلی API با `AI_PROVIDER=gapgpt`، مدل `gpt-5.6-terra` و `AI_FALLBACK_PROVIDERS` خالی.
- هیچ کلید واقعی در فایل‌های نمونه قرار داده نشده است.

## Prisma Validate

به‌جای `npm --prefix apps/api exec -- prisma validate` از دستور زیر استفاده کن؛ این اسکریپت با مسیر کاری Package API اجرا می‌شود و Schema را صریحاً مشخص می‌کند:

```powershell
npm --prefix apps/api run db:validate
```

این نسخه Migration جدیدی ندارد. قبل از استقرار روی دیتابیس واقعی، Backup بگیر و Migration Status را بررسی کن.
