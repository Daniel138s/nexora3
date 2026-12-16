# نصب و اجرای NEXORA v18.31.1 — Phase 53.1

## قبل از نصب

1. از پروژه و دیتابیس فعلی Backup بگیر.
2. ZIP را در یک پوشه جدید استخراج کن؛ روی پوشه پروژه قبلی Extract نکن.
3. فایل `.env` محلی را به پوشه جدید منتقل کن. هیچ Secret را برای بررسی ارسال نکن.
4. Node.js نسخه `22.22.2` یا بالاتر لازم است؛ Node 24.18.0 مناسب است.

## نصب وابستگی‌ها

از ریشه پروژه:

```powershell
npm --prefix apps/api ci
npm --prefix apps/web ci
```

## Typecheck و تست‌های هدفمند

```powershell
npm --prefix apps/api run typecheck

npm --prefix apps/api test -- tests/unit/task-assignee-resolution.test.ts tests/unit/ai-conversation-quality-benchmark.test.ts tests/unit/chat-context-router.test.ts tests/unit/chat-prefetch.test.ts tests/unit/chat-action-planner.test.ts tests/unit/ai-tools.test.ts

npm --prefix apps/api test -- tests/integration/ai.test.ts
```

## تست کامل و Build

```powershell
npm --prefix apps/api test
npm --prefix apps/api run build
npm --prefix apps/web run build
```

Migration جدیدی وجود ندارد.

## اجرای Benchmark

ابتدا Preflight آفلاین و بدون تماس Provider:

```powershell
npm --prefix apps/api run ai:benchmark:conversation
```

سپس Live Smoke:

```powershell
npm --prefix apps/api run ai:benchmark:conversation -- --live --suite=smoke
```

Live Smoke ممکن است هزینه Provider داشته باشد. ابزارهای Write فقط مشاهده می‌شوند و هرگز اجرا نمی‌شوند؛ نتیجه ابزارهای Read از Fixture مصنوعی می‌آید؛ هیچ دیتابیسی تغییر نمی‌کند و Usage Ledger پایدار یا سهمیه روزانه کاربر استفاده نمی‌شود.

## خروجی موردنیاز برای بررسی

خروجی کامل Typecheck، تست‌های هدفمند، تست Integration و JSON دستور Live Smoke را ارسال کن. در JSON به این فیلدها توجه می‌کنیم:

- `quality.providerCases` و `quality.providerPassed`
- `quality.deterministicGuardCases` و `quality.deterministicGuardPassed`
- `quality.serverNormalizedCases` و `quality.serverNormalizedFields`
- `cases[].actualTools`
- `cases[].normalizedFields`
- `cases[].failures`
- `usage.inputTokens`، `usage.outputTokens`، `usage.p50DurationMs` و `usage.p95DurationMs`

اگر `costUsd` برابر `null` بود، به معنی رایگان بودن نیست؛ باید قیمت دقیق مدل در تنظیمات قیمت‌گذاری ثبت شود.
