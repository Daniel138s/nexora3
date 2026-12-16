# NEXORA v18.57.4 — Phase 57.1.4: Backend Simplification & Hygiene

این نسخه یک پاک‌سازی محدود و مبتنی بر ممیزی روی بک‌اند انجام می‌دهد. هدف، کاهش سطح نگهداری و تنظیمات بلااستفاده است؛ قابلیت‌های اصلی محصول، APIها، دیتابیس و فرانت‌اند عمداً دست‌نخورده باقی مانده‌اند.

## تصمیم معماری AI

- Provider اجرایی محصول فقط `GapGPT` است.
- `MockProvider` فقط برای تست‌ها باقی می‌ماند و در Development/Production رد می‌شود.
- قرارداد مستقل `AiProvider` و مرز `AiGateway` حفظ شده‌اند تا افزودن Provider دیگر در آینده بدون تغییر منطق محصول ممکن باشد.
- تنظیمات انتخاب چند Provider و `AI_FALLBACK_PROVIDERS` از Runtime حذف شده‌اند؛ در این نسخه Failover قابل تنظیم نیست.
- Adaptive chat profileها حفظ شده‌اند؛ در صورت نیاز می‌توان برای Fast/Balanced/Reasoning مدل‌های متفاوت GapGPT تعریف کرد.

## کد و وابستگی‌های حذف‌شده

- Adapterهای Anthropic، Gemini، Groq و OrcaRouter.
- کد Proxy اختصاصی Gemini و SDK وابسته `@google/genai`.
- Token Budget و محدودیت TPM اختصاصی Groq که دیگر در مسیر فعال استفاده نمی‌شد.
- اسکریپت‌های Diagnose مخصوص Providerهای حذف‌شده؛ `ai:diagnose` اکنون GapGPT را بررسی می‌کند.
- تست‌های اختصاصی Adapterهای حذف‌شده.
- پنج فایل قدیمی Re-export در `modules/ai/chat` که هیچ مصرف‌کننده‌ای در سورس/تست نداشتند.

## پاک‌سازی تنظیمات

- `AI_PROVIDER` فقط `gapgpt` و `mock` را می‌پذیرد؛ مقدار پیش‌فرض `gapgpt` است.
- متغیرهای API Key، Base URL، Model و Proxy مربوط به Providerهای حذف‌شده حذف شدند.
- `AI_MODEL` عمومی و متغیرهای Groq-only یعنی `AI_TPM_LIMIT` و `AI_QUEUE_MAX_WAIT_MS` حذف شدند.
- هر دو فایل `.env.example` با تنظیمات فعال GapGPT هم‌راستا شدند.
- `AI_MODEL_PRICING_JSON` فقط کلیدهای `gapgpt:model`، `gapgpt:*` و `mock:*` را می‌پذیرد.
- Lockfile با حذف `@google/genai` و وابستگی‌های غیرلازم آن به‌روزرسانی شد.

## کیفیت تست و Build

- Vitest اکنون تست‌های colocated داخل `src/**/*.test.ts` و `src/**/*.spec.ts` را نیز کشف می‌کند؛ پیش از این فقط `tests/**/*.test.ts` اجرا می‌شد.
- تست‌های colocated از Production Build خارج شدند تا فایل‌های تست وارد `dist` نشوند.
- دستور `test:unit` هر دو مجموعه `tests/unit` و تست‌های colocated در `src` را اجرا می‌کند.
- ENV regressionها بررسی می‌کنند که Providerهای بازنشسته دیگر قابل انتخاب نیستند و قالب‌ها فقط GapGPT را مستند می‌کنند.

## موارد حفظ‌شده

- Task، Goal، Project، Workspace، My Work، Schedule، Calendar، Routine، Reminder، Focus، Workflow، Documents، Push، Billing، Admin و Analytics.
- AI Gateway، Tool Calling، Approval، Memory، Agent Center، Planning، Usage Metering، Cost Tracking، Concurrency Gate و Circuit Breaker.
- قراردادهای API و مدل Prisma.

## دیتابیس و فرانت‌اند

- Migration جدید: ندارد.
- Prisma Schema: بدون تغییر.
- Frontend: بدون تغییر.
- وابستگی جدید: ندارد؛ یک وابستگی مستقیم بلااستفاده حذف شده است.

## اعتبارسنجی محیط بسته‌بندی

- `npm install --package-lock-only --ignore-scripts --offline`: موفق.
- بررسی Lockfile: `@google/genai` و بسته‌های مختص آن حذف شده‌اند.
- npm گزارش داده است: `0 vulnerabilities`.
- Full Typecheck، Vitest، Prisma و Build در محیط بسته‌بندی اجرا نشده‌اند؛ Node موجود `22.16.0` است و پایین‌تر از حداقل پروژه (`22.22.2`) قرار دارد و وابستگی‌های محلی نصب نیستند.
- در نتیجه هیچ ادعایی درباره سبزشدن تست‌ها یا Build این نسخه مطرح نمی‌شود. تست کامل باید با Node 24.18.0 و PostgreSQL محلی اجرا شود.

