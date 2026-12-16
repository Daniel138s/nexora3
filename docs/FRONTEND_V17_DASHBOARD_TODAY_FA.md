# NEXORA v17 — Frontend Step 1: Dashboard & Today

## هدف این مرحله

در این مرحله تجربه روزانه NEXORA به دو سطح روشن تقسیم شد:

- **Overview / Dashboard:** نمای مدیریتی از کارهای باز شخصی و تیمی، تقویم فضای کاری فعلی، پروژه‌ها، هدف‌ها و فعالیت‌های اخیر.
- **Today:** فضای اجرایی روزانه که وظایف قابل‌دسترسی، بازه‌های زمان‌بندی‌شده، رویدادهای تقویم، کارهای عقب‌افتاده و مسیر بازبرنامه‌ریزی را کنار هم قرار می‌دهد.

## تغییرات پیاده‌سازی‌شده

### 1. Dashboard جدید

- بازطراحی سلسله‌مراتب بصری صفحه Overview با هدر، Hero و کارت‌های شاخص.
- نمایش شمار کلی وظایف باز در تمام Workspaceهای مجاز کاربر از `GET /my-work/overview`.
- تفکیک تعداد کارهای شخصی و تیمی.
- نمایش کارهای دارای اولویت از Unified My Work به‌جای اتکا به فهرست Task فضای کاری انتخاب‌شده.
- تکمیل وظیفه از Dashboard با همان Task اصلی و Mutation موجود.
- نمایش برنامه و رویدادهای تقویم فضای کاری فعلی با تشخیص رویداد خارجی و لینک تقویم.
- نمایش هدف‌ها، پیشرفت پروژه‌ها و فعالیت‌های اخیر.
- محاسبه زمان تقویمی با ادغام بازه‌های هم‌پوشان تا مدت جلسه‌های هم‌زمان دوبار شمرده نشود.
- حالت‌های Loading، Error، Retry و Empty برای بخش‌های اصلی.

### 2. صفحه جدید Today

مسیر جدید: `/today`

- ترکیب کارهای شخصی و تیمی از Unified My Work.
- نمایش کارهایی که موعد، زمان شروع یا ScheduleBlock آن‌ها در روز جاری است.
- نمایش کارهای تکمیل‌شده امروز بر اساس `completedAt` و تاریخ محلی کاربر، در صورتی که به برنامه روز مربوط باشند.
- نمایش ScheduleBlockهای مرتبط با Taskهای قابل‌دسترسی در Workspaceهای مختلف.
- نمایش رویدادهای تقویم متصل که از Dashboard فضای کاری انتخاب‌شده دریافت می‌شوند.
- حذف ScheduleBlock تکراری با شناسه یکسان هنگام ترکیب منابع.
- نمایش فهرست تمرکز، کارهای عقب‌افتاده و مسیر دسترسی به Replanning.
- تکمیل Task با بررسی Permission موجود در داده My Work.
- رعایت Timezone کاربر در تشخیص روز، تاریخ و ساعت.

### 3. Navigation

- افزودن مقصد Today به Sidebar.
- افزودن Today به Mobile Navigation و حفظ پنج مقصد اصلی موبایل.
- افزودن ترجمه فارسی و انگلیسی برای عنوان Today.

### 4. قرارداد داده

- گسترش `MyWorkItemsFilters` برای پشتیبانی از `status=all`.
- افزودن `completedAt` به نوع `MyWorkItem` مطابق پاسخ Backend.
- تعریف `DashboardCalendarEntry` برای شکل واقعی داده تقویم Dashboard شامل `kind`, `source`, `isAllDay`, `location` و `htmlLink`.
- تفکیک Cache مربوط به Dashboard بر اساس Workspace انتخاب‌شده تا با تغییر Workspace، اطلاعات تقویم قبلی نمایش داده نشود.

### 5. طراحی و واکنش‌گرایی

- افزودن لایه مستقل `product-refresh-v17.css` بدون حذف استایل‌های قبلی.
- پشتیبانی از Light و Dark Theme.
- پشتیبانی از RTL و LTR با استفاده از logical properties.
- طراحی Breakpointهای Desktop، Tablet و Mobile.
- رعایت `prefers-reduced-motion`.

## فایل‌های اصلی تغییرکرده

- `apps/web/src/components/product/dashboard-page.tsx`
- `apps/web/src/components/product/today-page.tsx` (جدید)
- `apps/web/src/components/product/product-pages.tsx`
- `apps/web/src/app/(app)/today/page.tsx` (جدید)
- `apps/web/src/app/layout.tsx`
- `apps/web/src/app/product-refresh-v17.css` (جدید)
- `apps/web/src/features/my-work/queries.ts`
- `apps/web/src/lib/api/types.ts`
- `apps/web/src/components/layout/nav-items.ts`
- `apps/web/src/components/layout/sidebar.tsx`
- `apps/web/src/components/layout/mobile-nav.tsx`
- `apps/web/tests/pages.test.tsx`
- `apps/web/tests/app-shell-accessibility.test.tsx`

## محدوده داده و محدودیت‌های شناخته‌شده

- `GET /my-work/items` در این صفحات حداکثر ۱۰۰ آیتم در هر Query دریافت می‌کند. در صورت بیشتر بودن تعداد Taskها، Today هشدار می‌دهد که برای مشاهده همه موارد باید به My Work رفت. شمارنده‌های Overview از API تجمیعی مستقل دریافت می‌شوند و محدود به ۱۰۰ آیتم نیستند.
- تقویم خارجی و ScheduleBlockهای مستقل Dashboard از Workspace انتخاب‌شده دریافت می‌شوند؛ ScheduleBlockهای مرتبط با Taskهای قابل‌دسترسی در Workspaceهای دیگر نیز در Today از داده Unified My Work اضافه می‌شوند. برای همگام‌سازی کامل رویدادهای خارجی تمام Workspaceها، API تجمیعی جداگانه لازم است و در این مرحله ساخته نشده است.
- شاخص پیشرفت Today بر اساس Taskهای تکمیل‌شده امروز است که تاریخ شروع، موعد یا بازه زمان‌بندی‌شده آن‌ها به امروز مربوط باشد؛ این شاخص نباید معادل درصد پیشرفت کل روز یا ظرفیت مصرف‌شده تلقی شود.
- Dashboard و Today از APIهای موجود استفاده می‌کنند و API یا جدول جدیدی در Backend ایجاد نشده است.

## تست‌ها و اعتبارسنجی

- تست Smoke صفحه Overview به متن‌ها و ساختار جدید به‌روزرسانی شد.
- تست Smoke برای مسیر `/today` اضافه شد.
- تست دسترس‌پذیری Navigation برای مقصد Today به‌روزرسانی شد.
- Syntax تمام فایل‌های TypeScript/TSX تغییرکرده با `typescript.transpileModule` بررسی شد.
- Typecheck کامل، Vitest و Next Build در این محیط تأیید نشده‌اند؛ `node_modules` موجود نیست و Node محیط `22.16.0` است، درحالی‌که پروژه حداقل `22.22.2` می‌خواهد.

## معیار پذیرش دستی

1. با حسابی که عضو چند Workspace است وارد شوید.
2. Overview را باز کنید و صحت شمارنده‌های Unified My Work را بررسی کنید.
3. یک Task شخصی و یک Task تیمی را در بخش اولویت‌ها مشاهده کنید.
4. یک Task مجاز را از Dashboard تکمیل کنید و وضعیت آن را در Workspace مبدأ و My Work بررسی کنید.
5. مسیر `/today` را باز کنید و موعدها و ScheduleBlockهای روز جاری را بررسی کنید.
6. یک ScheduleBlock تکراری را در منابع مختلف بررسی کنید تا فقط یک‌بار نمایش داده شود.
7. در Light/Dark و فارسی/انگلیسی و عرض موبایل/دسکتاپ، چیدمان را بررسی کنید.
8. کاربر Guest باید نتواند Task را از این صفحات تکمیل کند.
