# گزارش اتصال قابلیت‌های Phase 2 به Frontend — NEXORA v18.3

## خلاصه

این تحویل روی سورس نسخه Step 4 انجام شده است. هدف، اتصال و قابل‌استفاده‌کردن قابلیت‌های موجود Phase 2 در رابط کاربری وب و بستن چند شکاف UX در مدیریت Goal و OKR بوده است. منطق اصلی backend و قرارداد API موجود حفظ شده و موتور موازی ساخته نشده است.

## اتصال‌های موجود که در سورس تأیید شدند

### Step 2 — Unified Planning & Capacity

- تقویم از `useProposeMyWorkPlan` و مسیر `/my-work/plans/propose` برای ساخت پیشنهاد برنامه استفاده می‌کند.
- اعمال پیشنهاد از `/my-work/plans/:id/commit` انجام می‌شود و تغییرات تا مرحله Commit صرفاً Draft هستند.
- داده‌های My Work از `/my-work/items` دریافت می‌شوند تا کارهای شخصی و تیمی در یک نمای کاری دیده شوند.
- ظرفیت تیم از `/analytics/capacity` در صفحات Team و Analytics دریافت می‌شود.

### Step 3 — Adaptive Rescheduling

- My Work از `/my-work/reschedule/propose` برای ساخت برنامه بازیابی استفاده می‌کند.
- UI سناریوها، دلایل پیشنهاد، اقدامات تسک‌ها، ظرفیت و زمان انقضای Draft را نمایش می‌دهد.
- کاربر پیش از اعمال سناریو می‌تواند پیشنهاد را بررسی و رد یا Commit کند.
- عملیات Commit از مسیر `/my-work/plans/:id/commit` استفاده می‌کند.

### Step 4 — Goals & OKR

- فهرست و جزئیات هدف از `/goals` و `/goals/:id` دریافت می‌شوند.
- ایجاد/ویرایش هدف، Key Result و Milestone از مسیرهای CRUD مربوطه متصل هستند.
- برنامه‌ریزی هدف از `/ai/goals/clarify` و `/ai/goals/plan` استفاده می‌کند.
- پیش‌نویس برنامه قبل از ایجاد Goal قابل ویرایش است و ایجاد نهایی از `/ai/drafts/:id/apply` انجام می‌شود.
- بازبرنامه‌ریزی هدف از `/ai/goals/:goalId/replan` و سپس تأیید Draft انجام می‌شود.

## تغییرات این تحویل

### 1. فیلترهای سطح و دوره در صفحه Goals

- اضافه‌شدن فیلتر سطح: Personal، Team، Organization.
- اضافه‌شدن فیلتر دوره: Weekly، Monthly، Quarterly، Yearly، Custom.
- فیلترها به query واقعی API متصل هستند؛ داده‌ها صرفاً در مرورگر فیلتر نمی‌شوند.
- شمارنده‌های Active، Need attention و Completed به‌صورت خلاصه نمایش داده می‌شوند.
- وضعیت سلامت هدف و تعداد Key Resultهای محقق‌شده در کارت هر هدف نمایش داده می‌شود.

### 2. ثبت پیشرفت مستقل برای Key Result

- یک Dialog جدید برای ثبت مقدار فعلی و یادداشت پیشرفت اضافه شد.
- این فرم از endpoint اختصاصی `PATCH /goals/:id/key-results/:keyResultId/progress` استفاده می‌کند.
- مقدار جدید و یادداشت به تاریخچه اندازه‌گیری Key Result و تاریخچه پیشرفت Goal اضافه می‌شود.
- فرم ویرایش مشخصات Key Result از ثبت اندازه‌گیری روزمره جدا شده است.

### 3. Cache Refresh

- Mutation پیشرفت از هوک موجود `useUpdateKeyResultValue` استفاده می‌کند.
- پس از موفقیت، Queryها invalidate می‌شوند تا درصد وزنی، تاریخچه و خلاصه Goal دوباره از API خوانده شوند.

## فایل‌های تغییرکرده

- `apps/web/src/features/goals/queries.ts`
- `apps/web/src/app/(app)/goals/page.tsx`
- `apps/web/src/app/(app)/goals/[id]/page.tsx`
- `apps/web/src/components/goals/key-result-progress-dialog.tsx` (جدید)
- `docs/PHASE2_FRONTEND_INTEGRATION_FA.md` (جدید)

## اعتبارسنجی

- TypeScript transpile/syntax diagnostics برای چهار فایل TS/TSX تغییرکرده: بدون خطای نحوی.
- اجرای `tsc --noEmit` کامل شد اما به دلیل نصب نبودن وابستگی‌های پروژه (از جمله `react`، `next`، `@tanstack/react-query` و `lucide-react`) موفق به Typecheck معتبر نشد. خروجی عمدتاً خطاهای نبود ماژول‌ها و انواع وابسته بود.
- Node محیط `v22.16.0` است، در حالی که `package.json` حداقل `>=22.22.2` را اعلام می‌کند.
- Build و تست‌های Vitest در این محیط اجرا نشده‌اند.
- Migration جدیدی لازم نیست؛ تغییرات این تحویل فقط Frontend است و از endpointها و schema فعلی استفاده می‌کند.

## راه‌اندازی و بررسی در محیط توسعه

1. از Node نسخه `22.22.2` یا بالاتر استفاده کنید.
2. در ریشه پروژه `npm ci` را اجرا کنید.
3. `npm run typecheck:web` و `npm run build:web` را اجرا کنید.
4. در یک Workspace شخصی و یک Workspace تیمی، فیلترهای Goals و ثبت مقدار Key Result را بررسی کنید.
5. پس از ثبت مقدار، تاریخچه اندازه‌گیری و درصد پیشرفت هدف را در صفحه جزئیات بررسی کنید.
6. مسیرهای My Work، Calendar، Team و AI Planner را با حساب دارای مجوز مربوطه بررسی کنید.

## محدودیت‌های صریح

- در این تحویل API جدید یا منطق جدید backend ساخته نشده است.
- Team Capacity، My Work Planning و Adaptive Rescheduling از قبل در همین سورس به API متصل بودند؛ این تحویل اتصال‌های موجود را بررسی و مستند می‌کند و دو قابلیت UX جدید برای Goals/OKR اضافه می‌کند.
- این خروجی تا زمان اجرای Build و Typecheck در محیط دارای وابستگی‌های کامل، برای استقرار Production تأییدشده محسوب نمی‌شود.
