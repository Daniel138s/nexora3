# مرکز هوش مصنوعی مرکزی NEXORA

## معماری

تمام درخواست‌های مدل باید از `AiGateway` عبور کنند. سرویس‌های محصول مانند Chat، Planner و Agent نباید Provider را مستقیماً import یا فراخوانی کنند.

- `provider.ts`: قرارداد مستقل از Vendor برای مکالمه و خروجی ساختاریافته
- `providers/index.ts`: ساخت Provider اصلی و زنجیره Fallback
- `gateway.ts`: ورودی واحد، محدودیت Context و Token، صف هم‌زمانی، ثبت مصرف و Failover
- `providers/*.provider.ts`: Adapterهای اختصاصی GapGPT، Gemini، Anthropic، Groq و OrcaRouter

## تنظیم فعلی

در `apps/api/.env`:

```env
AI_PROVIDER=gapgpt
GAPGPT_API_KEY=YOUR_GAPGPT_API_KEY
GAPGPT_BASE_URL=https://api.gapgpt.app/v1
GAPGPT_MODEL=gpt-5.6-terra
AI_FALLBACK_PROVIDERS=
```

قالب محلی پروژه عمداً GapGPT را به‌عنوان Provider اصلی انتخاب می‌کند و Fallback را خالی می‌گذارد. بنابراین در صورت خطای GapGPT، درخواست به Provider دیگری منتقل نمی‌شود و خطای سرویس به‌صورت کنترل‌شده به کاربر برمی‌گردد.

## Providerهای قابل پیکربندی

لایه Adapter مستقل حفظ شده است و در صورت تصمیم صریح مدیر Deployment می‌توان Providerهای ابری پشتیبانی‌شده را تنظیم کرد:

- `GAPGPT_MODEL`
- `GEMINI_MODEL`
- `ANTHROPIC_MODEL`
- `GROQ_MODEL`
- `ORCAROUTER_MODEL`

برای استفاده از هر Provider غیر از GapGPT باید `AI_PROVIDER` و کلید API متناظر آن را آگاهانه تنظیم کنید. این کار نباید با تغییر خودکار یا پنهان انجام شود.

## رفتار Failover

- `AI_FALLBACK_PROVIDERS` به‌صورت پیش‌فرض خالی است.
- فقط Providerهایی که صریحاً در این متغیر فهرست شوند، در زنجیره Fallback قرار می‌گیرند.
- خطاهای 429 و خطاهای 5xx در سطح Provider می‌توانند باعث امتحان Provider بعدی شوند.
- خطاهای اعتبارسنجی درخواست مانند 400 و محدودیت Context مانند 413 باعث Failover نمی‌شوند.
- در ثبت مصرف، Provider و مدل واقعیِ پاسخ‌دهنده ذخیره می‌شوند.
- `GET /api/v1/ai/runtime` برای کاربر احرازشده، Provider اصلی، مدل و نام Fallbackهای فعال را بدون افشای کلیدها نشان می‌دهد.

## نکته عملیاتی و حریم خصوصی

Fallback جایگزین ظرفیت و مدل مناسب نیست. فعال‌کردن هر Provider ابری به‌عنوان Fallback یعنی محتوای همان درخواست ممکن است برای آن سرویس ارسال شود. پیش از فعال‌سازی باید سیاست داده، اطلاع‌رسانی و رضایت متناسب با محصول برقرار باشد. در بسته فعلی هیچ مدل محلی یا Fallback از پیش فعال‌شده‌ای وجود ندارد.
