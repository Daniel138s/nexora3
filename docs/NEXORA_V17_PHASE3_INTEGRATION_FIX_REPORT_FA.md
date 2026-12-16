# گزارش بررسی و اصلاح Integration — NEXORA v17 / Phase 3

**تاریخ بررسی:** ۳ دسامبر ۲۰۲۶  
**سورس مبنا:** `NEXORA_v17_Phase3_Updated.zip`  
**دامنه:** بررسی سورس Backend و Frontend، قراردادهای My Work، تست‌ها و امکان اعتبارسنجی محیطی

## ۱. جمع‌بندی

سورس واقعی پروژه بررسی شد. ساختار اصلی شامل `apps/api`، `apps/web`، Prisma، ۲۴ فایل SQL Migration، دو Lockfile مستقل و تست‌های Backend و Frontend است.

در بررسی Integration صفحه My Work چند ناسازگاری واقعی بین پاسخ API و مصرف‌کننده Frontend پیدا شد. این موارد در کد اصلاح شدند. همچنین یک خطای Syntax در Navigation و یک استفاده نادرست از `ErrorState` اصلاح شد.

این گزارش به معنی تأیید Release یا Production Readiness نیست؛ اعتبارسنجی کامل به دلیل محدودیت محیط اجرا انجام نشده است.

## ۲. یافته‌های اصلی و اصلاحات

### ۲.۱ خطای Syntax در Navigation

فایل `apps/web/src/components/layout/nav-items.ts` شامل دو کاراکتر متنی `\\n` در میان تعریف آرایه بود؛ این مقدار newline واقعی نبود و TypeScript آن را به‌عنوان کاراکتر نامعتبر تشخیص می‌داد.

**اصلاح:** فایل با ساختار TypeScript معتبر و قالب‌بندی خواناتر بازنویسی شد و مسیر `/my-work` حفظ شد.

### ۲.۲ ناسازگاری قرارداد فهرست My Work

Backend در `GET /my-work/items` آرایه وظایف را در `data` و اطلاعات صفحه‌بندی را در `meta` جداگانه برمی‌گرداند. همچنین هر آیتم از فیلدهای `source` و `workspace.name` استفاده می‌کند.

Frontend قبلاً:

- خروجی `data` را مانند شیء دارای `items` مصرف می‌کرد؛
- به‌جای `source` از `sourceType` استفاده می‌کرد؛
- به‌جای `workspace.name` از `workspaceName` استفاده می‌کرد.

**اصلاح:** نوع‌های Frontend با قرارداد واقعی Backend هماهنگ شدند و Query اکنون خروجی را به شکل `{ items, meta }` می‌سازد. صفحه نیز از `source` و `workspace.name` استفاده می‌کند.

### ۲.۳ ناسازگاری آمار Overview

Backend آمار را زیر `tasks` برمی‌گرداند:

- `tasks.open`
- `tasks.personalOpen`
- `tasks.teamOpen`
- `tasks.overdue`

Frontend قبلاً فیلدهای سطح بالای متفاوتی مانند `totalOpenTasks` و `overdueTasks` را می‌خواند.

**اصلاح:** نوع `MyWorkOverview` و محاسبه شمارنده‌های صفحه با ساختار واقعی API هماهنگ شدند.

### ۲.۴ استفاده نادرست از ErrorState

کامپوننت مشترک `ErrorState` پراپرتی `error` و `onRetry` می‌پذیرد، اما صفحه My Work قبلاً `title` و `description` ارسال می‌کرد.

**اصلاح:** صفحه اکنون خطای Query را به `ErrorState` می‌دهد و امکان تلاش مجدد برای هر دو Query را فراهم می‌کند.

### ۲.۵ وضعیت محلی پیشنهاد پس از Reject

پس از رد موفق پیشنهاد، وضعیت محلی صفحه همچنان آن را `draft` نگه می‌داشت و دکمه Commit قابل نمایش باقی می‌ماند.

**اصلاح:** پس از Reject موفق، پیشنهاد از صفحه بسته می‌شود و در زمان اجرای Reject نیز کنترل مربوطه غیرفعال است.

### ۲.۶ پوشش تست Frontend

برای صفحه My Work تست Smoke مستقل در `apps/web/tests/pages.test.tsx` اضافه شد تا دریافت و نمایش یک Task شخصی از API واقعی بررسی شود.

### ۲.۷ اجرای Web Smoke Tests در CI

Workflow قبلی تست‌های Web را به API واقعی روی `localhost:4000` متصل می‌کرد، اما پیش از اجرای آن‌ها API را Start نمی‌کرد. در نتیجه مرحله Web Smoke در CI به سرویس در دسترس وابسته بود، بدون اینکه Workflow آن سرویس را راه‌اندازی کند.

**اصلاح:** مرحله Start کردن API و Poll کردن `/api/v1/health/ready` پیش از اجرای Web Smoke Tests اضافه شد و `TEST_API_ORIGIN` نیز به‌صورت صریح تنظیم شد.

## ۳. فایل‌های تغییرکرده

- `apps/web/src/components/layout/nav-items.ts`
- `apps/web/src/features/my-work/queries.ts`
- `apps/web/src/app/(app)/my-work/page.tsx`
- `apps/web/tests/pages.test.tsx`
- `.github/workflows/ci.yml`

فایل تولیدشده `apps/web/tsconfig.tsbuildinfo` نیز از بسته کاری حذف شد؛ این فایل خروجی Incremental TypeScript است و در `.gitignore` قرار دارد، بنابراین نباید به‌عنوان سورس نگهداری شود.

هیچ تغییری در Prisma Schema یا Migrationها در این مرحله اعمال نشد.

## ۴. اعتبارسنجی انجام‌شده

| بررسی | نتیجه |
|---|---|
| استخراج و Inventory سورس | انجام شد |
| بررسی قراردادهای API و Frontend برای My Work | انجام شد |
| TypeScript/TSX Syntax Parse برای ۳۴۹ فایل | موفق؛ صفر خطای Syntax پس از اصلاح (با TypeScript سراسری 5.8.3؛ نسخه قفل‌شده پروژه 5.9.3 است) |
| API Typecheck کامل | مسدود؛ `@types/node` و وابستگی‌ها نصب نیستند |
| Web Typecheck کامل | مسدود؛ وابستگی‌هایی مانند `next`، `react` و `lucide-react` نصب نیستند |
| نصب وابستگی‌ها | انجام نشد؛ دسترسی به npm registry با خطای DNS `EAI_AGAIN` مواجه شد |
| نسخه Node موردنیاز | پروژه `22.22.2` می‌خواهد؛ محیط فعلی `22.16.0` است |
| Prisma Validate / Generate | اجرا نشد؛ Prisma CLI و وابستگی‌ها نصب نیستند |
| Migration روی PostgreSQL تست | اجرا نشد؛ Docker و PostgreSQL در محیط موجود نیستند |
| API Unit / Integration Tests | اجرا نشد |
| Frontend Vitest | اجرا نشد |
| API / Next Build | اجرا نشد |

**نکته:** اجرای Syntax Parse جایگزین Typecheck نیست. هیچ تست، Migration یا Build اجرا‌نشده‌ای موفق اعلام نمی‌شود.

## ۵. وضعیت فازها پس از این بررسی

- **Phase 0:** اصلاحات گزارش‌شده در سورس موجودند؛ اعتبارسنجی کامل هنوز لازم است.
- **Phase 1:** ماژول Unified Work و تست‌های Backend موجودند؛ اجرای کامل تست‌ها لازم است.
- **Phase 2:** موتور Unified Scheduling و Migration پیشنهادها موجودند؛ Prisma و تست‌های دیتابیس باید اجرا شوند.
- **Phase 3:** چند نقص قطعی Integration در Frontend اصلاح و تست Smoke اضافه شد؛ Typecheck، Vitest و Next Build هنوز تأیید نشده‌اند.
- **Phase 4:** هنوز شروع نشده است؛ شروع آن باید پس از تثبیت و اعتبارسنجی فازهای قبلی باشد.

## ۶. گام‌های لازم در محیط توسعه

از ریشه پروژه:

```bash
nvm install 22.22.2
nvm use 22.22.2
docker compose up -d
```

سپس `.env` را بر اساس `apps/api/.env.example` بسازید و `TEST_DATABASE_URL` را فقط به دیتابیس تست `nexora_test` متصل کنید.

اعتبارسنجی Backend:

```bash
cd apps/api
npm ci
npx prisma validate
npm run db:generate
npm run typecheck
npm test
```

اعتبارسنجی Frontend:

```bash
cd ../web
npm ci
npm run typecheck
npm run test:smoke
npm run build
```

در پایان، تست دستی My Work با کاربری عضو چند Workspace انجام شود: نمایش Taskهای شخصی و تیمی، شمارنده‌ها، فیلترها، ساخت پیشنهاد، مقایسه سناریوها، Commit و بررسی ذخیره ScheduleBlock در Workspace مبدأ Task.

## ۷. معیار خروج

Phase 0 تا Phase 3 فقط پس از اجرای موفق Typecheck، تست‌های مرتبط، Prisma Generate/Validate، Migration روی دیتابیس تست، Build و سناریوی پذیرش دستی قابل تأیید هستند. تا آن زمان وضعیت پروژه **در حال تثبیت و اعتبارسنجی** است.
