# Phase 54.1 — Benchmark & Routing Hardening

## 1. هدف

این مرحله مشکلات کشف‌شده در اجرای v18.32.0 را بدون تغییر مدل پیش‌فرض یا کاهش ایمنی عملیات اصلاح می‌کند:

- پاسخ قطعی باید با زبان پیام فعلی کاربر هماهنگ باشد.
- نام کوتاه، عنوان و پاسخ عددی نباید به‌اشتباه تغییر زبان تلقی شوند.
- انتخاب مدل هر پروفایل باید قابل مشاهده باشد.
- هزینه هر مدل فقط با تعرفه واقعی و دقیق گزارش شود.
- پیکربندی محیطی کل مخزن باید در یک فایل نمونه واحد قابل فهم باشد.

## 2. زبان مکالمه

`resolveChatLocale` زبان پیام آخر کاربر را در صورت وجود شواهد روشن تشخیص می‌دهد. اگر پیام فقط نام، عنوان کوتاه یا ساعت باشد، زبان پاسخ قبلی دستیار را حفظ می‌کند. در نهایت Locale ذخیره‌شده کاربر fallback است.

این تصمیم فقط برای همان نوبت مکالمه استفاده می‌شود و مقدار Locale ذخیره‌شده حساب کاربر را تغییر نمی‌دهد. Prompt، پاسخ‌های قطعی و فرمت تاریخ/زمان در همان نوبت از Locale مکالمه استفاده می‌کنند.

## 3. قیمت‌گذاری و پروفایل‌ها

برای مشاهده مدل‌های فعال و وضعیت قیمت:

```powershell
npm --prefix apps/api run ai:pricing:check
```

برای شکست دادن فرمان در صورت وجود مدل بدون قیمت:

```powershell
npm --prefix apps/api run ai:pricing:check -- --strict
```

خروجی شامل زنجیره Provider هر سه پروفایل، Model ID واقعی، منبع قیمت و فهرست مدل‌های بدون قیمت است. هیچ تماس Provider و هیچ عملیات دیتابیسی انجام نمی‌شود.

قیمت را از صورتحساب/صفحه رسمی Provider به USD به‌ازای یک میلیون توکن ورودی و خروجی دریافت و در `AI_MODEL_PRICING_JSON` ثبت کنید. قالب:

```env
AI_MODEL_PRICING_JSON='{"provider:model-id":{"inputUsdPerMillionTokens":1.0,"outputUsdPerMillionTokens":2.0}}'
```

اعداد بالا صرفاً نمونه قالب‌اند و تعرفه هیچ Provider یا مدلی نیستند. مقدار `0` را به‌عنوان نرخ رایگان وارد نکنید مگر اینکه واقعاً هزینه Provider صفر باشد. نرخ تعریف‌نشده باید همچنان `null` گزارش شود.

پروفایل‌ها تا زمان تنظیم صریح `AI_CHAT_FAST_MODEL`، `AI_CHAT_BALANCED_MODEL` و `AI_CHAT_REASONING_MODEL` از مدل Primary استفاده می‌کنند. فعال‌کردن مدل ارزان‌تر باید پس از تأیید Model ID و تنظیم تعرفه انجام شود و سپس با همان Benchmark نسخه قبلی مقایسه گردد.

## 4. فایل محیطی واحد

فایل مرجع در ریشه مخزن است: `.env.example`.

Local development:

```powershell
Copy-Item .env.example apps/api/.env
notepad apps/api/.env
```

Production:

```powershell
Copy-Item .env.example apps/api/.env.production
notepad apps/api/.env.production
```

برای Web در توسعه محلی، `API_ORIGIN` به‌صورت پیش‌فرض `http://localhost:4000` است و نیازی به فایل env جداگانه ندارد. اگر API روی آدرس دیگری است، فقط `API_ORIGIN` را در `apps/web/.env.local` قرار دهید؛ هرگز کل فایل بک‌اند یا کلید Providerها را به Web کپی نکنید.

`TEST_DATABASE_URL` باید به دیتابیس مجزا با نام شامل `test` اشاره کند؛ تست‌های Integration داده‌های آن را پاک می‌کنند.

## 5. تست‌ها

```powershell
npm --prefix apps/api test -- tests/unit/chat-language.test.ts tests/unit/env.test.ts tests/unit/ai-model-pricing.test.ts tests/integration/ai.test.ts
npm --prefix apps/api run typecheck
npm --prefix apps/api test
npm --prefix apps/api run build
npm --prefix apps/web run build
```

این مرحله Migration دیتابیس ندارد و هیچ‌یک از عملیات نوشتنی AI را خودکار اجرا نمی‌کند.
