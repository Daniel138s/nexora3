# NEXORA v18.29.1 — AI Correlation & Test Repair

این Patch بر اساس خروجی واقعی کاربر از اجرای v18.29 تهیه شده است.

## اصلاحات

1. **رفع TypeScript و تست retention**
   - فیلد اجباری `gatewayRequestId` به Fixtureهای قدیمی `AiUsageEvent` اضافه شد.
   - برای هر رکورد آزمایشی، Gateway Request ID مستقل در نظر گرفته شد.
   - علت دو خطای TypeScript و تنها تست شکست‌خورده `ai.test.ts` برطرف شد.

2. **Regression test برای Conversation Turn**
   - تست مکالمه پایدار اکنون بررسی می‌کند که تمام Provider Eventهای چت دارای `gatewayRequestId` و `conversationTurnId` باشند.
   - دو پیام کاربر در یک Conversation باید دو Turn ID مستقل داشته باشند.
   - تست structured understanding نیز وجود `conversationTurnId` را بررسی می‌کند.

3. **Regression test برای Failover**
   - تلاش Primary و Fallback باید `gatewayRequestId` مشترک داشته باشند.
   - `attemptNumber` برای تلاش اول و دوم به‌ترتیب 1 و 2 است.
   - `conversationTurnId` در تمام تلاش‌های یک Turn حفظ می‌شود.

4. **راهنمایی بهتر در Baseline**
   - اگر در بازه گزارش هیچ رویداد دارای Conversation Turn ID وجود نداشته باشد، گزارش توضیح می‌دهد که باید بعد از Deploy یک پیام جدید در AI Chat ارسال و Baseline دوباره اجرا شود.
   - رویدادهای تاریخی به‌صورت مصنوعی به Turnهای جدید متصل نمی‌شوند.

5. **نسخه**
   - نسخه AI به `18.29.1` ارتقا یافت.
   - نسخه فرانت‌اند بدون تغییر باقی مانده است.

## تفسیر گزارش Baseline کاربر

گزارش ارسالی نشان داد:
- 81 Provider attempt در بازه 30 روزه.
- 73 موفق و 8 ناموفق.
- پوشش Usage دقیق Provider برابر 90.12%.
- 0 رویداد دارای Conversation Turn ID در داده‌های فعلی.
- 0% فراخوانی قیمت‌گذاری‌شده؛ بنابراین هزینه دلاری فعلاً قابل استناد نیست.
- Provider chain فعلی فقط GapGPT را دارد و Fallback Provider پیکربندی نشده است.

صفر بودن Conversation Correlation در این گزارش به‌تنهایی اثبات خرابی کد نیست؛ رکوردهای قدیمی پیش از Deploy این قابلیت، عمداً Backfill نمی‌شوند. پس از Deploy این Patch، یک مکالمه جدید اجرا و Baseline دوباره تولید شود.

## دستورات اعتبارسنجی

از ریشه پروژه در PowerShell:

```powershell
npm --prefix apps/api run typecheck
npm --prefix apps/api test -- tests/integration/ai.test.ts tests/unit/ai-gateway.test.ts
npm --prefix apps/api test
npm --prefix apps/api run build
```

Migration جدیدی وجود ندارد. Migration نسخه v18.29 قبلاً اعمال شده است.

پس از Deploy، یک پیام جدید از طریق AI Chat ارسال شود و سپس:

```powershell
npm --prefix apps/api run ai:baseline -- --days 30
```

## وضعیت اعتبارسنجی این Patch

در محیط بسته‌بندی، Node.js نسخه 22.16.0 در دسترس است، درحالی‌که پروژه Node `>=22.22.2` می‌خواهد و وابستگی‌های پروژه در محیط بسته‌بندی نصب نشده‌اند. بنابراین Full Typecheck، Vitest و PostgreSQL Integration Test در این محیط ادعا نمی‌شوند. کاربر از Node 24.18.0 استفاده می‌کند که از حداقل نسخه پروژه بالاتر است.

هشدارهای npm audit و deprecation مربوط به pg در خروجی کاربر، جدا از خطای Fixture هستند و این Patch آن‌ها را با `npm audit fix` یا تغییر رفتار دیتابیس به‌صورت خودکار دستکاری نمی‌کند.
