# راهنمای رفع خطاهای اجرای محلی NEXORA

## ۱) Next.js می‌گوید پورت ۳۰۰۰ در حال استفاده است

اگر پیام می‌گوید PID مشخصی برای همین پوشهٔ `apps/web` سرور Next اجرا می‌کند، در ترمینال همان سرور `Ctrl+C` بزن. اگر ترمینال قبلی در دسترس نیست، ابتدا مطمئن شو PID مربوط به سرور قدیمی NEXORA است و سپس:

```powershell
taskkill /PID 16708 /F
```

عدد `16708` فقط نمونه است؛ PID را از پیام خطای فعلی خودت بردار. یک سرور Next را دوبار اجرا نکن. پس از اطمینان از توقف فرایند قبلی، از `apps/web` فقط یک بار `npm run dev` را اجرا کن. فایل lock داخل `.next` را فقط وقتی پاک کن که مطمئن شده‌ای هیچ سرور Next متعلق به این پروژه در حال اجرا نیست.

## ۲) `ECONNREFUSED localhost:4000`

این خطا یعنی Next نمی‌تواند در آن لحظه به API وصل شود؛ معمولاً Backend هنوز اجرا نشده یا روی پورت دیگری اجراست. ابتدا API را در ترمینال اول بالا بیاور و صبر کن پیام `NEXORA API running on http://localhost:4000/api/v1` را ببینی؛ سپس در ترمینال دوم Frontend را اجرا کن. پیام‌های `304 Not Modified` پاسخ‌های HTTP عادی‌اند و به‌خودی‌خود خطا نیستند. پاسخ `409` هنگام ثبت‌نام می‌تواند به معنی تکراری بودن ایمیل باشد؛ متن پاسخ API را بررسی کن.

## ۳) Gemini خطای HTML با status `403` می‌دهد

شناسهٔ مدل باید در حساب و API فعال باشد؛ مقدار نمونهٔ این نسخه `gemini-3.1-flash-lite` است و می‌توانی آن را در `GEMINI_MODEL` تغییر بدهی. پاسخ HTML با عبارت `Your client does not have permission to get URL` با خطای استاندارد JSON API یکسان نیست؛ ممکن است به شبکه/IP مبدأ، محدودیت پروژه، دسترسی API یا eligibility مربوط باشد.

اول `apps/api/.env` را بررسی کن (کلید را چاپ یا ارسال نکن):

```env
AI_PROVIDER=gemini
GEMINI_API_KEY=کلید-واقعی-بدون-نقل-قول
GEMINI_MODEL=gemini-3.1-flash-lite
GEMINI_PROXY_URL=socks5://127.0.0.1:10808
```

سپس از پوشهٔ `apps/api` اجرا کن:

```powershell
npm run ai:diagnose
```

اگر پراکسی محلی‌ات HTTP CONNECT است، به‌جای `socks5://` از `http://127.0.0.1:10808` استفاده کن. اگر همان 403 رخ داد، کلید و پروژه را در Google AI Studio بررسی کن و با همان کلید، از یک شبکهٔ قابل‌اعتماد دیگر (مثلاً هات‌اسپات موبایل) تست کن. اگر روی شبکهٔ دیگر کار کرد، موضوع احتمالاً به شبکه یا IP قبلی مربوط است؛ در غیر این صورت وضعیت دسترسی پروژه، محدودیت‌های API و billing/eligibility را در AI Studio بررسی کن و در صورت نیاز از پشتیبانی رسمی Google کمک بگیر. کلید را در فرانت‌اند، GitHub یا چت قرار نده. ایجاد کلیدهای متعدد در همان پروژه لزوماً محدودیت سطح پروژه یا شبکه را رفع نمی‌کند.

## ۴) React: `useEffect must not return anything besides a function`

تابع callback در `useEffect` نباید async باشد و نباید مقدار دیگری برگرداند. در کامپوننت چت، effect اسکرول به شکل block body نوشته شده تا خروجی `scrollIntoView` به‌عنوان cleanup تفسیر نشود. اگر بعد از جایگزین‌کردن فایل‌ها هنوز خطا را می‌بینی، مطمئن شو برنامه از همین نسخهٔ سورس اجرا می‌شود و سرور Next را کامل Restart کن. سپس `npm run typecheck` و `npm run test:smoke` را در `apps/web` اجرا کن.


## خطای اتصال Claude

اگر `GET /v1/models` موفق است، اما NEXORA نمی‌تواند متن تولید کند، این دو نتیجه را یکی فرض نکن؛ تولید متن ممکن است به اعتبار/Billing یا مجوز جداگانه نیاز داشته باشد.

در `apps/api/.env` بررسی کن:

```dotenv
AI_PROVIDER=anthropic
ANTHROPIC_API_KEY=کلید-واقعی
AI_MODEL=claude-sonnet-5-5
```

سپس بک‌اند را Restart کن و اجرا کن:

```powershell
npm run ai:diagnose:anthropic
```

این فرمان سه مسیر تولید متن، Function Calling و Structured Output را بررسی می‌کند و سه درخواست کوچک به API می‌فرستد.

اگر خطای Billing یا Permission گرفت، وضعیت Workspace و Usage/Billing را در Claude Console بررسی کن. هرگز API Key را در خروجی یا پیام پشتیبانی منتشر نکن.
