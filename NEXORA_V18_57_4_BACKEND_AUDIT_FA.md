# گزارش ممیزی پاک‌سازی بک‌اند NEXORA v18.57.4

## روش ممیزی

- بررسی ZIP ورودی و صحت آرشیو.
- فهرست‌برداری از 306 فایل API source، اسکریپت‌ها، تست‌ها و تنظیمات.
- بررسی import graph نسبی از Entry Pointهای `server.ts`، `worker.ts` و `scheduler.ts`.
- جست‌وجوی ارجاع به Providerها، متغیرهای ENV، اسکریپت‌ها و وابستگی‌های npm.
- بررسی مصرف‌کننده‌های فایل‌های Re-export قبل از حذف.

## حذف‌های تأییدشده

### Providerهای غیرفعال
Adapterهای Anthropic، Gemini، Groq و OrcaRouter در این محصول فعال نبودند و با تصمیم تمرکز روی GapGPT حذف شدند. تست‌ها، اسکریپت‌های Diagnose و تنظیمات مختص آن‌ها نیز حذف شدند.

### وابستگی
`@google/genai` فقط برای Adapter Gemini استفاده می‌شد و از `dependencies` و Lockfile حذف شد. بسته‌های وابسته‌ای که صرفاً به واسطه همین SDK وارد Lockfile شده بودند نیز حذف شدند.

### کد بلااستفاده
پنج فایل Re-export قدیمی در `modules/ai/chat` هیچ import/export مصرف‌کننده‌ای در سورس یا تست‌ها نداشتند؛ حذف شدند.

### کد Groq-only
`TokenBudget`، محدودیت TPM و Queue Wait اختصاصی Groq پس از حذف Groq دیگر مصرف‌کننده‌ای نداشتند؛ حذف شدند. کنترل هم‌زمانی عمومی AI حفظ شده است.

## اصلاحات ساختاری

- `AI_PROVIDER` اکنون فقط `gapgpt` و `mock` را می‌پذیرد و پیش‌فرض GapGPT است.
- تنظیمات چند Provider و Failover قابل‌پیکربندی حذف شدند.
- Provider-independent interface و Gateway حفظ شدند.
- تست‌های colocated که قبلاً در Vitest include نبودند اکنون اجرا می‌شوند.
- تست‌های colocated از Build Production حذف شدند تا `dist` فقط خروجی اجرایی داشته باشد.
- تست:unit هر دو مسیر تست واحد را پوشش می‌دهد.

## بخش‌هایی که عمداً حذف نشدند

ماژول‌های Task، Goal، Project، Workspace، Schedule، My Work، Calendar، Routine، Focus، Reminder، Workflow، Documents، Push، Billing، Admin و Analytics در مسیرهای API استفاده می‌شوند یا بخشی از محصول هستند. بدون شواهد عدم مصرف یا تصمیم محصولی حذف نشدند.

همچنین Gateway، Tool Calling، Approval، Memory، Agent Center، Usage Metering، Cost Tracking، Concurrency Gate و Circuit Breaker حفظ شدند.

## وضعیت تست

- Lockfile-only install در حالت Offline: موفق.
- npm audit در عملیات Lockfile: صفر آسیب‌پذیری گزارش‌شده.
- Full Typecheck / Vitest / Build: در محیط بسته‌بندی اجرا نشده‌اند؛ Node موجود `22.16.0` و پایین‌تر از حداقل نسخه پروژه است.
- تست کامل روی محیط توسعه با Node 24.18.0 و PostgreSQL محلی الزامی است.

## نتیجه

این Patch کد و تنظیمات بلااستفاده‌ای را که مصرف‌کننده یا نقش فعال نداشتند حذف می‌کند، اما قابلیت‌های محصولی را صرفاً به دلیل استفاده‌نشدن احتمالی از فرانت‌اند حذف نمی‌کند. برای حذف ماژول‌های دامنه‌ای، ممیزی جداگانه API route، مصرف‌کننده Frontend و قرارداد داده لازم است.
