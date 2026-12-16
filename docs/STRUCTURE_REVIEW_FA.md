# گزارش بازبینی و پاک‌سازی ساختار NEXORA

## مبنای بررسی

این نسخه بر اساس `NEXORA-Compact-3D-Refresh.zip` بازبینی شده است. این آرشیو شامل ۱۰ Migration اصلی تا AI Memory و Durable Agent Worker است.

## موارد پاک‌سازی‌شده

- خروجی تولیدشده Prisma Client از ZIP حذف شد؛ این فایل‌ها در زمان `prisma generate` ساخته می‌شوند و در `.gitignore` قرار دارند.
- فایل کش `apps/web/tsconfig.tsbuildinfo` حذف شد و الگوی `*.tsbuildinfo` به `.gitignore` اضافه شد.
- مستند Phase 14 که به‌اشتباه زیر `apps/docs` قرار گرفته بود به پوشه اصلی `docs` منتقل شد.
- IP شبکه محلی شخصی از `next.config.ts` حذف شد.

## مواردی که عمداً حذف نشدند

- ماژول‌های Tasks، Projects، Goals، Schedule، Focus، Routines، Reminders، Assistant، Push، Adaptive و AI بخشی از قابلیت‌های فعلی محصول‌اند.
- Providerهای AI در Registry مرکزی استفاده می‌شوند و برای Providerهای مهم تست اختصاصی دارند. تا زمان انتخاب قطعی مدل و مقایسه عملی، حذف آن‌ها صرفاً پاک‌سازی ظاهری و پرریسک بود.
- دو فایل Lock جداگانه API و Web حفظ شدند؛ هر اپ وابستگی‌های مستقل خود را دارد و نصب از ریشه اجباری نشده است.
- صف Agent روی PostgreSQL نگه داشته شد؛ این صف پایدار است و Claim مأموریت با تغییر اتمیک وضعیت انجام می‌شود. فعلاً افزودن Redis یا یک Queue package جدید بدون نیاز اندازه‌گیری‌شده، وابستگی عملیاتی غیرضروری ایجاد می‌کرد.

## تغییرات ساختاری

- Entry Pointهای مستقل اضافه شدند: `server.ts` برای HTTP API، `worker.ts` برای Agent Worker و `scheduler.ts` برای زمان‌بندی اعلان‌ها و کارهای دوره‌ای.
- API دیگر Worker و Scheduler را درون همان فرایند اجرا نمی‌کند.
- Scheduler از اجرای هم‌پوشان Tick جلوگیری می‌کند و هنگام Shutdown منتظر Tick فعال می‌ماند.
- Migration جدید ایندکس `(status, createdAt)` را برای اسکن FIFO صف Agent اضافه می‌کند.
- `DATABASE_POOL_MAX` برای تنظیم سقف اتصال هر فرایند اضافه شد. مقدار کل اتصال‌ها باید از جمع سقف تمام Replicaهای API، Worker و Scheduler محاسبه شود.
- فرمان‌های مشترک پروژه به ریشه منتقل شدند؛ Lockfileها همچنان داخل هر اپ باقی ماندند.
- Dockerfile چندمرحله‌ای API و Web و Compose عملیاتی برای Postgres، Migration، API، Agent Worker، Scheduler و Web اضافه شدند.
- خروجی Standalone برای Next.js فعال شد.

## محدودیت مقیاس‌پذیری که باید قبل از چند API Replica حل شود

در نسخه اولیه این بررسی، Rate Limiter از MemoryStore پیش‌فرض استفاده می‌کرد. در بازبینی‌های بعدی، Store مشترک با جدول `RateLimitBucket` در PostgreSQL و UPSERT اتمیک پیاده‌سازی شد؛ بنابراین شمارنده‌ها بین API processها مشترک‌اند. Compose همچنان یک API Replica را به‌عنوان مقدار محافظه‌کارانه اجرا می‌کند تا ظرفیت دیتابیس و Connection Pool پس از Load Test سنجیده شود.

Scheduler باید یک Replica بماند. Agent Worker به‌دلیل Claim اتمیک PostgreSQL قابلیت افزایش Replica دارد؛ با این حال concurrency باید با سقف AI Provider و ظرفیت دیتابیس هماهنگ شود.

## بررسی‌هایی که انجام شد

- اعتبارسنجی JSON برای manifestهای package.
- Parse فایل‌های Compose به‌عنوان YAML.
- بررسی نحوی ۲۳۳ فایل TypeScript/TSX بدون خطای syntax.

## بررسی‌هایی که هنوز انجام نشده‌اند

- `npm ci` کامل نشد؛ محیط اجرای این بازبینی به دریافت پکیج‌های npm دسترسی نداشت و پکیج `zod@4.6.7` در کش محلی موجود نبود.
- در نتیجه Full Typecheck، تست‌های Vitest، تست‌های Web و Docker Build اجرا نشده‌اند.
- ظرفیت ۱۰ هزار حساب یا ۱۰۰ تا ۳۰۰ کاربر هم‌زمان هنوز با Load Test اثبات نشده است.

پس این خروجی یک بازآرایی ساختاری و زیرساخت پایه است، نه گواهی Production-ready یا تضمین ظرفیت. پیش از استقرار عمومی باید نصب وابستگی‌ها، Migration، تست‌ها، Backup/Restore، Load Test و مانیتورینگ در محیط واقعی انجام شوند.
