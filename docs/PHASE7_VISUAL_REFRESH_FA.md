# فاز هفتم NEXORA — بازطراحی رابط کاربری

این فاز روی نسخه Phase 6 Claude Ready ساخته شده و تمرکزش بازطراحی ظاهر و تجربه استفاده از NEXORA است. این مرحله قابلیت‌های بک‌اند، مدل‌های دیتابیس، مسیرهای API، منطق زمان‌بندی یا Providerهای هوش مصنوعی را تغییر نمی‌دهد.

## جهت طراحی

- پوسته اصلی با نوار کناری سرمه‌ای عمیق و محتوای روشن بازطراحی شده است.
- هویت بصری NEXORA با نشان اختصاصی، تایپوگرافی، رنگ بنفش کنترل‌شده و رنگ سبزآبی برای وضعیت‌های مثبت تقویت شده است.
- پس‌زمینه، کارت‌ها، سایه‌ها، حاشیه‌ها، دکمه‌ها، تب‌ها، Badgeها و حالت‌های بارگذاری در یک سیستم طراحی مشترک قرار گرفته‌اند.
- نوار کناری دسکتاپ، منوی موبایل و نوار بالای صفحه ظاهر هماهنگ‌تری دارند.
- صفحه اصلی به داشبورد فرمان شخصی تبدیل شده: هدف بعدی، تمرکز امروز، شاخص‌های کلیدی، پیشرفت اهداف و پروژه‌های اخیر.
- صفحه‌های تسک و برنامه‌ریز از فضای افقی بهتری استفاده می‌کنند.
- صفحه ورود و ثبت‌نام نیز با هویت بصری جدید هماهنگ شده است.
- برای کاهش حرکت، تنظیم `prefers-reduced-motion` رعایت شده است.

## فایل‌های اصلی تغییرکرده

- `apps/web/src/app/globals.css`
- `apps/web/src/app/layout.tsx`
- `apps/web/src/app/(app)/page.tsx`
- `apps/web/src/app/(app)/tasks/page.tsx`
- `apps/web/src/app/(app)/planner/page.tsx`
- `apps/web/src/app/(auth)/layout.tsx`
- `apps/web/src/components/layout/app-shell.tsx`
- `apps/web/src/components/layout/sidebar.tsx`
- `apps/web/src/components/layout/topbar.tsx`
- `apps/web/src/components/layout/mobile-nav.tsx`
- `apps/web/src/components/layout/logo.tsx`
- `apps/web/src/components/ui/primitives.tsx`
- `apps/web/src/components/ui/feedback.tsx`
- `apps/web/src/components/overview/hero-card.tsx`
- `apps/web/src/components/overview/stat-cards.tsx`
- `apps/web/src/components/overview/todays-focus.tsx`
- `apps/web/src/components/overview/goal-progress-card.tsx`
- `apps/web/src/components/overview/recent-projects-card.tsx`

## راه‌اندازی

این فاز مهاجرت دیتابیس ندارد و به تغییر متغیرهای محیطی نیاز ندارد. فایل `.env` و `.env.local` قبلی خود را نگه دارید.

از مسیر پروژه:

```powershell
cd apps/web
npm install
npm run dev
```

برای بررسی نوع‌ها و Build:

```powershell
npm run typecheck
npm run build
```

نسخه Node باید با نسخه‌های موردنیاز وابستگی‌ها سازگار باشد. اگر npm پیام `EBADENGINE` داد، Node را به نسخه پشتیبانی‌شده در محیط توسعه ارتقا دهید.

## بررسی انجام‌شده در زمان ساخت

- اسکن نحوی ۷۷ فایل TypeScript/TSX فرانت‌اند انجام شد و خطای parser گزارش نشد.
- نصب وابستگی‌ها در محیط ساخت کامل نشد؛ نسخه Node موجود از حداقل نسخه برخی وابستگی‌ها پایین‌تر بود و اجرای نصب آفلاین هم به یک بسته cache نشده برخورد کرد.
- به همین دلیل Build واقعی Next.js، تست‌های Vitest و تست رندر مرورگر در این محیط اجرا نشده‌اند.
- این مرحله فقط UI را تغییر می‌دهد و فایل‌های `.env`، کلیدهای API و داده‌های دیتابیس نباید جایگزین شوند.
