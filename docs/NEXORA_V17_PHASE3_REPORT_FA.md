# گزارش فنی NEXORA v17 --- Phase 3: My Work Frontend Experience

**وضعیت:** صفحه مرکزی My Work و اتصال آن به APIهای Unified Work و
Unified Scheduling به سورس اضافه شد. Build/Typecheck کامل در این محیط
اجرا نشده است.

## خروجی‌های پیاده‌سازی

-   صفحه جدید `apps/web/src/app/(app)/my-work/page.tsx`
-   Hookهای React Query در `apps/web/src/features/my-work/queries.ts`
-   افزودن مسیر My Work به Navigation و Sidebar
-   داشبورد شمارنده‌های کارهای باز، شخصی، تیمی و عقب‌افتاده
-   صف کارها با فیلتر All / Personal / Team
-   نمایش Workspace، پروژه، اولویت، تخمین و موعد
-   انتخاب افق ۷، ۱۴ یا ۳۰ روزه
-   تولید پیشنهاد زمان‌بندی از `POST /my-work/plans/propose`
-   نمایش سه سناریوی Balanced، Lighter Load و Longer Focus
-   نمایش متریک‌ها، trade-offها، هشدارها، بلوک‌ها و وظایف زمان‌بندی‌نشده
-   رد پیشنهاد و Commit سناریوی انتخاب‌شده
-   پیام خطا در صورت stale شدن پیشنهاد یا شکست عملیات
-   متن فارسی و انگلیسی با RTL/LTR متناسب با Provider زبان فعلی

## APIهای مورد استفاده

-   `GET /api/v1/my-work/items`
-   `GET /api/v1/my-work/overview`
-   `POST /api/v1/my-work/plans/propose`
-   `POST /api/v1/my-work/plans/:id/commit`
-   `POST /api/v1/my-work/plans/:id/reject`

صفحه My Work از Workspace انتخاب‌شده مستقل است و Queryها بر اساس
`my-work` cache key مجزا هستند.

## فایل‌های تغییرکرده

-   `apps/web/src/app/(app)/my-work/page.tsx` (جدید)
-   `apps/web/src/features/my-work/queries.ts` (جدید)
-   `apps/web/src/components/layout/nav-items.ts`
-   `apps/web/src/components/layout/sidebar.tsx`

## موارد عمداً خارج از محدوده Phase 3

-   ویرایش Drag & Drop بلوک‌ها در صفحه My Work
-   نمای کامل تقویم روزانه/هفتگی در همین صفحه؛ صفحه Calendar فعلی حفظ
    شده است.
-   نمایش Diff کامل قبل/بعد؛ در این فاز سناریوها و محتوای پیشنهادی قبل
    از Commit نمایش داده می‌شوند.
-   اتصال مستقیم ScheduleBlock به Provider Calendar
-   بازبرنامه‌ریزی خودکار پس از Missed Task؛ Phase 4

## اعتبارسنجی

در این محیط Node نسخه 22.16.0 است، درحالی‌که پروژه حداقل 22.22.2 می‌خواهد
و node_modules موجود نیست. بنابراین Typecheck، تست‌های Vitest و Next
Build اجرا نشده‌اند. این فاز را نباید بدون اجرای این بررسی‌ها
Release-ready دانست.

## بررسی لازم در محیط توسعه

از ریشه پروژه:

``` bash
nvm install 22.22.2
nvm use 22.22.2
```

سپس:

``` bash
cd apps/web
npm install
npm run typecheck
npm run test:smoke
npm run build
```

**معیار پذیرش دستی:** با کاربری که عضو چند Workspace است وارد شوید، صفحه
My Work را باز کنید، منبع Personal/Team را فیلتر کنید، برنامه ۷ روزه
بسازید، هر سه سناریو را مقایسه کنید، یک سناریو را تأیید کنید و بررسی
کنید ScheduleBlockها در Workspace اصلی Taskها ثبت شده باشند.
