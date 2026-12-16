# NEXORA v18.57.3 — Phase 57.1.3: Remove Local AI Provider

این نسخه پس از سبزشدن تست‌های v18.57.2 روی سیستم توسعه، قابلیت Local AI مبتنی بر Ollama را از Runtime و بسته توزیع جاری حذف می‌کند تا مسیر اجرایی محصول روی Provider اصلی GapGPT متمرکز بماند.

## تغییرات اصلی

- Adapter محلی از `apps/api/src/modules/ai/providers` حذف شد.
- متغیرهای محیطی اختصاصی مدل محلی از Schema و هر دو فایل `.env.example` حذف شدند.
- انتخاب Provider محلی از `AI_PROVIDER` و فهرست مجاز `AI_FALLBACK_PROVIDERS` حذف شد.
- کلیدهای قیمت‌گذاری مربوط به Provider حذف‌شده دیگر در Schema پذیرفته نمی‌شوند.
- اسکریپت تشخیص اتصال محلی و دستور npm مربوط به آن حذف شدند.
- تست اختصاصی Adapter محلی حذف شد؛ تست ENV اکنون صریحاً ردشدن Provider بازنشسته را در حالت Primary و Fallback بررسی می‌کند.
- راهنمای فعال راه‌اندازی مدل محلی حذف شد و یادداشت Phase 19 فقط به‌صورت آرشیو تاریخی باقی ماند.
- راهنماهای جاری AI به‌روزرسانی شدند تا تنظیم محلی GapGPT و Fallback خالی را منعکس کنند.

## مواردی که عمداً حفظ شدند

- قرارداد مستقل `AiProvider`.
- `AiGateway`، کنترل Token/Context، Usage Metering، Circuit Breaker و منطق عمومی Failover.
- Adapterهای GapGPT، Gemini، Anthropic، Groq و OrcaRouter.
- انتخاب Provider در سطح Deployment برای Adapterهای ابری پشتیبانی‌شده.
- قالب محلی `apps/api/.env.example` با `AI_PROVIDER=gapgpt` و `AI_FALLBACK_PROVIDERS=`.

این Patch سایر Providerهای ابری را حذف نمی‌کند و به‌تنهایی تغییر نمی‌دهد. در قالب محلی محصول فقط GapGPT انتخاب شده و هیچ Fallback خودکاری فعال نیست.

## دیتابیس و فرانت‌اند

- Migration جدید: ندارد.
- تغییر Prisma Schema: ندارد.
- تغییر Frontend/API contract: ندارد.
- وابستگی npm جدید یا حذف‌شده: ندارد؛ فقط یک script از `apps/api/package.json` حذف شده است.

## اعتبارسنجی

در بسته‌سازی فعلی:
- آرشیو ZIP ورودی سالم بود و فایل‌های سورس از همان آخرین نسخه v18.57.2 استخراج شدند.
- تمام ارجاع‌های اجرایی Ollama از Runtime، ENV، Package Scripts و تست اختصاصی حذف شدند.
- تنها ارجاع‌های باقی‌مانده، تست منفی برای اطمینان از ردشدن تنظیم قدیمی و یادداشت آرشیوی Phase 19 هستند.
- Syntax فایل‌های TypeScript تغییرکرده باید در محیط توسعه با `typecheck` و Build کامل تأیید شود.

تست‌های 861/861، Typecheck و Build که کاربر گزارش کرده مربوط به نسخه v18.57.2 و قبل از حذف Provider محلی هستند؛ آن نتایج به‌عنوان نتیجه تست v18.57.3 معرفی نمی‌شوند. اجرای مجدد تست‌ها پس از استخراج این Patch الزامی است.
