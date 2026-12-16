# NEXORA v18.33.2 — PostgreSQL Transaction Query Serialization Repair

## خلاصه
این نسخه یک اصلاح پایداری بک‌اند بر پایه v18.33.1 است. هشدار `DeprecationWarning` در `pg` درباره اجرای `client.query()` هنگام اجرای Query دیگر، با حذف اجرای موازی Queryها روی یک Prisma Interactive Transaction هدف قرار گرفته است.

## اصلاحات اصلی
- هر ۸ محل اجرای `Promise.all` روی Transaction Client در ۵ فایل بک‌اند به اجرای ترتیبی Queryها تبدیل شد.
- اصلاحات در Routine، Task + Calendar، Schedule Policy، Schedule و My Work اعمال شدند.
- ترتیب و فیلترهای Queryها، بررسی تعارض‌های تقویم، قفل‌گذاری کاربر و مرزهای Transaction حفظ شده‌اند.
- اجرای موازی Queryهایی که از Prisma Client اصلی و خارج از Interactive Transaction استفاده می‌کنند دست‌نخورده باقی مانده است.
- هیچ تغییری در فرانت‌اند، قرارداد API، منطق تأیید AI یا Provider مدل ایجاد نشده است.

## سازگاری
- بر پایه NEXORA v18.33.1
- بدون Prisma Migration جدید
- بدون وابستگی npm جدید
- بدون متغیر محیطی جدید
- GapGPT Only و تنظیمات Provider فعلی حفظ شده‌اند.

## اعتبارسنجی در محیط بسته‌بندی
- TypeScript syntax/transpile parse برای ۳۸۵ فایل `.ts` و `.tsx`: موفق، بدون خطای نحوی.
- اسکن AST تمام Callbackهای `prisma.$transaction`: هیچ `Promise.all`، `Promise.allSettled`، `Promise.any` یا `Promise.race` داخل Callbackهای Transaction باقی نمانده است.
- Full Typecheck و Vitest در محیط بسته‌بندی اجرا نشدند؛ نصب وابستگی‌ها با `npm ci` در این محیط Timeout شد و Node موجود `22.16.0` است، درحالی‌که پروژه طبق `.nvmrc` به `22.22.2` نیاز دارد. تست‌های دیتابیسی باید روی محیط توسعه اجرا شوند.

## دستورات پیشنهادی برای PowerShell
ابتدا از ریشه پروژه:

```powershell
node -v
npm --prefix apps/api ci
npm --prefix apps/api run typecheck

npm --prefix apps/api test -- --no-file-parallelism tests/integration/ai.test.ts -t "executes a natural Persian task-creation request through the approval lifecycle"
npm --prefix apps/api test -- --no-file-parallelism tests/integration/routines.test.ts
npm --prefix apps/api test -- --no-file-parallelism tests/integration/schedule.test.ts
npm --prefix apps/api test -- --no-file-parallelism tests/integration/my-work-scheduling.test.ts
npm --prefix apps/api test -- --no-file-parallelism tests/integration/tasks.test.ts

npm --prefix apps/api test
```

برای بررسی مجدد هشدار `pg`، همان تست Integration قبلی را با `NODE_OPTIONS="--trace-deprecation --stack-trace-limit=50"` اجرا کنید. انتظار می‌رود این مسیر دیگر به علت Queryهای موازی روی Transaction Client هشدار ایجاد نکند؛ نتیجه نهایی باید در محیط PostgreSQL محلی تأیید شود.
