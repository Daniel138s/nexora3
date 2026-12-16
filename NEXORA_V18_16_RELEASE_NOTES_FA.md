# NEXORA v18.16 — AI Calendar & Dialogue Regression Repair

این نسخه چهار سناریوی ناموفق گزارش‌شده در آخرین اجرای تست AI را از سه ریشه اصلاح می‌کند:

1. **حفظ ارقام فارسی در عنوان تسک:** تبدیل ارقام فارسی به ASCII فقط برای تحلیل زمان/تاریخ انجام می‌شود و دیگر عنوانی که کاربر وارد کرده تغییر ظاهری نمی‌کند.
2. **استخراج عنوان رویداد تقویم:** بخش‌هایی از تاریخ ISO مانند `12-09` دیگر به‌اشتباه بازه زمانی تلقی نمی‌شوند.
3. **حفظ وضعیت مکالمه پس از تأیید:** عملیات موفقی که در فاصله دو نوبت چت تأیید شده، در سؤال پیگیری بعدی همچنان `completed` باقی می‌ماند و `taskId` تأییدشده حفظ می‌شود.

## فایل‌های تغییرکرده

- `apps/api/src/modules/ai/chat-action-planner.ts`
- `apps/api/src/modules/ai/dialogue-state.ts`
- `apps/api/tests/unit/chat-action-planner.test.ts`
- `apps/api/tests/unit/dialogue-state.test.ts`
- `NEXORA_AI_VERSION.txt`

## وضعیت بررسی

- Smoke test اجرایی برای استخراج عنوان فارسی، استخراج عنوان تقویم با تاریخ ISO، اعمال پاسخ «بعدازظهر» و تبدیل بازه به UTC موفق بود.
- Smoke test اجرایی برای حفظ وضعیت `completed` و شناسه تسک پس از یک follow-up غیرتغییردهنده موفق بود.
- طبق گزارش آخر کاربر، `npm audit` صفر آسیب‌پذیری و `typecheck` موفق بوده است.
- اجرای کامل Vitest، تست‌های Integration با PostgreSQL و Build در محیط ساخت این بسته انجام نشده است؛ Node موجود 22.16.0 است، درحالی‌که پروژه Node >=22.22.2 می‌خواهد و وابستگی‌ها/دیتابیس تست در این محیط نصب نیستند.

## تست پیشنهادی در محیط توسعه

از ریشه `apps/api` با Node 22.22.2 یا بالاتر اجرا شود:

```powershell
npx vitest run tests/unit/chat-action-planner.test.ts tests/unit/dialogue-state.test.ts
npx vitest run tests/integration/ai.test.ts
npm run typecheck
npm run build
npm audit
```

اگر تست Integration هنوز خطا داشت، خروجی کامل شامل response body یا stack trace اصلی را نگه دار؛ صرفاً خط `findFirstOrThrow` محل آشکار شدن مشکل است و لزوماً محل ایجاد آن نیست.

این نسخه تا عبور کامل تست‌های بالا Production-verified محسوب نمی‌شود.
