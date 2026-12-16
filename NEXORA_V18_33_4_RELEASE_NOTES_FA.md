# NEXORA v18.33.4 — Task Transaction Hydration Hotfix

این نسخه یک Hotfix محدود برای رفع مسیرهای Relation Hydration در Task Service است که می‌توانست هنگام استفاده از PostgreSQL driver adapter باعث هشدار زیر شود:

`DeprecationWarning: Calling client.query() when the client is already executing a query`

## تغییرات

- `listTasks`: خواندن لیست Task با گراف کامل روابط دیگر داخل Prisma Batch Transaction اجرا نمی‌شود. خواندن صفحه و شمارش کل به‌صورت دو Query مستقل روی Pool اجرا می‌شوند؛ در نتیجه relation loading روی اتصال اختصاصی یک Transaction pin نمی‌شود.
- `deleteTask`: بررسی تسک‌های وابسته دیگر از `TaskDependency.findMany` همراه با nested relation select استفاده نمی‌کند. به‌جای آن، Taskها با یک relation filter دیتابیسی و scalar select خوانده می‌شوند؛ بررسی وابستگی همچنان داخل همان Transaction و اتمیک باقی می‌ماند.
- تست Regression فهرست Taskها گسترش یافت تا وجود Project، Dependency و `_count` در پاسخ حفظ شود.
- تست حذف Prerequisite اکنون حفظ عنوان تسک وابسته در پیام Conflict را نیز بررسی می‌کند.
- Runtime AI version به `18.33.4` همگام شد.

## سازگاری و مهاجرت

- Prisma Schema تغییری نکرده است.
- Prisma Migration جدید لازم نیست.
- وابستگی npm جدیدی اضافه نشده است.
- Frontend و قراردادهای API تغییر نکرده‌اند.
- امنیت Workspace و فیلترهای مالکیت حفظ شده‌اند.

## اعتبارسنجی

در محیط ساخت این بسته، نصب وابستگی‌ها با `npm ci` به Timeout خورد؛ Node موجود نیز `22.16.0` بود، در حالی که پروژه حداقل `22.22.2` می‌خواهد. بنابراین Vitest و Typecheck در این محیط اجرا نشده‌اند و این نسخه باید روی محیط توسعه پروژه اعتبارسنجی شود.

## تست پیشنهادی روی Windows PowerShell

```powershell
node --version
npm --prefix apps/api ci
npm --prefix apps/api run db:generate
npm --prefix apps/api test -- --no-file-parallelism tests/integration/tasks.test.ts
npm --prefix apps/api run typecheck
```

برای تشخیص مجدد هشدار با Stack Trace:

```powershell
$env:NODE_OPTIONS="--trace-deprecation --stack-trace-limit=50"
npm --prefix apps/api test -- --no-file-parallelism tests/integration/tasks.test.ts
Remove-Item Env:NODE_OPTIONS
```

از دیتابیس تست مجزا (`TEST_DATABASE_URL`) استفاده کن؛ دیتابیس توسعه را برای Integration Test پاک‌سازی نکن.
