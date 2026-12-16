# نصب و اجرای Phase 53 — Live Conversational Quality Benchmark

## نیازمندی‌ها

- Node.js نسخه `22.22.2` یا بالاتر (Node 24.18.0 کاربر مناسب است).
- وابستگی‌های API نصب شده باشند.
- برای Preflight، تنظیمات پایه محیط مطابق پروژه لازم است.
- برای اجرای زنده، Provider واقعی و API Key معتبر در `.env` تنظیم شده باشد.
- برای هزینه دلاری دقیق، نرخ Provider/Model در `AI_MODEL_PRICING_JSON` تنظیم شده باشد.

## ۱) نصب وابستگی‌ها

از ریشه پروژه:

```powershell
npm --prefix apps/api ci
npm --prefix apps/web ci
```

## ۲) اجرای Preflight بدون هزینه Provider

```powershell
npm --prefix apps/api run ai:benchmark:conversation
```

این دستور فقط Router، Tool Registry و پیوستگی مکالمه را بررسی می‌کند. هیچ درخواست Provider ارسال نمی‌شود.

## ۳) اجرای زنده Smoke

```powershell
npm --prefix apps/api run ai:benchmark:conversation -- --live --suite=smoke
```

## ۴) اجرای زنده Full

```powershell
npm --prefix apps/api run ai:benchmark:conversation -- --live --suite=full
```

## ایمنی

- هیچ Tool نوشتنی اجرا نمی‌شود.
- نتیجه ابزارهای Read از Fixture مصنوعی برمی‌گردد.
- دیتابیس تغییر نمی‌کند.
- Usage Ledger پایدار استفاده نمی‌شود و سهمیه روزانه کاربر اعمال نمی‌شود؛ گزارش فقط در حافظه همان فرایند نگه داشته می‌شود.
- حداکثر Provider Attempt برابر ۱۶ در Smoke و ۳۲ در Full است.
- درخواست‌های زنده ممکن است توسط Provider صورتحساب شوند.

## تست‌های آفلاین و پروژه

```powershell
npm --prefix apps/api run typecheck
npm --prefix apps/api test -- tests/unit/ai-conversation-quality-benchmark.test.ts tests/unit/ai-gateway.test.ts tests/unit/chat-context-router.test.ts tests/unit/dialogue-intelligence.test.ts
npm --prefix apps/api test
npm --prefix apps/api run build
npm --prefix apps/web run build
```

Migration جدیدی وجود ندارد.

## چه خروجی‌ای ارسال شود؟

خروجی JSON کامل دستور `--live --suite=smoke` را ارسال کنید. به‌خصوص این فیلدها مهم‌اند:

- `runtime`
- `quality`
- `usage`
- `cases[].actualTools`
- `cases[].failures`

کلید API، فایل `.env` یا محتوای محرمانه را ارسال نکنید.
