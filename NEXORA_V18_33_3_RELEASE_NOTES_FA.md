# NEXORA v18.33.3 — Task Relation Reads Outside Interactive Transactions

## چرا این اصلاح انجام شد؟
در تست محلی v18.33.2، عملیات ایجاد Task موفق بود اما هشدار `pg` باقی ماند:

```text
DeprecationWarning: Calling client.query() when the client is already executing a query
at PgTransaction.performIO
```

اسکن قبلی، گروه‌های صریح `Promise.all` روی Transaction Client را اصلاح کرده بود؛ اما مسیر `createTaskInTransaction` هنوز پس از ثبت Task، کل گراف روابط Task را با `include: taskInclude` از داخل Interactive Transaction می‌خواند. بارگذاری چند رابطه می‌تواند در لایه Prisma Adapter به چند Query روی همان اتصال Transaction تبدیل شود، حتی بدون وجود `Promise.all` در کد سرویس.

## اصلاحات
- `createTaskInTransaction` اکنون Task و اطلاعات Dependency تأییدشده را برمی‌گرداند و گراف کامل روابط را داخل Transaction نمی‌خواند.
- `createTask` پس از Commit، Task را با همان `taskInclude` قبلی از Prisma Client اصلی hydrate می‌کند.
- `createTaskWithSchedule` همچنان Task و ScheduleBlock را در یک Transaction ایجاد می‌کند؛ اطلاعات Dependency برای کنترل ترتیب پیش‌نیازها داخل Transaction به‌صورت Queryهای ترتیبی خوانده می‌شوند؛ گراف کامل Task پس از Commit بارگذاری می‌شود.
- `updateTask` نیز داخل Transaction فقط فیلدهای scalar موردنیاز برای ثبت رویداد و اعلان را می‌خواند و گراف کامل Task را پس از Commit بارگذاری می‌کند.
- ترتیب ورودی Dependencyها حفظ شده است.
- قفل‌های کاربر، بررسی مالکیت Dependency، جلوگیری از چرخه، کنترل ظرفیت، ثبت Audit/Workspace Event، و اتمیک بودن Task + Calendar حفظ شده‌اند.

## موارد بدون تغییر
- هیچ Prisma Migration جدیدی وجود ندارد.
- هیچ وابستگی npm یا متغیر محیطی جدیدی اضافه نشده است.
- فرانت‌اند، قرارداد API، Provider هوش مصنوعی و تنظیم GapGPT تغییر نکرده‌اند.
- نسخه Prisma و pg ارتقا داده نشده‌اند؛ ارتقای Major یا Release Candidate برای پنهان‌کردن هشدار انجام نشده است.

## اعتبارسنجی بسته‌بندی
- TypeScript syntax transpile برای `task.service.ts`: موفق.
- Full Typecheck و Vitest در محیط بسته‌بندی اجرا نشده‌اند؛ این محیط وابستگی‌های نصب‌شده پروژه را ندارد.
- نتیجه قطعی رفع هشدار باید روی PostgreSQL محلی با تست‌های Integration تأیید شود.

## دستورات PowerShell
از ریشه پروژه اجرا کنید:

```powershell
npm --prefix apps/api run typecheck

$env:NODE_OPTIONS="--trace-deprecation --stack-trace-limit=50"
npm --prefix apps/api test -- --no-file-parallelism tests/integration/ai.test.ts -t "executes a natural Persian task-creation request through the approval lifecycle"
Remove-Item Env:NODE_OPTIONS

npm --prefix apps/api test -- --no-file-parallelism tests/integration/tasks.test.ts
npm --prefix apps/api test -- --no-file-parallelism tests/integration/ai.test.ts -t "creates a task and linked calendar block for an exact time window after one approval|rolls back task creation when the linked calendar block conflicts"
```

اگر هشدار هنوز باقی بود، باید مسیر ثبت‌نام و خود `createTask` را جداگانه با همان `NODE_OPTIONS` اجرا کنیم تا مشخص شود هشدار در کدام Interactive Transaction ایجاد می‌شود؛ نباید صرفاً آن را نادیده گرفت یا با ارتقای Prisma به نسخه RC پنهان کرد.
