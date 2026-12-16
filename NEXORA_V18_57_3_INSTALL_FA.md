# راهنمای نصب NEXORA v18.57.3 — Phase 57.1.3

## نکته قبل از جایگزینی

از پوشه نسخه فعلی بکاپ بگیر. فایل `.env` واقعی را در ZIP جست‌وجو یا جایگزین نکن؛ آن را جداگانه نگه دار.

این Patch Migration دیتابیس ندارد و به تغییر Schema یا Frontend نیاز ندارد.

## به‌روزرسانی تنظیمات محیطی

در فایل `apps/api/.env`:

```env
AI_PROVIDER=gapgpt
GAPGPT_API_KEY=کلید-واقعی-GapGPT
GAPGPT_BASE_URL=https://api.gapgpt.app/v1
GAPGPT_MODEL=gpt-5.6-terra
AI_FALLBACK_PROVIDERS=
```

اگر فایل `.env` قدیمی شامل `AI_PROVIDER=ollama` است، آن را به `AI_PROVIDER=gapgpt` تغییر بده. خطوط `OLLAMA_*` را نیز حذف کن. اگر `AI_FALLBACK_PROVIDERS` شامل `ollama` است، آن را خالی بگذار؛ قالب فعلی محصول Fallback خودکار را فعال نمی‌کند.

کلید واقعی GapGPT و `JWT_ACCESS_SECRET` را در Git یا ZIP قرار نده.

## نصب و بررسی

با Node.js نسخه `22.22.2` یا بالاتر، از ریشه مخزن:

```powershell
npm --prefix apps/api run db:generate
npm --prefix apps/api run db:validate
```

## تست متمرکز حذف Provider

```powershell
npm --prefix apps/api test -- tests/unit/env.test.ts
npm --prefix apps/api test -- tests/unit/ai-gateway.test.ts
```

در تست ENV باید سناریوی ردکردن `AI_PROVIDER=ollama` و `AI_FALLBACK_PROVIDERS=ollama` موفق باشد.

## اعتبارسنجی کامل

```powershell
npm --prefix apps/api run typecheck
npm --prefix apps/api test
npm --prefix apps/api run build
```

اگر همه دستورات با Exit Code صفر تمام شدند، نسخه از نظر TypeScript، تست‌ها و Build تأیید می‌شود.

## رفتار مورد انتظار

1. `AI_PROVIDER=gapgpt` با کلید معتبر اجرا شود.
2. `AI_FALLBACK_PROVIDERS=` خالی بماند و خطای Provider باعث تغییر پنهانی مقصد داده نشود.
3. `AI_PROVIDER=ollama` در زمان بارگذاری ENV رد شود.
4. قراردادن `ollama` در `AI_FALLBACK_PROVIDERS` رد شود.
5. Providerهای ابری دیگر و قرارداد عمومی `AiProvider` بدون تغییر کار کنند.
6. هیچ اتصال یا درخواست شبکه‌ای به `127.0.0.1:11434` از Runtime انجام نشود.
