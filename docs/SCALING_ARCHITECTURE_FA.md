# معماری عملیاتی NEXORA برای رشد تا ۱۰ هزار کاربر

## هدف طراحی

هدف اولیه، پشتیبانی از ۱۰ هزار حساب ثبت‌شده با امکان افزایش تدریجی ظرفیت است؛ این عدد به معنی ۱۰ هزار درخواست هم‌زمان نیست. ظرفیت واقعی باید با سناریوهای Load Test و معیارهای p95/p99 اندازه‌گیری شود.

## مرزبندی پردازش‌ها

- **Web:** رابط Next.js؛ در Production به‌صورت standalone اجرا می‌شود.
- **API:** فقط درخواست‌های HTTP را پاسخ می‌دهد؛ Stateless است و اتصال پایگاه داده را از طریق Prisma مدیریت می‌کند.
- **Agent Worker:** مأموریت‌های صف‌شده را مستقل از درخواست HTTP پردازش می‌کند. صف پایدار فعلی در PostgreSQL است و Claim با تغییر اتمیک وضعیت انجام می‌شود.
- **Scheduler:** زمان‌بندی Reminder، Briefing، تکمیل Focus منقضی‌شده و تحویل Push را انجام می‌دهد. این سرویس در Compose فقط یک Replica دارد تا اجرای زمان‌بندی‌شده تکثیر نشود.
- **PostgreSQL:** منبع اصلی و پایدار داده است.

## جریان درخواست

1. Web درخواست را به API می‌فرستد.
2. API احراز هویت، اعتبارسنجی، کنترل مالکیت و منطق دامنه را اجرا می‌کند.
3. کارهای کوتاه در همان درخواست پاسخ داده می‌شوند.
4. کارهای طولانی مثل Agent در جدول صف ذخیره می‌شوند و سریع پاسخ `queued` می‌گیرند.
5. Agent Worker کار را Claim می‌کند و نتیجه/گام‌ها را در PostgreSQL ذخیره می‌کند.
6. Web وضعیت را با API دریافت می‌کند؛ SSE برای بهبود تجربه بلادرنگ می‌تواند در گام بعدی اضافه شود.

## وضعیت Rate Limit و Redis

Rate Limit فعلی با UPSERT اتمیک در جدول `RateLimitBucket` در PostgreSQL پیاده‌سازی شده است؛ بنابراین شمارنده‌های احراز هویت، API عمومی/تغییردهنده، AI و عملیات مدیر بین API Replicaها مشترک‌اند و به MemoryStore محلی وابسته نیستند. برای این بخش، Redis پیش‌نیاز فنیِ چند Replica نیست.

در حال حاضر Redis برای Cache یا Pub/Sub اضافه نشده است؛ تا وقتی معیار اندازه‌گیری‌شده‌ای برای نیاز به Cache، صف سریع یا توزیع رویداد نداریم، افزودن آن فقط سطح عملیاتی را پیچیده می‌کند. پیش از Scale افقی، باید Load Test، ظرفیت PostgreSQL، تعداد اتصال‌های Prisma، p95/p99 و رفتار در قطعی دیتابیس بررسی شوند. در صورت تبدیل PostgreSQL به گلوگاه Rate Limit، می‌توان Store را با یک پیاده‌سازی Redis-backed جایگزین کرد.

## قواعد Scale

- API: Compose فعلی یک Replica را به‌عنوان مقدار محافظه‌کارانه اجرا می‌کند. از نظر سازگاری شمارنده‌های Rate Limit، Store مشترک PostgreSQL وجود دارد؛ تعداد Replicaها باید بر اساس Load Test، Connection Pool، ظرفیت دیتابیس و مانیتورینگ افزایش یابد.
- Agent Worker: به‌دلیل Claim اتمیک PostgreSQL می‌تواند در چند Replica اجرا شود؛ concurrency را بر اساس ظرفیت AI Provider و دیتابیس محدود کنید.
- Scheduler: فقط یک Replica؛ برای چند Replica به Leader Election یا Distributed Lock نیاز است.
- PostgreSQL: ابتدا Connection Pool، Index و Queryهای کند را پایش کنید. Sharding و چند دیتابیس در این مرحله لازم نیست.
- AI: فراخوانی مدل در Worker یا مسیر کنترل‌شده انجام شود؛ برای هر کاربر محدودیت مصرف و برای هر Provider محدودیت زمان/توکن اعمال شود.

## اجزای افزوده‌شده در این بازآرایی

- API، Agent Worker و Scheduler از سه Entry Point مستقل اجرا می‌شوند.
- برای صف Agent ایندکس عمومی `(status, createdAt)` افزوده شده است.
- Dockerfile چندمرحله‌ای برای API و Web ایجاد شده است.
- `docker-compose.production.yml` شامل PostgreSQL، اجرای Migration، API، Agent Worker، Scheduler و Web است.
- Health و Readiness Endpointهای موجود استفاده می‌شوند: `/api/v1/health` و `/api/v1/health/ready`.
- قفل ردیف کاربر، کنترل نسخه Reminder، بازیابی امن عملیات نیمه‌تمام Agent و ایندکس‌های Sweep در Migrationهای جدید تقویت شده‌اند.

## پیش از انتشار واقعی

1. فایل واحد ریشه `.env.example` را به `apps/api/.env.production` کپی و تمام Secretها/مقادیر را جایگزین کنید. در PowerShell از `Copy-Item .env.example apps\api\.env.production` استفاده کنید.
2. Backup و Restore پایگاه داده را عملاً آزمایش کنید.
3. تست بار API و Worker را با داده‌ای نزدیک به واقعیت اجرا کنید.
4. پیش از Scale افقی API، Rate Limit مشترک PostgreSQL را در تست چند Replica تأیید و ظرفیت Connection Pool و دیتابیس را اندازه‌گیری کنید؛ در صورت مشاهده گلوگاه، به Store مبتنی بر Redis مهاجرت کنید.
5. دامنه و TLS را پشت Reverse Proxy یا سرویس مدیریت‌شده قرار دهید؛ پورت دیتابیس و API را عمومی نکنید.
6. مانیتورینگ p95/p99، خطاها، connection pool، صف Agent و هزینه AI را راه‌اندازی کنید.

برای بالا آوردن Compose تولیدی، از ریشه مخزن این دستور را اجرا کنید تا متغیرهای interpolation نیز از همان فایل خوانده شوند:

```powershell
docker compose --env-file apps/api/.env.production -f docker-compose.production.yml up -d --build
```

در صورت استفاده از رمز دیتابیس دارای کاراکترهای رزروشده URL، مقدار آن را در `DATABASE_URL` به‌صورت URL-encoded وارد کنید. مقدار `POSTGRES_PASSWORD` همچنان باید رمز خام باشد.

این فایل معماری و زیرساخت پایه را مستند می‌کند؛ به‌تنهایی تضمین ظرفیت ۱۰ هزار کاربر نیست.


## معماری AI

جزئیات Gateway، Provider Adapterها، محدودیت‌های Context/Token و سیاست ایمنی در [AI_ARCHITECTURE_FA.md](./AI_ARCHITECTURE_FA.md) ثبت شده است.
