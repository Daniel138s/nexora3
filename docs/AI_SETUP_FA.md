# راه‌اندازی هوش مصنوعی رایگان در NEXORA

اتصال Google Gemini در AI Hub پروژه به‌صورت Provider مستقل پیاده‌سازی شده است. در این نسخه انتخاب مدل Gemini از `GEMINI_MODEL` انجام می‌شود و امکان عبور اختصاصی درخواست‌های Gemini از پراکسی محلی SOCKS5 یا HTTP روی پورت 10808 اضافه شده است.

## ۱. گرفتن API Key

1. وارد [Google AI Studio](https://aistudio.google.com/apikey) شو.
2. یک API Key بساز و کپی کن.
3. کلید را در فرانت‌اند یا داخل Git قرار نده؛ فقط در فایل `.env` بک‌اند استفاده کن.

## ۲. تنظیم بک‌اند در PowerShell

از پوشهٔ پروژه اجرا کن:

```powershell
Copy-Item .env.example apps/api/.env
cd apps\api
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

مقدار تصادفی‌ای را که دستور بالا چاپ می‌کند، داخل `JWT_ACCESS_SECRET` فایل `apps/api/.env` قرار بده. سپس همین فایل را باز کن و این مقادیر را تنظیم کن:

```dotenv
AI_PROVIDER=gemini
GEMINI_API_KEY=کلید-واقعی-خودت
GEMINI_MODEL=gemini-3.1-flash-lite
GEMINI_PROXY_URL=socks5://127.0.0.1:10808
```

`DATABASE_URL` و `TEST_DATABASE_URL` را مطابق PostgreSQL محلی خودت نگه دار. دیتابیس را اجرا کن و بعد:

```powershell
npm install
npx prisma migrate deploy
npx prisma generate
npm run dev
```

در لاگ شروع بک‌اند باید `aiProvider: "gemini"` را ببینی. `GEMINI_PROXY_URL` فقط روی ارتباط Gemini اثر می‌گذارد. اگر پورت 10808 در کلاینت پراکسی‌ات HTTP CONNECT است، مقدار را به `http://127.0.0.1:10808` تغییر بده؛ اگر می‌خواهی بدون پراکسی متصل شوی، این متغیر را خالی بگذار. اگر `GEMINI_API_KEY` خالی باشد، بک‌اند عمداً با پیام خطای تنظیمات بالا نمی‌آید؛ این رفتار برای جلوگیری از برگشت خاموش به Mock است.

## ۳. اجرای فرانت‌اند و تست واقعی

در ترمینال جدید و از ریشهٔ پروژه:

```powershell
cd apps\web
npm install
npm run dev
```

برای حالت محلی پیش‌فرض به `.env.local` نیاز نیست. اگر آدرس API را تغییر داده‌ای، فقط `API_ORIGIN` را در `apps/web/.env.local` قرار بده؛ کلید Providerها را هرگز به Web کپی نکن.

به [http://localhost:3000](http://localhost:3000) برو، حساب بساز یا وارد شو و از **AI Planner** یا **Agent Center** یک درخواست واقعی بفرست. برای تست اولیه می‌توانی از برنامه‌ریز بخواهی برای یک هدف با مهلت آینده برنامه بسازد، یا در چت بپرسی: `Review my workload and suggest next steps`.

عملیات تغییردهندهٔ اطلاعات از طریق AI بدون تأیید صریح کاربر اجرا نمی‌شوند؛ پیشنهاد را در رابط کاربری بررسی کن و فقط در صورت درست‌بودن تأیید کن.

## نکتهٔ رایگان‌بودن و حریم خصوصی

Gemini API سهمیهٔ رایگان محدود دارد و سقف استفاده به پروژه و حساب بستگی دارد. طبق شرایط فعلی Google، محتوای ارسال‌شده در Tier رایگان ممکن است برای بهبود محصولات Google استفاده شود؛ اطلاعات محرمانه، رمزها، کلیدها یا داده‌های حساس را در درخواست‌های مدل قرار نده. جزئیات را در [صفحهٔ رسمی قیمت‌گذاری Gemini API](https://ai.google.dev/gemini-api/docs/pricing) بررسی کن.

Provider نوع Mock فقط در محیط تست (`NODE_ENV=test`) فعال است و برای اجرای توسعه یا Production پذیرفته نمی‌شود. در بسته فعلی، قالب اجرای محلی API روی GapGPT تنظیم شده و هیچ Provider محلی یا Fallback خودکاری فعال نیست. پاسخ‌های Mock دادهٔ آزمایشی‌اند و اتصال واقعی به مدل محسوب نمی‌شوند.

## عیب‌یابی اتصال Gemini

از پوشهٔ `apps/api` این فرمان را اجرا کن:

```powershell
npm run ai:diagnose
```

این تست از `GEMINI_MODEL` و در صورت تنظیم از `GEMINI_PROXY_URL` استفاده می‌کند؛ نیازی نیست Provider اصلی را موقتاً تغییر بدهی. ابتدا تولید متن ساده و بعد function calling را بررسی می‌کند. کلید API را چاپ نمی‌کند. اگر تست ناموفق بود، فقط خروجی خطا شامل `status`, `code`, و `message` را ارسال کن؛ هرگز محتوای `.env` یا خود کلید را نفرست. در زمان اجرای Agent نیز حالا لاگ سرور پیام واقعی خطای Gemini را با فیلدهای `providerMessage`, `status`, و `providerCode` ثبت می‌کند.



## ۴. استفاده از Claude به‌جای Gemini

اتصال Anthropic در لایه Provider پروژه پیاده‌سازی شده است؛ برای جابه‌جایی، کد برنامه لازم نیست تغییر کند.

۱. از [Claude Console](https://platform.claude.com/settings/keys) یک API Key بساز.
۲. در `apps/api/.env` این مقادیر را تنظیم کن. مدل باید از فهرست مدل‌های حساب خودت انتخاب شود:

```dotenv
AI_PROVIDER=anthropic
ANTHROPIC_API_KEY=کلید-واقعی-خودت
AI_MODEL=claude-sonnet-5-5
AI_TIMEOUT_MS=30000
```

`claude-sonnet-5-5` را فقط زمانی استفاده کن که در خروجی `/v1/models` برای حساب خودت با lifecycle برابر `active` نمایش داده شده باشد. اگر مدل دیگری در فهرست حسابت فعال است، شناسهٔ دقیق همان مدل را قرار بده.

۳. سرور API را متوقف و دوباره اجرا کن تا متغیرهای محیطی دوباره خوانده شوند.
۴. از پوشهٔ `apps/api` تست کامل Claude را اجرا کن:

```powershell
npm run ai:diagnose:anthropic
```

این تست سه درخواست کوچک و مصرف‌کنندهٔ اعتبار می‌فرستد: تولید متن، فراخوانی اجباری ابزار و خروجی ساختاریافته. برای اطمینان از مسیرهای AI Planner و Agent Center، هر سه مرحله باید موفق شوند.

### تفسیر خطاهای متداول Claude

- `authentication_error` یا HTTP 401: کلید نامعتبر، منقضی یا باطل شده است.
- `permission_error` یا HTTP 403: دسترسی Workspace یا مجوز API را در Claude Console بررسی کن.
- `billing_error` یا HTTP 402: اعتبار مصرفی یا Billing حساب را بررسی کن. موفق‌شدن `GET /v1/models` به‌تنهایی به معنی فعال‌بودن اعتبار تولید متن نیست.
- `rate_limit_error` یا HTTP 429: سقف درخواست/مصرف را رد کرده‌ای؛ بعداً دوباره امتحان کن.
- خطای مدل: شناسهٔ مدل را عیناً از فهرست مدل‌های فعال حساب کپی کن.

کلید API را در فرانت‌اند، Git یا پیام‌های پشتیبانی قرار نده. اگر کلید جایی منتشر شد، آن را revoke و کلید جدید بساز.

## ۵. نکته درباره هزینه و حساب آزمایشی

ساخت API Key لزوماً به معنی داشتن اعتبار مصرفی نیست. ابتدا یک تست کوچک اجرا کن و وضعیت Usage/Billing را در Console بررسی کن. درخواست تشخیصی Claude سه فراخوانی کوتاه انجام می‌دهد و در صورت داشتن اعتبار می‌تواند هزینهٔ اندکی داشته باشد.


## ۶. استفاده از OrcaRouter و مدل‌های رایگان

OrcaRouter از API سازگار با OpenAI استفاده می‌کند. راهنمای کامل فارسی، شناسه مدل‌های رایگان و عیب‌یابی در `docs/ORCAROUTER_SETUP_FA.md` قرار دارد.

تنظیم نمونه در `apps/api/.env`:

```dotenv
AI_PROVIDER=orcarouter
ORCAROUTER_API_KEY=کلید-واقعی-خودت
ORCAROUTER_BASE_URL=https://api.orcarouter.ai/v1
AI_MODEL=deepseek/deepseek-v4-flash-free
AI_TIMEOUT_MS=60000
```

پس از ذخیره و نصب وابستگی‌ها، از پوشه `apps/api` تست کن:

```powershell
npm run ai:diagnose:orcarouter
```

این فرمان تولید متن، Function Calling و Structured Output را بررسی می‌کند. درخواست‌ها ممکن است محدودیت نرخ رایگان را مصرف کنند. شناسه مدل و وضعیت قیمت را همیشه از کارت جاری OrcaRouter تأیید کن.


## ۷. اتصال Groq (پیشنهاد فعلی NEXORA)

برای اتصال چت، AI Planner و Agent Center به Groq:

۱. از [Groq Console](https://console.groq.com/keys) یک API Key بساز. کلید را فقط در بک‌اند و فایل `apps/api/.env` قرار بده؛ آن را داخل فرانت‌اند، Git یا پیام‌ها نگذار.

۲. این متغیرها را در `apps/api/.env` تنظیم کن (مقادیر مربوط به دیتابیس، JWT و Push را نگه دار):

```dotenv
AI_PROVIDER=groq
GROQ_API_KEY=کلید-واقعی-خودت
GROQ_BASE_URL=https://api.groq.com/openai/v1
AI_MODEL=openai/gpt-oss-120b
AI_TIMEOUT_MS=60000
```

۳. از پوشه `apps/api` تست اتصال را اجرا کن:

```powershell
npm run ai:diagnose:groq
```

این تست سه مسیر را بررسی می‌کند: تولید متن، Function Calling و خروجی ساختاریافته. تست تشخیصی چند درخواست واقعی به API می‌فرستد و ممکن است از سهمیه حساب استفاده کند. کلید را چاپ نمی‌کند.

۴. اگر هر سه مرحله `OK` شدند، بک‌اند را متوقف و دوباره اجرا کن:

```powershell
npm run dev
```

شناسه پیشنهادی مدل `openai/gpt-oss-120b` است. این مدل در مستندات Groq از Tool Use و Structured Outputs پشتیبانی می‌کند؛ برای این مدل فراخوانی موازی ابزارها غیرفعال شده و NEXORA ابزارها را در نوبت‌های جداگانه اجرا می‌کند. تعرفه فعلی اعلام‌شده در صفحه مدل، به‌ازای هر یک میلیون توکن ورودی ۰٫۱۵ دلار و خروجی ۰٫۶۰ دلار است؛ استفاده واقعی به تعداد توکن‌ها و میزان reasoning بستگی دارد. محدودیت‌های حساب هم ممکن است متفاوت یا متغیر باشند؛ قیمت و سهمیه جاری را در صفحه مدل و Rate Limits کنسول Groq بررسی کن.

- [صفحه مدل GPT-OSS 120B و قیمت](https://console.groq.com/docs/model/openai/gpt-oss-120b)
- [محدودیت‌های نرخ Groq](https://console.groq.com/docs/rate-limits)
- [Tool Use در Groq](https://console.groq.com/docs/tool-use/overview)

اگر خطای ۴۰۱ یا ۴۰۳ دیدی، API Key و دسترسی مدل را بررسی کن. خطای ۴۲۹ معمولاً به محدودیت درخواست/توکن حساب مربوط است؛ مقدار `retry-after` و بخش Limits را بررسی کن. کلید را در چت نفرست؛ فقط متن خطا بدون اسرار را ارسال کن.
