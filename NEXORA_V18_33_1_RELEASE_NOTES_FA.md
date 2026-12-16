# NEXORA v18.33.1 — Calendar & Recurring Routine Reliability Repair

## خلاصه
این نسخه بر اساس v18.33.0 ساخته شده و مسیر ثبت برنامه‌های تکرارشونده، به‌خصوص وعده‌های غذایی مثل ناهار، را در Chat و Agent Center پایدارتر می‌کند. همچنین خطاهای تست زمان‌بندی و کارت‌های تأیید قدیمی در فرانت‌اند اصلاح شده‌اند.

## اصلاحات اصلی
- تشخیص درخواست‌های تکرارشونده برای ناهار، صبحانه، شام و میان‌وعده به‌عنوان Routine شخصی، نه چند Calendar Block مستقل.
- مسیر قطعی و بدون فراخوانی مدل برای درخواست‌های کامل و صریح Routine در Chat.
- اضافه شدن همان مسیر قطعی به Agent Center؛ پس از ثبت درخواست، فقط یک `create_routine` در انتظار تأیید قرار می‌گیرد.
- اگر ساعت انتخاب‌شده امروز گذشته باشد، شروع Routine به روز محلی بعد منتقل می‌شود؛ هیچ بلوک گذشته‌ای برای ثبت ارسال نمی‌شود.
- تفسیر عبارت فارسی «۳ تا ۴ ظهر» به‌صورت ۱۵:۰۰ تا ۱۶:۰۰؛ بازه‌های دیرتر مثل «۶ تا ۷ ظهر» همچنان برای جلوگیری از حدس اشتباه نیازمند شفاف‌سازی هستند.
- به‌روزرسانی Prompt و توضیح Tool برای اینکه وعده‌های غذایی تکرارشونده از `create_routine` استفاده کنند، نه چند فراخوانی `commit_schedule`.
- پس از شکست تأیید عملیات، فهرست Pending Actions در فرانت‌اند نیز Refresh می‌شود تا کارت قدیمی باقی نماند و کاربر همان Action بسته‌شده را دوباره ارسال نکند.
- اصلاح Anchor زمانی تست‌های Schedule و Workspace: زمان‌های تست اکنون در ساعت ۱۰:۰۰ روز محلی ساخته می‌شوند و با اجرای دیرهنگام شب از نیمه‌شب عبور نمی‌کنند.
- اضافه شدن Regression Test برای درخواست واقعی ناهار در کل هفته، شامل رد کردن نوبت امروز که گذشته و ثبت نوبت‌های روزهای باقی‌مانده پس از تأیید.

## سازگاری و امنیت
- GapGPT Only حفظ شده؛ مدل پیش‌فرض و Provider تغییر نکرده‌اند.
- بدون Prisma Migration جدید.
- بدون وابستگی npm جدید.
- بدون Secret یا کلید API در بسته.
- عملیات نوشتن همچنان تا تأیید صریح کاربر اجرا نمی‌شوند.

## اعتبارسنجی در محیط بسته‌بندی
- TypeScript parser syntax check برای تمام فایل‌های تغییرکرده: موفق.
- اجرای مستقل منطق Parser/Router برای درخواست «ناهار این هفته، ۳ تا ۴ ظهر»: موفق؛ عنوان `ناهار`، ابزار `create_routine` و بازه محلی ۱۵:۰۰ تا ۱۶:۰۰ تشخیص داده شد.
- بررسی مستقل بازه «۶ تا ۷ ظهر»: همچنان به‌عنوان بازه نیازمند شفاف‌سازی تشخیص داده شد.
- اجرای Full Vitest و Typecheck کامل در محیط بسته‌بندی ممکن نشد؛ `node_modules` موجود نبود، نصب Offline به علت نبود بسته `zod@4.6.7` در npm cache متوقف شد و Node محیط `22.16.0` است، درحالی‌که پروژه حداقل `22.22.2` می‌خواهد.
- تست‌های جدید و Full Suite باید روی سیستم توسعه‌دهنده با Node `22.22.2` یا بالاتر اجرا شوند.

## دستورات اعتبارسنجی محلی
```powershell
node -v
npm --prefix apps/api ci
npm --prefix apps/web ci
npm --prefix apps/api run typecheck
npm --prefix apps/api test -- tests/unit/chat-action-guards.test.ts tests/unit/chat-action-planner.test.ts tests/unit/chat-context-router.test.ts
npm --prefix apps/api test -- tests/integration/ai.test.ts tests/integration/agent-runs.test.ts tests/integration/schedule.test.ts tests/integration/workspaces.test.ts
npm --prefix apps/web run typecheck
npm --prefix apps/web run build
npm --prefix apps/api test
```
