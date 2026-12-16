# گزارش بازطراحی Frontend — NEXORA v17 / UI Refresh v16

**دامنه:** بازطراحی تجربه My Work، بهبود ناوبری دسکتاپ و موبایل، و افزودن لایه بصری مشترک v16 بدون جایگزینی معماری API یا مدل Task.

## ۱. اهداف طراحی

- تبدیل My Work به مرکز روزانه کاربر برای تعهدات شخصی و وظایف تیمی.
- حفظ هویت Light Premium با رنگ تأکیدی محدود، سطوح خلوت و سلسله‌مراتب بصری روشن.
- پشتیبانی از فارسی RTL و انگلیسی LTR و تم روشن/تیره.
- حفظ رفتار Responsive در دسکتاپ، تبلت و موبایل.
- نمایش اطلاعات واقعی API؛ بدون داده نمایشی یا شمارنده ساختگی.
- نگه‌داشتن Human Approval برای اعمال برنامه پیشنهادی.

## ۲. تغییرات تجربه My Work

### نمای کارها

- بازطراحی Header و بخش معرفی موتور برنامه‌ریزی.
- نمایش شاخص‌های کارهای باز، شخصی، تیمی و عقب‌افتاده از `GET /my-work/overview`.
- نمایش زمان تخمینی کارهای باز، موعدهای هفت روز آینده و تعداد Workspaceهای مجاز.
- افزودن فیلترهای All / Personal / Team.
- افزودن نماهای All work / Today / Upcoming / Overdue.
- افزودن جست‌وجوی سمت سرور در عنوان و توضیحات وظیفه.
- صفحه‌بندی فهرست My Work با ۱۰۰ مورد در هر صفحه و کنترل قبلی/بعدی بر اساس `meta` API.
- نمایش Workspace، Project، Assignee، Priority، Due date، Estimated effort و بلوک زمان‌بندی‌شده بعدی.
- امکان تکمیل Task از My Work با `PATCH /tasks/:id` و رعایت `permissions.canComplete`؛ Guest فقط نمای Read-only دریافت می‌کند.
- افزودن حالت‌های Loading، Empty، Error و خطای عملیات.

### برنامه‌ریز و پیشنهاد زمان‌بندی

- حفظ APIهای `propose`، `commit` و `reject` موجود.
- نمایش سه سناریوی Balanced، Lighter Load و Longer Focus.
- نمایش علت توصیه، معیارهای سناریو، ظرفیت باقی‌مانده، Trade-offها، هشدارها و محدودیت‌ها.
- گروه‌بندی بلوک‌های پیشنهادی بر اساس تاریخ محلی کاربر و نمایش Timeline.
- نمایش وظایف زمان‌بندی‌نشده همراه دلیل.
- جلوگیری از Commit/Reject در صورت خروج پیشنهاد از وضعیت Draft.
- نمایش صریح اینکه تغییرات تا زمان تأیید کاربر ذخیره نمی‌شوند.

## ۳. تغییرات Shell و ناوبری

- دسته‌بندی Sidebar به Workspace، Tools و Account.
- افزودن دسترسی سریع New task در Sidebar.
- اضافه‌شدن Automation و Analytics به ناوبری دسکتاپ.
- اضافه‌شدن My Work به Mobile Navigation و جایگزینی آن به‌جای Projects در نوار پنج‌گزینه‌ای موبایل.
- بهبود اندازه‌ها، فاصله‌ها، hover/focus، سطوح و کنتراست در Shell.

## ۴. فایل‌های اصلی تغییرکرده

- `apps/web/src/app/(app)/my-work/page.tsx`
- `apps/web/src/features/my-work/queries.ts`
- `apps/web/src/components/layout/sidebar.tsx`
- `apps/web/src/components/layout/mobile-nav.tsx`
- `apps/web/src/app/layout.tsx`
- `apps/web/src/app/product-refresh-v16.css`
- `apps/web/tests/pages.test.tsx`

## ۵. معماری و سازگاری

- جدول UnifiedTask یا منبع داده موازی اضافه نشده است.
- My Work همچنان همان Taskهای اصلی را از API تجمیع می‌کند.
- فیلترهای source و q به API موجود `GET /my-work/items` ارسال می‌شوند؛ صفحه و اندازه صفحه نیز از همان قرارداد Pagination استفاده می‌کنند.
- نماهای Today و Upcoming از موعد Task و `upcomingBlocks` استفاده می‌کنند تا کار زمان‌بندی‌شده بدون Deadline هم در نمای روز درست دیده شود؛ تاریخ‌ها با timezone پروفایل کاربر محاسبه می‌شوند.
- نمای Overdue با موعد Task و زمان فعلی کاربر محاسبه می‌شود.
- تکمیل وظیفه از همان endpoint عمومی Task استفاده می‌کند و Queryها پس از موفقیت invalidate می‌شوند.
- هیچ تغییری در Prisma Schema یا Migration ایجاد نشده است.

## ۶. اعتبارسنجی

| بررسی | نتیجه |
|---|---|
| TypeScript/TSX parse برای تمام ۹۰ فایل Frontend و تست‌ها | موفق؛ صفر خطای Syntax با TypeScript سراسری 5.8.3 |
| Parse فایل CSS v16 با tinycss2 | موفق؛ صفر خطای Parse و delimiterهای متوازن |
| بازبینی قراردادهای My Work | با schema و service موجود تطبیق داده شد |
| Web Typecheck کامل | اجرا نشد؛ وابستگی‌های Web نصب نشدند |
| Vitest Smoke | اجرا نشد؛ API و وابستگی‌های کامل در دسترس نبودند |
| Next Build | اجرا نشد؛ نصب وابستگی‌ها در محیط به timeout خورد و Node نیز 22.16.0 است، درحالی‌که پروژه حداقل 22.22.2 می‌خواهد |
| تست بصری مرورگر در اندازه‌های مختلف | در این محیط اجرا نشد |

**این مرحله به معنی تأیید Release یا Production Readiness نیست.** پس از نصب وابستگی‌ها با Node 22.22.2 باید Typecheck، Vitest، Next Build و بررسی دستی RTL/LTR، تم روشن/تیره و اندازه‌های 360، 390، 768، 1024 و 1440 پیکسل اجرا شوند.
