# NEXORA — فاز ۸: بازطراحی یکپارچه تجربه بصری

این نسخه بر اساس جهت هنری تأییدشده‌ی NEXORA ساخته شده است: مینیمال گرم، فضای کاری واقعی، رنگ بنفش امضایی و امکان استفاده از تم روشن، تیره یا خودکار.

## تغییرات اصلی

- بازطراحی پوسته‌ی کلی برنامه با سایدبار سرمه‌ای ثابت، نوار بالایی شیشه‌ای و فضای محتوای آرام‌تر.
- اضافه‌شدن تنظیم ظاهر با سه حالت `system`، `light` و `dark`؛ مقدار انتخاب‌شده در localStorage ذخیره می‌شود.
- حالت `system` از تنظیمات روشن/تیره‌ی سیستم‌عامل پیروی می‌کند و در صورت تغییر تنظیم سیستم، به‌روزرسانی می‌شود.
- بازطراحی داشبورد با کارت تمرکز تصویری، اقدامات سریع، آمار، زمان‌بندی امروز، اهداف و پروژه‌ها.
- یکپارچه‌سازی سطوح کارت، دکمه‌ها، ورودی‌ها، تب‌ها و سربرگ صفحات از طریق توکن‌های CSS.
- بازطراحی صفحه ورود/ثبت‌نام با پنل تصویری و کارت فرم هماهنگ با تم.
- انیمیشن‌های ظریف ورود صفحه، کارت‌ها و تعاملات؛ با رعایت `prefers-reduced-motion`.
- اقدام سریع «افزودن تسک» از داشبورد مستقیماً فرم ساخت تسک را باز می‌کند.

## عکس محیط کار

کارت اصلی از تصویر عکاسی‌شده‌ی Unsplash به‌عنوان پس‌زمینه استفاده می‌کند؛ اگر دسترسی به تصویر خارجی وجود نداشته باشد، گرادیان محلی به‌عنوان fallback نمایش داده می‌شود.

منبع عکس: D.C.، [A desk with a laptop and a potted plant — Unsplash](https://unsplash.com/photos/a-desk-with-a-laptop-and-a-potted-plant-0kki97eZQs0). صفحه‌ی منبع این عکس را تحت Unsplash License معرفی می‌کند.

## فایل‌های مهم تغییرکرده

- `apps/web/src/app/globals.css`
- `apps/web/src/app/layout.tsx`
- `apps/web/src/app/providers.tsx`
- `apps/web/src/app/(app)/page.tsx`
- `apps/web/src/app/(app)/tasks/page.tsx`
- `apps/web/src/app/(auth)/layout.tsx`
- `apps/web/src/components/theme/theme-provider.tsx`
- `apps/web/src/components/theme/theme-switch.tsx`
- `apps/web/src/components/layout/app-shell.tsx`
- `apps/web/src/components/layout/sidebar.tsx`
- `apps/web/src/components/layout/topbar.tsx`
- `apps/web/src/components/layout/mobile-nav.tsx`
- `apps/web/src/components/ui/primitives.tsx`
- `apps/web/src/components/ui/feedback.tsx`
- `apps/web/src/components/overview/hero-card.tsx`
- `apps/web/src/components/overview/stat-cards.tsx`
- `apps/web/src/components/overview/todays-focus.tsx`

## راه‌اندازی

از پوشه‌ی `apps/web`:

```powershell
npm install
npm run dev
```

فایل‌های `.env` فعلی خود را حفظ کنید. این فاز migration دیتابیس یا تغییر قرارداد API ندارد.

## تست‌ها و محدودیت‌ها

کدهای TypeScript/TSX از نظر syntax بررسی می‌شوند و CSS توسط parser بررسی می‌شود. Build کامل Next.js نیازمند نصب وابستگی‌های پروژه و اجرای آن در محیط دارای Node سازگار است. تصویر Unsplash در زمان نمایش به اینترنت نیاز دارد؛ گرادیان CSS fallback محلی است.
