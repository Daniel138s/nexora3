# NEXORA v18.33.0 — Phase 54.2
## Intelligent Context & Token Optimization

### خلاصه
بهینه‌سازی Context و Prompt با حفظ یک مدل اصلی و بدون تغییر در چرخه تأیید عملیات.

### تغییرات
- اضافه شدن `chat-context-budget.ts` برای بودجه تطبیقی History، Prefetch و Memory.
- حفظ کامل زنجیره‌های فعال چندمرحله‌ای و پیام نهایی کاربر.
- اضافه شدن Prompt فشرده Read-only فقط برای یک ابزار مجاز و بدون Context اضافی.
- محدود شدن Prefetch کل و هر نتیجه متناسب با Intent.
- اضافه شدن Prompt Attribution در سطح System Segment، History، Tool Schema و Tool Result.
- حذف نام ابزارهای تکراری و قطعات System Prompt با محتوای کاملاً یکسان.
- ثبت Usage دقیق Provider در کنار تخمین‌های مشخص و جداگانه.
- اضافه شدن تست‌های واحد برای بودجه، حفظ Continuity، Attribution و Eligibility پرامپت فشرده.
- اضافه شدن دستور آفلاین `ai:context:check`.
- پایدارسازی دو تست Schedule که در اجرای دیرهنگام روز به‌صورت ناخواسته از نیمه‌شب عبور می‌کردند؛ منطق Production تغییر نکرده است.

### تنظیم محیط محلی
- اضافه شدن `apps/api/.env.example` بر اساس تنظیمات محلی ارائه‌شده؛ فقط GapGPT با مدل `gpt-5.6-terra` فعال است و Fallback خالی است.
- فایل `.env.example` ریشه برای تنظیمات کامل Production / Docker Compose حفظ شده است.
- هیچ Secret واقعی در بسته قرار نگرفته؛ `JWT_ACCESS_SECRET` و `GAPGPT_API_KEY` باید روی سیستم توسعه‌دهنده تکمیل شوند.

### سازگاری
- مدل اصلی و Provider فعلی بدون تغییر.
- بدون Migration دیتابیس.
- بدون وابستگی npm جدید.
- بدون تغییر فایل‌های Frontend.
- بدون متغیر محیطی Runtime جدید؛ فایل محلی GapGPT-only صرفاً برای راه‌اندازی ساده‌تر اضافه شده است.

### اعتبارسنجی محیط بسته‌بندی
- Syntax Transpile تعداد ۴۰۸ فایل TypeScript / TSX: بدون خطای نحوی؛ اجرای آفلاین `ai:context:check` و ۵ invariant مستقل: موفق.
- اندازه‌گیری مستقل Prompt: Full 9,924 chars، Compact Read 2,155 chars، کاهش طول System Prompt برابر 78.3٪ در نمونه ثابت.
- Full Vitest، Typecheck کامل و Production Build اجرا نشده‌اند؛ محیط بسته‌بندی Node `22.16.0` داشت (کمتر از حداقل `22.22.2`) و نصب وابستگی‌ها کامل نشد. اجرای محلی روی نسخه Node موردنیاز الزامی است.

### وضعیت تست‌های Schedule
دو شکست Schedule گزارش‌شده در Full Suite نسخه 18.32.1 ناشی از Anchor زمانی تست‌ها بودند، نه تغییر رفتار Production. تست‌ها به ساعت 10:00 محلی منتقل شده‌اند؛ نتیجه اجرای مجدد Full Suite باید روی سیستم توسعه‌دهنده تأیید شود.
