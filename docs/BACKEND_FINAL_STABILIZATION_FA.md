# گزارش تثبیت نهایی بک‌اند NEXORA

## دامنه این مرحله

این مرحله روی نسخه تجاری قبلی انجام شده و موارد زیر را تکمیل می‌کند:

- صف پایدار ایمیل‌های احراز هویت با وضعیت‌های pending/processing/sent/failed/cancelled.
- رمزنگاری توکن‌های تأیید ایمیل و بازیابی رمز در صف با AES-256-GCM.
- Claim اتمیک با `FOR UPDATE SKIP LOCKED` برای امکان اجرای چند Worker.
- Retry با فاصله افزایشی، محدودیت تعداد تلاش، پاک‌سازی اطلاعات منقضی و ثبت شناسه پیام Provider.
- محدودیت درخواست مشترک API و مسیرهای نوشتنی و مدیریتی با شمارنده اتمیک PostgreSQL.
- API تاریخچه Audit برای مدیران.
- اصلاح Compose تولیدی، محدودسازی دسترسی پورت وب به localhost و جدا کردن متغیرهای PostgreSQL از Secretهای API.
- اسکریپت PowerShell برای اعتبارسنجی تنظیمات و استقرار.
- GitHub Actions برای نصب وابستگی‌ها، Prisma Generate، Typecheck، تست API، تست Web و Build.

## تنظیم کلید صف ایمیل

در فایل `apps/api/.env.production` مقدار زیر را با کلید تصادفی ۳۲ بایتی Base64URL پر کنید:

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

خروجی را در `EMAIL_OUTBOX_ENCRYPTION_KEY` قرار دهید. این کلید باید محرمانه و پایدار باشد؛ تغییر آن در حالی که پیام‌های رمز‌شده در صف باقی مانده‌اند، مانع رمزگشایی آن پیام‌ها می‌شود.

## اجرای Production

از ریشه پروژه:

```powershell
Copy-Item apps/api/.env.production.example apps/api/.env.production
# فایل را با دامنه، دیتابیس، JWT، Provider ایمیل و AI تکمیل کنید.
.\scripts\deploy-production.ps1
```

Compose باید با `--env-file apps/api/.env.production` اجرا شود؛ `env_file` مربوط به سرویس‌ها برای interpolation متغیرهای خود Compose استفاده نمی‌شود.

## اجرای یک‌جای بررسی‌ها در ویندوز

ابتدا دو دیتابیس مستقل توسعه و تست آماده کنید و `DATABASE_URL` و `TEST_DATABASE_URL` را در فایل محلی تنظیم کنید. دیتابیس تست باید نامی شامل `test` داشته باشد؛ تست‌ها در آن داده‌ها را پاک‌سازی می‌کنند.

```powershell
npm --prefix apps/api ci
npm --prefix apps/web ci
npm run db:generate
npm run typecheck
npm run test:api
npm run test:web:smoke
npm run build:api
npm run build:web
```

## محدودیت‌ها و تصمیم‌های عملیاتی

- تحویل ایمیل از نوع at-least-once است؛ در فاصله پذیرش پیام توسط Provider و ثبت وضعیت `sent` ممکن است در سناریوی Crash، ایمیل تکراری ارسال شود. توکن‌ها یک‌بارمصرف‌اند و ارسال تکراری باید از سمت UX قابل تحمل باشد.
- شمارنده Rate Limit در PostgreSQL مشترک است. این انتخاب نیاز به تست فشار دارد؛ در صورت مشاهده فشار زیاد روی دیتابیس، آن را با Redis مقایسه و مهاجرت می‌کنیم.
- این مرحله به‌معنای اثبات ظرفیت ۱۰هزار کاربر هم‌زمان نیست. تست بار با الگوی واقعی استفاده و پایش P95/P99 هنوز لازم است.
- درگاه پرداخت واقعی هنوز متصل نشده است.
- قبل از انتشار عمومی، TLS باید روی Reverse Proxy جلوی Web/API فعال شود، Backup و Restore عملی آزمایش شود و Secretها در Secret Manager یا مکانیزم امن استقرار نگهداری شوند.

## وضعیت اعتبارسنجی در محیط ساخت این بسته

بررسی استاتیک Syntax فایل‌های TypeScript و parse فایل‌های Compose انجام شده است. نصب کامل وابستگی‌ها و اجرای Prisma Generate/Typecheck/تست‌های دیتابیس در محیط ساخت به دلیل دسترسی شبکه و نبود PostgreSQL انجام نشده است. Workflow جدید GitHub Actions این بررسی‌ها را در محیط CI دارای PostgreSQL اجرا می‌کند.

## تکمیل امنیت نشست در مرحله بعد

در Migration `20261104170000_session_bound_access_tokens` ستون `User.authVersion` و ایندکس مرکب نشست اضافه شده‌اند. Access JWT جدید شامل شناسه خانواده نشست (`sid`) و نسخه امنیتی حساب (`ver`) است. Middleware احراز هویت هر درخواست، علاوه بر اعتبار رمزنگاری و انقضای JWT، فعال‌بودن همان خانواده Refresh Token را نیز بررسی می‌کند. بنابراین خروج از یک دستگاه، خروج از همه دستگاه‌ها، تغییر/بازیابی رمز عبور و تعلیق حساب، دسترسی JWTهای قبلی را نیز فوراً می‌بندد.

**اثر ارتقا:** Access JWTهایی که قبل از این تغییر صادر شده‌اند claimهای نشست را ندارند و رد می‌شوند؛ کلاینت وب در اولین پاسخ 401 با Refresh Cookie موجود، نشست جدید دریافت می‌کند. اگر Refresh Cookie موجود نباشد، کاربر باید دوباره وارد شود.

این کنترل یک بررسی دیتابیس در همان پرس‌وجوی احراز هویت انجام می‌دهد و برای EXISTS مربوط به خانواده نشست، ایندکس `(userId, familyId, revokedAt, expiresAt)` اضافه شده است. اثر آن بر P95/P99 باید در تست بار سنجیده شود.
