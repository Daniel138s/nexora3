# راهنمای استقرار Production در NEXORA

## پیش‌نیازها

- Docker Engine/Desktop با Docker Compose v2
- دامنه واقعی و Reverse Proxy دارای TLS در جلوی سرویس Web
- PostgreSQL volume پایدار
- کلید API هوش مصنوعی و ایمیل تراکنشی معتبر
- فایل تنظیمات `apps/api/.env.production` که از نمونه واحد ریشه `.env.example` ساخته می‌شود

## آماده‌سازی محیط

```powershell
Copy-Item .env.example apps/api/.env.production
```

تمام مقدارهای نمونه، از جمله دامنه‌های `example.com`، را تغییر دهید. مقدار `ENFORCE_PLAN_LIMITS=true` در Production اجباری است. قیمت ورودی و خروجی مدل را نیز مطابق Provider و مدل واقعی تنظیم کنید؛ مقدار صفر فقط هزینه‌گذاری را غیرفعال می‌کند، نه محدودیت مصرف را. رمز PostgreSQL را URL-safe انتخاب کنید تا در `DATABASE_URL` نیازمند escape پیچیده نباشد. مقدار `DATABASE_URL` داخل شبکه Compose باید از hostname سرویس `postgres` استفاده کند، مثلاً `postgresql://nexora:<password>@postgres:5432/nexora?schema=public`.

دو Secret جداگانه تولید کنید:

```powershell
node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

خروجی اول برای `JWT_ACCESS_SECRET` و خروجی دوم برای `EMAIL_OUTBOX_ENCRYPTION_KEY` است. کلید Outbox باید در تمام نسخه‌های Scheduler که به دیتابیس مشترک دسترسی دارند یکسان بماند؛ تغییر یا گم‌شدن آن، ایمیل‌های صف‌شده‌ای را که هنوز ارسال نشده‌اند غیرقابل رمزگشایی می‌کند.

## استقرار با PowerShell

از ریشه مخزن:

```powershell
Set-ExecutionPolicy -Scope Process Bypass
.\scripts\deploy-production.ps1
```

اسکریپت قبل از تغییر سرویس‌ها وجود فایل، مقادیر ضروری و صحت Compose را بررسی می‌کند. برای اجرای دستی نیز دستور Compose باید با فایل env صریح اجرا شود:

```powershell
docker compose --env-file apps/api/.env.production -f docker-compose.production.yml config --quiet
docker compose --env-file apps/api/.env.production -f docker-compose.production.yml up -d --build
```

Compose مقدارهای داخل `env_file` کانتینر را برای interpolation خود Compose استفاده نمی‌کند؛ بنابراین استفاده صریح از `--env-file` در فرمان الزامی است، حتی اگر هر سرویس `env_file` داشته باشد.

## بررسی پس از استقرار

```powershell
docker compose --env-file apps/api/.env.production -f docker-compose.production.yml ps
docker compose --env-file apps/api/.env.production -f docker-compose.production.yml logs --tail 200 api
docker compose --env-file apps/api/.env.production -f docker-compose.production.yml logs --tail 200 scheduler
```

وضعیت Readiness باید از طریق Reverse Proxy یا داخل شبکه روی `/api/v1/health/ready` برابر HTTP 200 باشد.

## نکات عملیاتی مهم

- دیتابیس Production را به پورت عمومی Host منتشر نکنید.
- TLS باید در Reverse Proxy یا Load Balancer خاتمه یابد؛ Compose فعلی عمداً سرویس Web را روی پورت 3000 منتشر می‌کند و خودش گواهی TLS صادر نمی‌کند.
- پیش از هر Migration از دیتابیس Backup بگیرید و امکان Restore را به‌صورت دوره‌ای تمرین کنید.
- برای چند API replica، همه نمونه‌ها باید از DATABASE_URL و Secretهای یکسان استفاده کنند.
- در صورت انتقال Scheduler به چند نمونه، Email Outbox با `FOR UPDATE SKIP LOCKED` بین workerها تقسیم می‌شود؛ سایر jobهای Scheduler نیز باید قبل از scale-out جداگانه از نظر idempotency بررسی شوند.
- Email Outbox تحویل at-least-once دارد: اگر Provider ایمیل را قبول کند و Process پیش از ثبت وضعیت `sent` متوقف شود، احتمال ارسال دوباره همان ایمیل وجود دارد. توکن داخل ایمیل یک‌بارمصرف است.
- درگاه پرداخت واقعی هنوز متصل نیست؛ پیش از دریافت وجه باید Provider و Webhook signature verification واقعی پیاده‌سازی شوند.
- تست فشار ۱۰هزار حساب/کاربر هم‌زمان و ممیزی امنیتی مستقل پیش‌نیاز ادعای ظرفیت Production هستند.
