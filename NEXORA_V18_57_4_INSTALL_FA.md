# راهنمای نصب NEXORA v18.57.4 — Backend Simplification & Hygiene

## قبل از جایگزینی

1. از پروژه فعلی بکاپ بگیر.
2. ZIP جدید را در پوشه‌ای جدا استخراج کن.
3. فایل `apps/api/.env` واقعی را از نسخه قبلی جداگانه نگه دار؛ ZIP شامل Secret واقعی نیست.
4. فایل `.env` را به مسیر `apps/api/.env` نسخه جدید منتقل کن.

## تنظیم AI

در `apps/api/.env` این تنظیمات را نگه دار:

```env
AI_PROVIDER=gapgpt
GAPGPT_API_KEY=YOUR_REAL_GAPGPT_KEY
GAPGPT_BASE_URL=https://api.gapgpt.app/v1
GAPGPT_MODEL=gpt-5.6-terra
AI_REASONING_EFFORT=
```

اگر این موارد در `.env` قدیمی وجود دارند، برای پاک‌سازی حذفشان کن:

- `AI_FALLBACK_PROVIDERS`
- `AI_MODEL`
- `AI_TPM_LIMIT`
- `AI_QUEUE_MAX_WAIT_MS`
- `ANTHROPIC_*`
- `GEMINI_*`
- `GROQ_*`
- `ORCAROUTER_*`
- `OLLAMA_*`

اگر `AI_PROVIDER` روی `groq`، `gemini`، `anthropic`، `orcarouter` یا `ollama` است، آن را به `gapgpt` تغییر بده. نسخه جدید فقط GapGPT را برای اجرای واقعی می‌پذیرد.

## نصب وابستگی‌ها

از ریشه مخزن، با Node.js نسخه `22.22.2` یا بالاتر (Node 24.18.0 مناسب است):

```powershell
npm --prefix apps/api ci
```

این دستور Lockfile جدید را اعمال می‌کند و SDK بلااستفاده Gemini را از نصب حذف می‌کند.

## بررسی Prisma

```powershell
npm --prefix apps/api run db:generate
npm --prefix apps/api run db:validate
```

Migration جدیدی وجود ندارد؛ نیازی به `db:deploy` برای این Patch نیست.

## تست‌های هدفمند

```powershell
npm --prefix apps/api test -- tests/unit/env.test.ts
npm --prefix apps/api test -- tests/unit/ai-model-pricing.test.ts
npm --prefix apps/api test -- tests/unit/ai-gateway.test.ts
```

تست‌های colocated در `src` اکنون نیز توسط Vitest کشف می‌شوند. برای اجرای فقط Unitها:

```powershell
npm --prefix apps/api run test:unit
```

## اعتبارسنجی کامل

```powershell
npm --prefix apps/api run typecheck
npm --prefix apps/api test
npm --prefix apps/api run build
```

تست‌های Integration به PostgreSQL محلی و `TEST_DATABASE_URL` مجزا نیاز دارند. مطمئن شو نام دیتابیس تست شامل `test` است.

## رفتار مورد انتظار

1. Runtime در حالت Development/Production فقط `AI_PROVIDER=gapgpt` را برای مدل واقعی می‌پذیرد.
2. `AI_PROVIDER=mock` فقط در تست مجاز است.
3. Providerهای حذف‌شده و متغیرهای آن‌ها دیگر در Schema یا قالب‌های ENV وجود ندارند.
4. درخواست‌های AI از همان Gateway، Usage Ledger، Circuit Breaker و Tool Authorization عبور می‌کنند.
5. API، Prisma Schema، Migrationها و Frontend بدون تغییر باقی می‌مانند.
