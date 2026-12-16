# گزارش پیاده‌سازی معماری و کنترل مصرف AI در NEXORA

تاریخ بازبینی: ۳ نوامبر ۲۰۲۶

## نتیجه

در این نسخه، همه مسیرهای محصول برای فراخوانی مدل از یک AI Gateway عبور می‌کنند و دفترکل مصرف AI به PostgreSQL اضافه شده است. سهمیه روزانه هر کاربر در سطح دیتابیس و به‌صورت اتمیک اعمال می‌شود؛ بنابراین بین API و Agent Workerهای متعدد مشترک است. هزینه و Token Usage در صورت گزارش Provider ثبت می‌شود و در غیر این صورت تخمین با برچسب مشخص نگهداری می‌شود.

## تغییرات معماری AI

- `apps/api/src/modules/ai/gateway.ts`: نقطه ورود مرکزی Providerها، سقف Context و خروجی، کنترل هم‌زمانی در هر Process، رزرو سهمیه روزانه، ثبت Usage، خطایابی امن و متریک‌های بدون محتوای Prompt.
- `apps/api/src/modules/ai/concurrency-gate.ts`: صف FIFO محدودشده برای محافظت در سطح هر Process.
- `apps/api/src/modules/ai/provider.ts`: قرارداد مشترک Providerها به همراه Token Usage برای Conversation و Structured Output.
- `apps/api/src/modules/ai/providers/*`: نگاشت Usage گزارش‌شده توسط Gemini، Anthropic، Groq، GapGPT و OrcaRouter به قرارداد مشترک.
- `apps/api/src/modules/ai/chat.service.ts`, `agent-run.service.ts`, `structured.ts` و `draft.service.ts`: مسیرهای محصول از Gateway استفاده می‌کنند.
- `apps/api/src/modules/ai/usage-ledger.ts`: دفترکل ماندگار، رزرو اتمیک سهمیه، جمع روزانه، هزینه و جزئیات هر Model Invocation.
- `apps/api/src/modules/ai/ai.controller.ts` و `ai.routes.ts`: endpoint احرازشده `GET /api/v1/ai/usage` فقط خلاصه مصرف همان کاربر را برمی‌گرداند.
- `apps/api/prisma/schema.prisma` و Migration `20261103120000_ai_usage_ledger`: مدل‌های `AiUsageDaily` و `AiUsageEvent`.
- `apps/api/src/scheduler.ts`: پاک‌سازی رویدادهای قدیمی در batchهای محدود؛ جمع‌های روزانه حفظ می‌شوند.
- ایندکس مستقل روی `AiUsageEvent.createdAt` برای اجرای پاک‌سازی بر اساس زمان اضافه شده است.

## تضمین‌ها و مرزها

- سهمیه `AI_USER_DAILY_REQUEST_LIMIT` برای هر کاربر و هر روز UTC با UPSERT اتمیک PostgreSQL اعمال می‌شود؛ تمام API و Workerهایی که به همان دیتابیس متصل‌اند از یک شمارنده استفاده می‌کنند.
- هر Provider invocation واقعی یک واحد می‌گیرد؛ تلاش‌های Fallback، دورهای Agent و تلاش اصلاحی Structured Output نیز مصرف جدا دارند. Providerهایی که Circuit Breaker پیش از ارسال درخواست Skip کند سهمیه مصرف نمی‌کنند.
- وقتی سهمیه پر شود Provider فراخوانی نمی‌شود و Gateway خطای `AI_DAILY_QUOTA_EXCEEDED` با HTTP 429 می‌دهد.
- Prompt، Completion، Memory و Tool Arguments در دفترکل Usage ذخیره نمی‌شوند.
- Token Usage واقعی Provider از تخمین جدا نگه داشته می‌شود؛ Usage ناقص با `usageSource=mixed` و Usage ناموجود در شکست با `usageSource=unknown` مشخص می‌شود.
- هزینه بر اساس نرخ `provider:model` یا `provider:*` در زمان مصرف محاسبه و به‌صورت snapshot در رویداد ذخیره می‌شود. در Usage تخمینی/نامعلوم، هزینه نیز تخمینی است.
- مقدار قیمت پیش‌فرض صفر است؛ تا زمانی که نرخ واقعی تمام Provider/Modelهای فعال تنظیم نشود، پاسخ Usage مقدار `costConfigured=false` می‌دهد و صفر به معنی رایگان بودن سرویس نیست.
- در شکست‌هایی که Provider Token Usage برنمی‌گرداند، فقط تخمین ورودی در رویداد ثبت می‌شود؛ مصرف واقعی ممکن است بیشتر یا کمتر باشد و باید برای حسابداری نهایی با صورتحساب Provider تطبیق داده شود.
- نگهداری جزئیات پیش‌فرض ۹۰ روز است. پاک‌سازی در batchهای حداکثر ۵۰۰۰ ردیفی و تا ۱۰ batch در هر اجرا انجام می‌شود؛ اجراهای بعدی backlog را ادامه می‌دهند.
- کنترل سهمیه روزانه و دفترکل در PostgreSQL مشترک‌اند؛ اما Rate Limit ساعتی Middleware و Concurrency Gate هنوز per-process هستند.
- این نسخه سهمیه‌های متفاوت بر اساس پلن اشتراک، صورتحساب تجاری، Redis-backed burst limiting، semaphore توزیع‌شده و Provider routing per-user را پیاده‌سازی نمی‌کند.

## تنظیمات جدید Environment

| متغیر | پیش‌فرض | توضیح |
|---|---:|---|
| `AI_USER_DAILY_REQUEST_LIMIT` | 100 | سقف روزانه Model Invocation برای هر کاربر |
| `AI_MODEL_PRICING_JSON` | `{}` | نرخ مستقل هر `provider:model` یا `provider:*` بر حسب USD برای یک میلیون توکن |
| `AI_INPUT_PRICE_PER_MILLION_USD` | 0 | نرخ قدیمی ورودی؛ فقط برای Provider/Model اصلی |
| `AI_OUTPUT_PRICE_PER_MILLION_USD` | 0 | نرخ قدیمی خروجی؛ فقط برای Provider/Model اصلی |
| `AI_USAGE_EVENT_RETENTION_DAYS` | 90 | مدت نگهداری رویدادهای جزئی |

در v18.29 قیمت‌گذاری از Catalog مدل‌محور `AI_MODEL_PRICING_JSON` استفاده می‌کند و نرخ اعمال‌شده در هر رویداد snapshot می‌شود؛ قیمت‌های قدیمی فقط برای Provider/Model اصلی به‌عنوان fallback سازگاری باقی مانده‌اند.

## API مصرف

`GET /api/v1/ai/usage` نیازمند Authentication است و شامل سقف مصرف، تعداد فراخوانی موفق/ناموفق، توکن، هزینه و خلاصه ۳۰ روز اخیر می‌شود. شناسه کاربر از Token احرازشده گرفته می‌شود؛ endpoint ورودی userId نمی‌پذیرد.

## اعتبارسنجی انجام‌شده در محیط ساخت

- Parser نحوی TypeScript برای ۲۳۷ فایل TS/TSX اجرا شد: بدون خطای نحوی.
- ۴۰۶ مسیر Import نسبی بررسی شد؛ تنها چهار مسیر مربوط به Prisma Client تولیدی (`src/generated/prisma/client.js`) در محیط ساخت وجود نداشتند و باید با `prisma generate` ساخته شوند.
- ZIP نهایی پس از ساخت با `unzip -t` بررسی شده است.
- نصب وابستگی‌ها در محیط ساخت به علت نبود پکیج در npm cache و در دسترس نبودن npm registry انجام نشد. بنابراین TypeScript typecheck، Prisma validation/migration، Vitest و Docker Build در این محیط اجرا و تأیید نشده‌اند.

## گام‌های اجباری قبل از Production

1. روی محیط توسعه، `npm ci`، `npx prisma generate`، `npx prisma migrate deploy`، `npm run typecheck` و `npm test` را اجرا کنید.
2. قیمت واقعی ورودی/خروجی Provider فعال را در Environment قرار دهید و نتیجه Usage را با قبض/داشبورد Provider تطبیق دهید.
3. برای چند API Replica، Rate Limit ساعتی و concurrency کوتاه‌مدت را به Store مشترک (معمولاً Redis) منتقل کنید؛ سهمیه روزانه مالی در PostgreSQL بماند.
4. سیاست حریم خصوصی، اطلاع‌رسانی و رضایت کاربر برای ارسال داده به Provider ابری را قبل از عرضه عمومی نهایی کنید.
5. بار Chat، Structured Planning و Agent را با نرخ‌های هدف آزمایش و p95/p99، صف، Pool دیتابیس و هزینه به‌ازای کاربر را اندازه‌گیری کنید.
6. برای پلن‌های پولی، سقف ماهانه و سیاست overage/soft limit را طراحی کنید؛ سقف ثابت روزانه فعلی پلن‌محور نیست.

این پیاده‌سازی کنترل و مشاهده‌پذیری مصرف AI را به محصول اضافه می‌کند، اما به‌تنهایی اثبات‌کننده ظرفیت ۱۰ هزار کاربر هم‌زمان یا سودآوری قیمت‌گذاری نیست.
