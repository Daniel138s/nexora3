# NEXORA — راه‌اندازی Gemini با پراکسی محلی 10808

این تغییرات Gemini را به‌عنوان Provider مستقل نگه می‌دارند و پراکسی را فقط برای درخواست‌های خروجی Gemini اعمال می‌کنند. هیچ تغییری در PostgreSQL، CORS، یا ترافیک داخلی API انجام نمی‌شود.

## ۱. تنظیم کلید و پراکسی

در `apps/api/.env` این متغیرها را اضافه یا اصلاح کن:

```env
GEMINI_API_KEY=YOUR_REAL_GEMINI_API_KEY
GEMINI_MODEL=gemini-3.1-flash-lite
GEMINI_PROXY_URL=socks5://127.0.0.1:10808
```

در V2RayN معمولاً پورت 10808 مربوط به SOCKS5 است. اگر Listener پورت 10808 در برنامه تو از نوع HTTP CONNECT است، فقط scheme را عوض کن:

```env
GEMINI_PROXY_URL=http://127.0.0.1:10808
```

کد هر دو نوع را پشتیبانی می‌کند. پراکسی باید روی همان کامپیوتری در حال اجرا باشد که Backend NEXORA را اجرا می‌کند.

## ۲. انتخاب نحوه استفاده از Gemini

### حالت A — Gemini مدل اصلی باشد

```env
AI_PROVIDER=gemini
GEMINI_API_KEY=YOUR_REAL_GEMINI_API_KEY
GEMINI_MODEL=gemini-3.1-flash-lite
GEMINI_PROXY_URL=socks5://127.0.0.1:10808
```

در این حالت `AI_MODEL` نادیده گرفته می‌شود و شناسهٔ مدل Gemini همیشه از `GEMINI_MODEL` خوانده می‌شود.

### حالت B — GapGPT اصلی و Gemini جایگزین باشد

```env
AI_PROVIDER=gapgpt
AI_FALLBACK_PROVIDERS=gemini
GAPGPT_API_KEY=YOUR_GAPGPT_API_KEY
GAPGPT_MODEL=YOUR_GAPGPT_MODEL
GEMINI_API_KEY=YOUR_REAL_GEMINI_API_KEY
GEMINI_MODEL=gemini-3.1-flash-lite
GEMINI_PROXY_URL=socks5://127.0.0.1:10808
```

در این حالت GapGPT ابتدا استفاده می‌شود و Gemini فقط زمانی امتحان می‌شود که Provider اصلی خطای قابل‌بازیابی سمت سرویس مانند 429 یا 5xx بدهد. این تنظیم به معنی تقسیم تصادفی درخواست‌ها بین دو مدل نیست.

## ۳. تست اتصال و Tool Calling

در PowerShell:

```powershell
cd apps/api
npm run ai:diagnose
```

این فرمان از `GEMINI_MODEL` و `GEMINI_PROXY_URL` استفاده می‌کند و دو تست انجام می‌دهد: تولید متن ساده و Function Calling. دیگر لازم نیست برای اجرای تست، `AI_PROVIDER` را موقتاً روی Gemini بگذاری.

پس از موفقیت تست، API را Restart کن:

```powershell
npm run dev
```

اگر قبلاً API باز بوده، قبل از اجرا `Ctrl+C` بزن و سپس آن را دوباره بالا بیاور تا تنظیمات `.env` جدید خوانده شوند.

## نکات امنیتی

- API Key فقط در `apps/api/.env` قرار بگیرد؛ آن را در فرانت‌اند، Git یا فایل ZIP منتشرشده قرار نده.
- پراکسی فقط به Gemini وصل شده و تنظیم سراسری HTTP(S) برای کل Node process نیست.
- پراکسی محلی باید قابل‌اعتماد باشد؛ آن را فقط برای اتصال مجاز به سرویس خارجی خودت استفاده کن.
- فایل ZIP شامل `.env` واقعی یا کلید API نیست.
