# راه‌اندازی Claude در NEXORA — Phase 6

در نسخه Phase 6، اتصال Anthropic از قبل در لایه Provider وجود دارد و همین Provider برای این بخش‌ها استفاده می‌شود:

- گفت‌وگوی دستیار
- Agent Center و Function Calling
- تولید خروجی ساختاریافته برای AI Planner
- تولید پیش‌نویس برنامه و اعتبارسنجی پاسخ مدل

این به‌روزرسانی مسیر راه‌اندازی Claude را کامل می‌کند، تنظیمات نمونه را اصلاح می‌کند و یک ابزار تشخیص سه‌مرحله‌ای به بک‌اند اضافه می‌کند.

## ۱. تنظیم فایل محیطی

فایل `apps/api/.env` را باز کن و این مقادیر را قرار بده:

```dotenv
AI_PROVIDER=anthropic
ANTHROPIC_API_KEY=کلید-واقعی-Claude
AI_MODEL=claude-sonnet-5-5
AI_TIMEOUT_MS=30000
```

شناسه `claude-sonnet-5-5` را بر اساس خروجی‌ای که حساب خودت از `GET /v1/models` برگردانده انتخاب کن. در خروجی آزمایشی تو این مدل با وضعیت `active` دیده شده است. اگر از حساب دیگری استفاده می‌کنی، شناسه فعال همان حساب را قرار بده.

اگر دیگر از Gemini استفاده نمی‌کنی، `GEMINI_API_KEY` لازم نیست؛ می‌توانی مقدار آن را خالی نگه داری. کلیدها را فقط در فایل `.env` بک‌اند بگذار، نه در `.env.local` فرانت‌اند و نه در Git.

## ۲. راه‌اندازی مجدد API

متغیرهای محیطی در زمان شروع سرور خوانده می‌شوند؛ پس API را متوقف و دوباره اجرا کن:

```powershell
cd apps\api
npm run dev
```

نیازی به migration دیتابیس یا نصب SDK جدید Anthropic نیست؛ Provider فعلی از `fetch` داخلی Node.js استفاده می‌کند.

## ۳. تست سه‌مرحله‌ای Claude

از پوشه `apps/api` اجرا کن:

```powershell
npm run ai:diagnose:anthropic
```

این اسکریپت سه درخواست کوچک به Messages API می‌فرستد:

1. **Basic message generation:** بررسی تولید متن ساده.
2. **Function calling:** بررسی فراخوانی اجباری یک ابزار آزمایشی، مشابه مسیر Agent Center.
3. **Structured output:** بررسی بازگشت داده مطابق JSON Schema، مشابه مسیر AI Planner.

هر سه درخواست مصرف API دارند و ممکن است هزینه اندکی از اعتبار حساب کم کنند. تست را فقط یک بار برای عیب‌یابی اولیه اجرا کن.

## ۴. نتیجه موفق

خروجی موفق باید شامل این سه خط باشد:

```text
[1/3] Basic message generation: OK
[2/3] Function calling: OK
[3/3] Structured output: OK
Anthropic text generation, Agent tool calling, and structured output all passed.
```

سپس در رابط NEXORA دو قابلیت زیر را جداگانه امتحان کن:

- AI Planner: یک درخواست برای ساخت برنامه از یک هدف با مهلت آینده ارسال کن.
- Agent Center: یک درخواست فقط-خواندنی مثل بررسی کارهای عقب‌افتاده بفرست. برای هر تغییر داده، تأیید کاربر همچنان لازم است.

## ۵. تفسیر خطاهای متداول

| خطا | بررسی پیشنهادی |
|---|---|
| HTTP 401 / `authentication_error` | کلید باطل، اشتباه یا منقضی است؛ کلید تازه بساز. |
| HTTP 403 / `permission_error` | دسترسی Workspace و مجوز API Key را در Claude Console بررسی کن. |
| HTTP 402 / `billing_error` | Usage/Billing و اعتبار قابل‌مصرف حساب را بررسی کن. |
| HTTP 429 / `rate_limit_error` | محدودیت مصرف یا تعداد درخواست‌ها فعال شده است. |
| مدل نامعتبر | شناسه مدل را عیناً از فهرست مدل‌های فعال حسابت کپی کن. |
| Network timeout | اتصال خروجی HTTPS به `api.anthropic.com` و تنظیمات شبکه را بررسی کن. |

موفق‌شدن `GET /v1/models` تنها ثابت می‌کند کلید برای خواندن فهرست مدل‌ها معتبر است؛ به‌تنهایی تضمین نمی‌کند که حساب برای تولید متن اعتبار یا مجوز لازم را دارد.

## ۶. امنیت

- کلید API را در پیام، اسکرین‌شات، سورس کنترل یا کد فرانت‌اند قرار نده.
- اگر کلید افشا شد، فوراً آن را Revoke کن و کلید جدید بساز.
- درخواست‌های تشخیصی و متن‌هایی که کاربر به مدل می‌فرستد ممکن است مشمول هزینه و شرایط نگهداری داده Anthropic باشند؛ اطلاعات محرمانه را ارسال نکن.

## ۷. فایل‌های تغییرکرده در این به‌روزرسانی

- `apps/api/scripts/diagnose-anthropic.ts` — تست سه‌مرحله‌ای اتصال واقعی Claude
- `apps/api/package.json` — فرمان `ai:diagnose:anthropic`
- `apps/api/.env.example` — نمایش هر دو provider و کلید Anthropic
- `apps/api/src/modules/ai/providers/anthropic.provider.ts` — استفاده از نسخه جاری مستندشده API (`2026-10-21`)
- `apps/api/tests/unit/anthropic-provider.test.ts` — تست هدر نسخه و چرخه tool-use/tool-result
- `docs/AI_SETUP_FA.md` و READMEها — راهنمای فارسی و انگلیسی

## وضعیت اعتبارسنجی این بسته

فایل‌های تغییرکرده از نظر نحوی بررسی شده‌اند و JSON مربوط به package نیز معتبر است. چون وابستگی‌های npm و PostgreSQL در محیط ساخت نصب/متصل نبودند، اجرای Vitest، Build کامل و درخواست واقعی به حساب Claude از این محیط انجام نشده است. تست واقعی Claude را باید روی سیستم خودت با فایل `.env` محلی اجرا کنی.
