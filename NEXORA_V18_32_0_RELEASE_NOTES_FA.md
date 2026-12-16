# NEXORA v18.32.0 — Phase 54

## Adaptive Model Routing & Token Efficiency

این نسخه بر پایه سورس کامل v18.31.1 ساخته شده است.

### پیاده‌سازی

- Adaptive Model Profile با سه سطح `fast`، `balanced` و `reasoning`.
- پشتیبانی اختیاری از `AI_CHAT_FAST_MODEL`، `AI_CHAT_BALANCED_MODEL` و
  `AI_CHAT_REASONING_MODEL` برای Primary Provider.
- انتخاب پروفایل با Intent، Domain، Tool Count، Continuity و Complexity.
- Output Token Budget متناسب با پروفایل.
- Adaptive History با حفظ زنجیره Clarification و Follow-up.
- Prompt فشرده محدود برای اولین درخواست ساده ساخت Task، Routine، Calendar و Lookup
  عضو تیم؛ مسیرهای Update/Delete، Planning و مکالمه چندمرحله‌ای از Prompt کامل
  استفاده می‌کنند.
- انتقال Profile به Gateway و ثبت آن در Log.
- Baseline مدل Primary هر پروفایل و کامل‌بودن Price Catalog برای هر سه پروفایل را گزارش می‌کند؛ `costConfigured` نیز همه پروفایل‌ها را بررسی می‌کند.
- زنجیره پایه در نبود Override بین پروفایل‌ها مشترک است و Token Budget حساب Groq بین نمونه‌های مدل به اشتراک گذاشته می‌شود.
- اصلاح TypeScript narrowing برای موفق/ناموفق بودن Usage در Benchmark.
- هم‌راستایی Benchmark با مسیر deterministic Production برای ساخت Task ساده و
  Routine تکرارشونده، تا این درخواست‌ها بی‌دلیل Provider را صدا نزنند.
- افزودن تست‌های Routing، Budget، History، Guard و Gateway.
- افزودن سند جامع اهداف تجاری بک‌اند در
  `NEXORA_BACKEND_COMMERCIAL_PRODUCT_ROADMAP_FA.txt`.

### سازگاری و تغییرات داده

- Runtime AI Version: `18.32.0`.
- بدون Prisma Migration جدید.
- بدون وابستگی npm جدید.
- Frontend بدون تغییر.
- اگر Model Profile Overrideها تنظیم نشوند، مدل فعلی Primary حفظ می‌شود.

### اعتبارسنجی

در محیط بسته‌بندی نصب کامل وابستگی‌ها به دلیل Timeout در npm کامل نشد. Node محیط
ساخت `22.16.0` است و حداقل نسخه پروژه `22.22.2` است. بنابراین Full Typecheck،
Full Vitest و Production Build در این محیط تأیید نشده‌اند و باید روی سیستم محلی
کاربر با Node 24.18.0 اجرا شوند.
