# NEXORA v18.3 — Phase 2 / Step 2 Delivery Report

تاریخ: 2026-12-04  
مبنای توسعه: NEXORA v18.3 + گزارش `PHASE2_ARCHITECTURE_AUDIT_FA.md`

## وضعیت تحویل

**پیاده‌سازی بخش اصلی Step 2 انجام شده است؛ اما این مرحله هنوز از نظر تست کامل پروژه و اجرای Migration در محیط واقعی تأیید نهایی نشده است.**

تمرکز این تحویل روی یکپارچه‌سازی مسیر برنامه‌ریزی تقویم با My Work، اعمال یک سیاست مشترک برای ثبت زمان دقیق، اصلاح محاسبه ظرفیت تیم و رعایت حریم خصوصی تقویم اعضا بوده است.

## 1. Unified Planning در Calendar و My Work

- Auto Schedule در صفحه Calendar اکنون از APIهای پایدار `My Work Plan` استفاده می‌کند.
- پیشنهاد برنامه‌ریزی شامل تسک‌های شخصی و تسک‌های تخصیص‌یافته از Workspaceهای تیمی است؛ تسک‌های تیمی فقط در محدوده دسترسی و مالکیت فعلی کاربر وارد برنامه می‌شوند.
- پیشنهاد قبل از اعمال به‌صورت Draft ذخیره می‌شود و فقط پس از تأیید کاربر به Calendar نوشته می‌شود.
- کاربر می‌تواند تسک‌های موردنظر را انتخاب کند. انتخاب در سطح Task انجام می‌شود تا بلوک‌های یک Task به‌صورت ناقص انتخاب نشوند.
- Commit سمت سرور انتخاب بلوک‌ها را اعتبارسنجی می‌کند و برای هر Task تمام بلوک‌های همان Task را با هم می‌پذیرد یا رد می‌کند.
- Idempotency نتیجه Commit، سناریو و انتخاب بلوک‌ها را نیز در نظر می‌گیرد.
- اگر کاربر یک Task وابسته را انتخاب کند، پیش‌نیاز ناتمام باید در همان انتخاب یا در برنامه موجود، قبل از آن قرار گرفته باشد.
- Calendar اکنون ScheduleBlockهای خود کاربر را از تمام Workspaceهایی که هنوز عضو آن‌هاست نمایش می‌دهد. ویرایش و حذف همچنان با دسترسی Workspace واقعی همان Block کنترل می‌شود.
- عملیات Sweep برای علامت‌گذاری بازه‌های گذشته نیز در تمام Workspaceهای مجاز کاربر انجام می‌شود.

## 2. Shared Exact-Time Scheduling Policy

ماژول جدید `schedule-policy.ts` سیاست واحدی برای ثبت زمان دقیق ایجاد می‌کند و در این مسیرها استفاده می‌شود:

- ثبت Block در Calendar قدیمی
- ثبت دستی Block در My Work
- Commit برنامه پیشنهادی My Work
- جابه‌جایی یا فعال‌سازی مجدد Block موجود

قواعد مشترک:

- Block باید در محدوده Availability تنظیم‌شده کاربر باشد.
- Block نباید از نیمه‌شب محلی عبور کند.
- طول هر Block حداکثر ۱۲ ساعت است.
- Block برنامه‌ریزی‌شده باید در آینده شروع شود.
- ظرفیت روزانه با احتساب Blockهای موجود، رویدادهای تقویم متصل و Blockهای جدید کنترل می‌شود.
- بازه‌های هم‌پوشان بین Calendar و Schedule فقط یک بار در ظرفیت محاسبه می‌شوند.
- سناریوی `lighter_load` همچنان سقف سخت‌گیرانه‌تر ۸۵٪ را رعایت می‌کند.
- پنجره‌های Availability مجاور یا هم‌پوشان قبل از بررسی ادغام می‌شوند.
- مرزهای دقیقه/ثانیه و پایان روز محلی نیز در اعتبارسنجی لحاظ می‌شوند.
- اعتبارسنجی Dependency در مسیرهای Create، Update و Commit از یک تابع مشترک استفاده می‌کند؛ پیش‌نیاز باید تکمیل شده یا قبل از Task وابسته زمان‌بندی شده باشد.

## 3. Timezone و Planning Horizon

دو تابع مشترک در `common/utils/time.ts` اضافه شده است:

- `planningHorizonEnd`: پایان افق برنامه‌ریزی را بر اساس روزهای تقویمی محلی محاسبه می‌کند.
- `addLocalDaysToInstant`: زمان محلی را هنگام افزودن روزها حفظ می‌کند.

این تغییر از جابه‌جایی یک‌ساعته یا خطای مرز روز در عبور از DST جلوگیری می‌کند. مسیرهای Scheduler و My Work از محاسبه قبلی مبتنی بر جمع‌کردن ثابت ۲۴ ساعت استفاده نمی‌کنند.

## 4. Team Capacity & Privacy

- ظرفیت تیم دیگر از ScheduleBlockهای Workspace شخصی اعضا استفاده نمی‌کند.
- فقط Blockهای همان Team Workspace در محاسبه ظرفیت تیم لحاظ می‌شوند.
- رویدادهای تقویم خارجی فقط وقتی در ظرفیت تیم استفاده می‌شوند که عضو، اشتراک ظرفیت را صراحتاً فعال کرده باشد و اتصال تقویم به همان Workspace مربوط باشد.
- هیچ عنوان، توضیح یا مکانی از رویدادهای شخصی به خروجی ظرفیت تیم ارسال نمی‌شود؛ فقط بازه‌های Busy و شمار رویدادها برای محاسبه داخلی استفاده می‌شوند.
- گزینه `shareAvailabilityWithWorkspace` به تنظیمات کاربر اضافه شده و مقدار پیش‌فرض آن `false` است.
- تغییر وضعیت این رضایت با رویداد `workspace_availability_sharing_changed` ثبت می‌شود.
- تغییر این تنظیم، Cache ظرفیت تیم و صفحه Analytics را در Frontend بی‌اعتبار می‌کند.
- وضعیت `not_shared` از `not_configured` جدا شده است تا عدم اشتراک به‌اشتباه به‌عنوان ظرفیت آزاد تعبیر نشود.
- زمان تخمینی Taskهای باز با زمان Blockهای آینده همان Task دوباره‌شماری نمی‌شود.
- Taskهای دارای Deadline بعد از افق محلی هفت‌روزه، به‌عنوان تقاضای فوری همین هفته وارد بخش Unplanned Demand نمی‌شوند؛ Taskهای بدون Deadline به‌صورت محافظه‌کارانه در تقاضای باقی‌مانده لحاظ می‌شوند.
- Busy time از اجتماع بازه‌ها محاسبه می‌شود تا Calendar Event و ScheduleBlock هم‌پوشان دوباره شمرده نشوند.
- رویدادهای تقویم خارج از ساعات Availability در ظرفیت کاری هفتگی محاسبه نمی‌شوند؛ فقط بخش هم‌پوشان با ساعات کاری به‌عنوان Busy time لحاظ می‌شود.

## 5. Migration

فایل Migration جدید:

`apps/api/prisma/migrations/20261204180000_workspace_availability_sharing/migration.sql`

این Migration ستون زیر را به `UserPreference` اضافه می‌کند:

- `shareAvailabilityWithWorkspace BOOLEAN NOT NULL DEFAULT FALSE`

Migration در محیط واقعی اجرا نشده است.

## 6. فایل‌های تغییرکرده

### Backend

- `apps/api/src/common/utils/time.ts`
- `apps/api/src/common/utils/time.test.ts`
- `apps/api/src/modules/schedule/schedule-policy.ts` (جدید)
- `apps/api/src/modules/schedule/schedule-policy.test.ts` (جدید)
- `apps/api/src/modules/schedule/schedule.service.ts`
- `apps/api/src/modules/schedule/schedule.schema.ts`
- `apps/api/src/modules/schedule/schedule.routes.ts`
- `apps/api/src/modules/my-work/scheduling.service.ts`
- `apps/api/src/modules/my-work/scheduling.schema.ts`
- `apps/api/src/modules/my-work/scheduling.schema.test.ts` (جدید)
- `apps/api/src/modules/my-work/my-work.controller.ts`
- `apps/api/src/modules/analytics/analytics.service.ts`
- `apps/api/src/modules/analytics/capacity.util.ts`
- `apps/api/src/modules/analytics/capacity.util.test.ts`
- `apps/api/src/modules/users/user.schema.ts`
- `apps/api/src/modules/users/user.service.ts`
- `apps/api/src/modules/ai/chat-prefetch.ts`
- `apps/api/prisma/schema.prisma`
- `apps/api/prisma/migrations/20261204180000_workspace_availability_sharing/migration.sql` (جدید)

### Frontend

- `apps/web/src/lib/api/types.ts`
- `apps/web/src/features/my-work/queries.ts`
- `apps/web/src/features/schedule/queries.ts`
- `apps/web/src/features/settings/queries.ts`
- `apps/web/src/components/tasks/auto-schedule-dialog.tsx`
- `apps/web/src/app/(app)/settings/page.tsx`
- `apps/web/src/components/product/team-page.tsx`

## 7. تست و اعتبارسنجی انجام‌شده

| بررسی | نتیجه |
|---|---|
| Parse نحوی ۲۴ فایل TypeScript/TSX تغییرکرده | موفق؛ بدون Parse Error |
| تست مستقل Planning Horizon در DST | موفق؛ ۳ Assertion |
| تست مستقل Shared Schedule Policy و Dependency Ordering | موفق؛ ۱۵ Assertion |
| تست مستقل Task Capacity Accounting و Calendar Clipping | موفق؛ ۵ Assertion |
| تست کامل Vitest پروژه | اجرا نشد |
| API Typecheck کامل | اجرا نشد |
| Web Typecheck و Build | اجرا نشد |
| Prisma Generate / Validate | اجرا نشد |
| Migration روی PostgreSQL | اجرا نشد |

### علت محدودیت تست کامل

- نسخه محیط اجرا Node `22.16.0` است، درحالی‌که `apps/api` و `apps/web` حداقل Node `22.22.2` می‌خواهند.
- نصب وابستگی‌های API با `npm ci` در این محیط کامل نشد و اجرای Offline نیز به‌دلیل نبود پکیج `zod` در Cache متوقف شد.
- Prisma Client تولیدشده و PostgreSQL قابل استفاده در این محیط وجود نداشت.

تست‌های مستقل بالا با Transpile کردن توابع TypeScript و اجرای مستقیم منطق‌های خالص انجام شده‌اند؛ این تست‌ها جایگزین Typecheck، Vitest، Integration Test یا اجرای واقعی Migration نیستند.

## 8. مراحل لازم برای تأیید نهایی در محیط توسعه

با Node `22.22.2` یا بالاتر و دسترسی به Registry و PostgreSQL:

```bash
cd apps/api
npm ci
npm run db:generate
npm run typecheck
npm test
npm run db:deploy
npm run build
```

سپس در Frontend:

```bash
cd apps/web
npm ci
npm run typecheck
npm run build
```

## 9. موارد باقی‌مانده

این تحویل به معنی تکمیل کل Phase 2 نیست. موارد زیر همچنان در گام‌های بعدی قرار دارند:

- توزیع هوشمند تقاضای Taskهای بلندمدت بر اساس Deadline، اولویت و ظرفیت روزانه، به‌جای اتکای محافظه‌کارانه به مجموع تخمین‌ها
- کالیبراسیون دقیق‌تر Remaining Effort از روی Focus Session و Actual Duration
- ظرفیت تیم در افق‌های ماهانه و فصلی
- Goals و OKR کامل
- Adaptive Rescheduling کامل با چند سناریوی قابل بازگشت
- Team Allocation Intelligence و رضایت/مهارت اعضا
- Project Risk Prediction و تاریخ تکمیل احتمالی
- تست بار و Benchmark برای Workspaceهای بزرگ و حدود ۱۰ هزار کاربر

**نتیجه:** هسته Calendar/My Work اکنون از مسیر یکپارچه برنامه‌ریزی استفاده می‌کند و سیاست ظرفیت/Availability برای ثبت دقیق زمان مشترک شده است. قبل از استقرار، اجرای Migration و تأیید کامل Typecheck، Test و Build الزامی است.
