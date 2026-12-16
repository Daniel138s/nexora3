# NEXORA v18.3 — Phase 37: Semantic Intent Engine

## هدف این مرحله

تقویت درک درخواست‌های فارسی و انگلیسی، تفکیک بهتر عملیات خواندنی از نوشتنی، تشخیص درخواست‌های چندحوزه‌ای و انتقال برداشت اولیه به AI و رابط کاربری.

این موتور یک لایه قطعی و مستقل از Provider است که از سیگنال‌های زبانی وزن‌دار استفاده می‌کند. این موتور ادعای فهم کامل زبان طبیعی یا جایگزینی مدل زبانی را ندارد؛ نقش آن ساخت یک برداشت ساختاریافته برای مسیریابی و کمک به مدل است.

## تغییرات Backend

### 1. Semantic Intent Frame

فایل جدید:

`apps/api/src/modules/ai/semantic-intent.ts`

خروجی طبقه‌بندی شامل این فیلدهاست:

- `route`: مسیر کلی درخواست (workspace change / insight / planning / general)
- `domain` و `domains`: حوزه اصلی یا چند حوزه مرتبط (task, calendar, goal, project, team, document, routine, focus)
- `action` و `actions`: اقدام اصلی و اقدامات شناسایی‌شده
- `operation`: read / write / planning / mixed / unknown
- `confidence`: امتیاز اطمینان داخلی طبقه‌بندی، نه احتمال آماری موفقیت
- `explicitMutation`: وجود نشانه درخواست تغییر داده
- `instructional`: تشخیص پرسش آموزشی که نباید به‌عنوان مجوز اجرا تلقی شود
- `hasTemporalReference`: وجود نشانه تاریخ یا زمان
- `requiresClarification`: تشخیص کمبود عنوان تسک در درخواست ایجاد تسک
- `evidence`: عبارت‌های شناسایی‌شده برای توضیح‌پذیری

### 2. ادغام با Chat Router

فایل:

`apps/api/src/modules/ai/chat-context-router.ts`

- Semantic Intent به‌عنوان مسیر مکمل Router فعلی اضافه شد؛ قواعد قبلی حذف نشدند.
- ابزارهای مرتبط بر اساس ترکیب حوزه و اقدام اضافه می‌شوند.
- درخواست‌های خواندنی مانند «نمایش برنامه هفتگی» یا «نمایش برنامه هدف» نباید ابزار نوشتن دریافت کنند.
- درخواست‌های ترکیبی task + calendar می‌توانند ابزارهای هر دو مرحله را دریافت کنند.
- درخواست‌های آموزشی مانند «چطور در تقویم زمان ثبت کنم؟» ابزار نوشتن دریافت نمی‌کنند.
- اشاره به تسک‌های عقب‌افتاده به‌تنهایی مجوز بازبرنامه‌ریزی نیست.

### 3. تزریق Context به مدل

فایل:

`apps/api/src/modules/ai/chat.service.ts`

Semantic Intent در قالب user-data به مدل ارائه می‌شود. در System Context صریحاً اعلام شده که این طبقه‌بندی فقط راهنمای مسیریابی است و مجوز اجرا نیست. متن اصلی کاربر، Context گفتگو و اعتبارسنجی Backend مرجع نهایی‌اند.

برداشت Intent در Metadata پیام دستیار ذخیره می‌شود تا پس از بارگذاری مجدد گفتگو نیز قابل نمایش باشد.

### 4. اتصال Agent 2.0

فایل‌ها:

- `apps/api/src/modules/ai/agent-run.service.ts`
- `apps/api/src/modules/ai/prompts.ts`

در شروع هر مأموریت یک Step از نوع `intent` با payload ساختاریافته ثبت می‌شود. همان برداشت به Context مدل Agent نیز اضافه می‌شود. تحلیل معنایی به‌هیچ‌وجه سطح دسترسی یا مجوز اجرای ابزار را تغییر نمی‌دهد.

## تغییرات Frontend

### AI Assistant

فایل:

`apps/web/src/components/product/assistant-page.tsx`

- برچسب برداشت درخواست زیر پاسخ‌های دستیار نمایش داده می‌شود.
- حوزه و اقدام تشخیص‌داده‌شده نشان داده می‌شوند.
- درخواست‌های چندعملیاتی با برچسب چندمرحله‌ای مشخص می‌شوند.
- توضیح UI روشن می‌کند که برداشت Intent مجوز اجرا نیست.

### Agent Center

فایل:

`apps/web/src/components/product/agent-center-page.tsx`

- کارت «برداشت اولیه از درخواست» اضافه شد.
- حوزه، اقدام، نوع عملیات و نشانه‌های تشخیص نمایش داده می‌شوند.
- اگر عنوان تسک برای مأموریت ترکیبی لازم باشد، UI هشدار می‌دهد که ابتدا باید سؤال تکمیلی پرسیده شود.

### API Types

فایل:

`apps/web/src/lib/api/types.ts`

نوع `SemanticIntentView` اضافه شد و به پیام ذخیره‌شده چت و پاسخ چت متصل شد.

## تست‌ها و Benchmark

### Router Benchmark موجود

- 150 سناریوی قبلی فارسی و انگلیسی
- نتیجه اجرای مستقل منطق Benchmark: **150/150 موفق (100%)**

### Semantic Intent Benchmark جدید

- 30 سناریوی فارسی و انگلیسی
- پوشش task create، missing title، calendar write، meeting، overdue read، reschedule، goal plan، goal insight، project timeline، team analytics، how-to و درخواست چندحوزه‌ای
- نتیجه اجرای مستقل منطق Benchmark: **30/30 موفق (100%)**

اسکریپت جدید:

`apps/api/scripts/ai-semantic-intent-benchmark.ts`

دستور اجرا پس از نصب وابستگی‌ها:

```powershell
npm run ai:benchmark:semantic
```

### بررسی‌های انجام‌شده در این محیط

- Transpile/Syntax بررسی 11 فایل تغییرکرده: **11/11 موفق**
- Strict TypeScript check برای ماژول مستقل Semantic Intent و Dialogue Normalization: موفق
- هر دو Benchmark از خروجی Transpile‌شده کد واقعی اجرا شدند و نتیجه بالا به دست آمد.

### بررسی‌های اجرا نشده

- Full API Typecheck
- Full Web Typecheck
- Vitest کامل API و Web
- Next.js Build و API Build
- تست مرورگر و Provider زنده
- PostgreSQL Integration

علت: وابستگی‌های پروژه در محیط نصب نشده‌اند و Node محیط `22.16.0` است؛ درحالی‌که پروژه حداقل `22.22.2` را نیاز دارد. بنابراین موفقیت Benchmarkهای مسیریابی به معنی تأیید کامل رفتار مدل زبانی یا Production نیست.

## Migration و وابستگی‌ها

- Migration جدید: **ندارد**.
- تغییر Schema دیتابیس: **ندارد**.
- وابستگی npm جدید: **ندارد**.
- برداشت Intent در JSON Metadata موجود پیام‌ها و JSON Payload موجود AgentRunStep ذخیره می‌شود.
- Migration فاز 36 برای وضعیت `waiting_input` در Agent 2.0 همچنان باید در محیط مقصد اعمال شده باشد:
  `20261205093000_agent_waiting_input_status`

## فایل‌های تغییرکرده

- `apps/api/src/modules/ai/semantic-intent.ts` (جدید)
- `apps/api/src/modules/ai/chat-context-router.ts`
- `apps/api/src/modules/ai/chat.service.ts`
- `apps/api/src/modules/ai/agent-run.service.ts`
- `apps/api/src/modules/ai/prompts.ts`
- `apps/api/tests/unit/semantic-intent.test.ts` (جدید)
- `apps/api/tests/unit/chat-context-router.test.ts`
- `apps/api/scripts/ai-semantic-intent-benchmark.ts` (جدید)
- `apps/api/package.json`
- `apps/web/src/lib/api/types.ts`
- `apps/web/src/components/product/assistant-page.tsx`
- `apps/web/src/components/product/agent-center-page.tsx`
- `package.json`
- `NEXORA_AI_VERSION.txt`

## راه‌اندازی و بررسی در محیط توسعه

با Node.js نسخه 22.22.2 یا بالاتر:

```powershell
npm ci
npm --prefix apps/api ci
npm --prefix apps/web ci

npm run ai:benchmark:semantic
npm run typecheck
npm run test:api
npm run test:web:smoke
npm run build
```

Migration جدیدی برای Phase 37 وجود ندارد. قبل از راه‌اندازی Agent 2.0 باید Migration Phase 36 روی دیتابیس مقصد اعمال شده باشد.
