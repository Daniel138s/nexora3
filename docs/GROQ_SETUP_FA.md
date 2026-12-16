# راهنمای اتصال Groq به NEXORA

## مدل انتخاب‌شده

`openai/gpt-oss-120b`

این مدل برای درخواست‌های چندمرحله‌ای، استدلال، Function Calling و تولید خروجی ساختاریافته مناسب است. آداپتر NEXORA با API سازگار با OpenAI در Groq کار می‌کند و به‌دلیل محدودیت این مدل، فراخوانی موازی ابزارها را خاموش می‌کند؛ ابزارهای Agent در چند نوبت متوالی قابل اجرا هستند.

## ۱) تنظیم کلید

از [Groq Console](https://console.groq.com/keys) کلید بساز. سپس در فایل `apps/api/.env` این متغیرها را اضافه یا جایگزین کن:

```dotenv
AI_PROVIDER=groq
GROQ_API_KEY=کلید-واقعی-خودت
GROQ_BASE_URL=https://api.groq.com/openai/v1
AI_MODEL=openai/gpt-oss-120b
AI_TIMEOUT_MS=60000
```

کلید فقط در بک‌اند باشد؛ نه در `apps/web/.env.local`، نه در متغیرهای `NEXT_PUBLIC_*` و نه در Git.

مقادیر دیگر `.env` مانند `DATABASE_URL`، `JWT_ACCESS_SECRET` و تنظیمات Push را حذف نکن.

## ۲) نصب وابستگی‌ها و بررسی

در PowerShell:

```powershell
cd C:\Users\hp\Desktop\chat-nexora\nexora\apps\api
npm install
npm run ai:diagnose:groq
```

تست تشخیصی سه درخواست به API می‌فرستد:

1. تولید متن ساده
2. Function Calling
3. خروجی ساختاریافته با ابزار اجباری

هر سه مورد باید `OK` شوند. این تست ممکن است از سهمیه یا اعتبار حسابت استفاده کند. کلید در خروجی چاپ نمی‌شود.

## ۳) اجرای NEXORA

ترمینال API:

```powershell
cd C:\Users\hp\Desktop\chat-nexora\nexora\apps\api
npm run dev
```

ترمینال وب:

```powershell
cd C:\Users\hp\Desktop\chat-nexora\nexora\apps\web
npx next dev -H 0.0.0.0
```

## ۴) فایل‌های تغییرکرده

- `apps/api/src/modules/ai/providers/groq.provider.ts` — ارتباط HTTP، پاسخ‌های متن و ابزار، timeout و نگاشت خطاها
- `apps/api/src/modules/ai/providers/index.ts` — انتخاب Groq از طریق `AI_PROVIDER`
- `apps/api/src/config/env.ts` — اعتبارسنجی متغیرهای Groq و مدل پیش‌فرض
- `apps/api/scripts/diagnose-groq.ts` — تست اتصال و قابلیت‌های مورد نیاز NEXORA
- `apps/api/tests/unit/groq-provider.test.ts` — تست‌های واحد آداپتر
- `apps/api/tests/unit/env.test.ts` — تست اعتبارسنجی تنظیمات
- `apps/api/package.json` — فرمان `ai:diagnose:groq`
- `apps/api/.env.example` و `apps/api/README.md`
- `docs/AI_SETUP_FA.md`
- `apps/web/next.config.ts` — مجازکردن IP شبکه محلی اعلام‌شده برای توسعه روی گوشی

## ۵) نکات هزینه و محدودیت

طبق صفحه مدل Groq در زمان آماده‌سازی این نسخه، نرخ اعلام‌شده برای هر یک میلیون توکن ورودی ۰٫۱۵ دلار و خروجی ۰٫۶۰ دلار است. قیمت‌ها و سهمیه‌ها ممکن است تغییر کنند. سقف دقیق درخواست و توکن را در بخش Limits کنسول خودت بررسی کن.

مستندات رسمی:

- [GPT-OSS 120B و قیمت](https://console.groq.com/docs/model/openai/gpt-oss-120b)
- [Tool Use](https://console.groq.com/docs/tool-use/overview)
- [Rate Limits](https://console.groq.com/docs/rate-limits)
