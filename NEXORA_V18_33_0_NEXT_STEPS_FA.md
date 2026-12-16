# NEXORA v18.33.0 — راه‌اندازی و گام‌های بعدی

این راهنما برای اجرای نسخه کامل پروژه روی Windows / PowerShell نوشته شده است. تنظیمات محلی این بسته فقط از GapGPT استفاده می‌کند.

## 1) پیش‌نیازها

- Node.js نسخه `22.22.2` یا بالاتر؛ نسخه دقیق پروژه در `.nvmrc` مشخص شده است.
- PostgreSQL 16 یا Docker Desktop.
- کلید API معتبر GapGPT.

نسخه Node را بررسی کن:

```powershell
node -v
```

اگر نسخه کمتر از `22.22.2` است، ابتدا Node را به نسخه موردنیاز ارتقا بده؛ نصب وابستگی‌ها و اجرای تست‌ها را با نسخه قدیمی ادامه نده.

## 2) ساخت فایل محیطی محلی

از ریشه پروژه اجرا کن:

```powershell
Copy-Item apps/api/.env.example apps/api/.env
notepad apps/api/.env
```

در فایل `apps/api/.env` این سه مورد را بررسی کن:

1. `JWT_ACCESS_SECRET`: مقدار نمونه را با Secret تصادفی مستقل جایگزین کن. برای ساخت آن اجرا کن:

   ```powershell
   node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
   ```

2. `GAPGPT_API_KEY`: کلید واقعی خودت را وارد کن. این کلید فقط در بک‌اند قرار می‌گیرد؛ هرگز آن را در فرانت‌اند، Git یا فایل ZIP منتشر نکن.
3. `DATABASE_URL` و `TEST_DATABASE_URL`: هر دو باید با PostgreSQL خودت سازگار باشند و دیتابیس تست باید نامی شامل `test` داشته باشد.

**نکته دیتابیس:** فایل محلی ارائه‌شده مطابق تنظیم فعلی تو از رمز `dan` استفاده می‌کند. اما `docker-compose.yml` پروژه برای دیتابیس تازه از رمز `postgres` استفاده می‌کند. اگر PostgreSQL را با Docker Compose همین پروژه از صفر اجرا می‌کنی، در هر دو URL مقدار `dan` را به `postgres` تغییر بده. اگر از PostgreSQL فعلی خودت استفاده می‌کنی و رمز آن `dan` است، مقدارها را تغییر نده.

## 3) اطمینان از GapGPT-only بودن

این مقادیر را تغییر نده مگر اینکه عمداً تصمیم به تغییر معماری بگیری:

```env
AI_PROVIDER=gapgpt
GAPGPT_BASE_URL=https://api.gapgpt.app/v1
GAPGPT_MODEL=gpt-5.6-terra
AI_FALLBACK_PROVIDERS=
AI_CHAT_FAST_MODEL=
AI_CHAT_BALANCED_MODEL=
AI_CHAT_REASONING_MODEL=
```

معنی این تنظیم: فقط GapGPT فراخوانی می‌شود؛ در صورت قطع بودن یا خطای GapGPT، سیستم به Provider دیگری سوییچ نمی‌کند و خطا را برمی‌گرداند. کد Adapterهای دیگر در سورس برای توسعه‌های احتمالی آینده باقی مانده، اما در این تنظیم محلی فعال نیستند.

قیمت توکن‌ها در فایل روی صفر و کاتالوگ قیمت خالی است؛ این یعنی تعرفه هنوز ثبت نشده، نه اینکه استفاده رایگان باشد. پس از دریافت تعرفه دقیق مدل از پنل GapGPT، مقادیر قیمت را وارد کن.

## 4) نصب وابستگی‌ها و دیتابیس

اگر از Docker برای PostgreSQL تازه استفاده می‌کنی، ابتدا در ریشه پروژه اجرا کن:

```powershell
docker compose up -d
```

سپس وابستگی‌ها را جداگانه نصب کن؛ پروژه دو lockfile مستقل دارد و در ریشه `package-lock.json` ندارد:

```powershell
npm --prefix apps/api ci
npm --prefix apps/web ci
```

بعد Migrationها و Prisma Client را اجرا کن:

```powershell
npm --prefix apps/api run db:deploy
npm --prefix apps/api run db:generate
```

## 5) تست اتصال GapGPT

از ریشه پروژه اجرا کن:

```powershell
npm --prefix apps/api run ai:diagnose:gapgpt
```

این تست واقعی و احتمالاً مشمول هزینه/سهمیه است. دو قابلیت را بررسی می‌کند: Structured Output و Tool Calling. کلید API چاپ نمی‌شود. اگر تست شکست خورد، کلید، اعتبار حساب، دسترسی مدل `gpt-5.6-terra` و آدرس Base URL را بررسی کن.

## 6) اجرای NEXORA

هر دستور را در یک پنجره جداگانه PowerShell و از ریشه پروژه اجرا کن:

```powershell
npm run dev:api
```

```powershell
npm run dev:worker
```

```powershell
npm run dev:scheduler
```

```powershell
npm run dev:web
```

سپس وارد `http://localhost:3000` شو. برای اجرای AI و عملیات Agent، API، Worker و Scheduler باید در حال اجرا باشند.

## 7) اعتبارسنجی نسخه و بهینه‌سازی Context

ابتدا بررسی آفلاین Phase 54.2 را اجرا کن؛ این دستور Provider را صدا نمی‌زند و دیتابیس را تغییر نمی‌دهد:

```powershell
npm --prefix apps/api run ai:context:check
```

سپس بررسی‌های کد را اجرا کن:

```powershell
npm --prefix apps/api run typecheck
npm --prefix apps/api test -- tests/unit/chat-context-budget.test.ts tests/unit/chat-model-routing.test.ts tests/unit/ai-prompts.test.ts tests/unit/chat-history.test.ts tests/unit/chat-context-router.test.ts
npm --prefix apps/web run typecheck
npm --prefix apps/web run test:smoke
```

برای Full API Test Suite، مطمئن شو `TEST_DATABASE_URL` به دیتابیس جداگانه `nexora_test` اشاره می‌کند؛ تست‌های Integration داده‌های آن دیتابیس را پاک و دوباره ایجاد می‌کنند:

```powershell
npm --prefix apps/api test
```

در پایان Build هر دو بخش را بررسی کن:

```powershell
npm --prefix apps/api run build
npm --prefix apps/web run build
```

## 8) Benchmark زنده (اختیاری)

فقط پس از موفقیت تست تشخیصی و وقتی آماده مصرف اعتبار هستی، Benchmark کوتاه را اجرا کن:

```powershell
npm --prefix apps/api run ai:benchmark:conversation -- --live --suite=smoke
```

این Benchmark به GapGPT درخواست واقعی می‌فرستد و ممکن است هزینه داشته باشد. برای مقایسه مصرف توکن، مجموع `providerInputTokens` و `providerOutputTokens` را در تمام Roundهای هر درخواست بررسی کن؛ تخمین کاراکترمحور صرفاً تقریبی است.

## 9) بعد از راه‌اندازی چه کار کنیم؟

ترتیب پیشنهادی برای ادامه توسعه:

1. ابتدا تست‌های محلی و تشخیصی بالا را بدون تغییر کد کامل کن و خطاها را ثبت کن.
2. سناریوهای واقعی فارسی را در Chat تست کن: ساخت Task، زمان‌بندی در Calendar، پیگیری سؤال تکمیلی، تغییر زمان، لغو عملیات و تأیید عملیات نوشتنی.
3. برای هر سناریو بررسی کن که عملیات واقعاً در دیتابیس و UI ثبت شده باشد؛ صرف پاسخ متنی AI به معنی اجرای موفق نیست.
4. پس از پایدار شدن اجرای ابزارها، Benchmark یکسان را چند بار اجرا کن و کیفیت، زمان پاسخ و مجموع توکن‌ها را مقایسه کن.
5. قبل از Production، تنظیمات Production را جداگانه از فایل ریشه `.env.example` بساز؛ فایل محلی `apps/api/.env.example` برای توسعه است و نباید مستقیماً به‌عنوان تنظیم Production استفاده شود.

**مهم:** فایل ZIP شامل Secret واقعی نیست. `apps/api/.env` را خودت بساز و هیچ‌وقت آن را برای من یا در مخزن عمومی ارسال نکن. اگر خطایی دیدی، متن خطا و Stack Trace را بدون API Key، رمز دیتابیس و Secret بفرست.
