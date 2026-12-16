# نصب مرحله ۲۵ — هسته تصمیم‌گیری مستقل NEXORA

این نسخه بر پایه بسته کامل NEXORA با AI Hub / Phase 24 ساخته شده و تغییرات Dialogue Intelligence ارسالی شما را نیز نگه می‌دارد.

## تغییرات

- افزودن `apps/api/src/modules/ai/decision-core.ts`
- اتصال خروجی هسته تصمیم‌گیری به Context مکالمه در `chat.service.ts`
- افزودن تست‌های `decision-core.test.ts`
- افزودن مستندات `docs/AI_DECISION_CORE_V1_FA.md`
- حفظ Dialogue Intelligence ارسالی و افزودن دو regression برای ارجاع بدون سابقه و عبارت‌های زمانی

## نصب

1. از پروژه فعلی خود یک نسخه پشتیبان بگیرید.
2. ZIP کامل را در یک پوشه جداگانه استخراج کنید و فایل‌های محیطی `.env` و `.env.local` خودتان را از نسخه فعلی، در صورت نیاز، دستی منتقل کنید. فایل‌های محیطی داخل این بسته قرار ندارند.
3. در ریشه پروژه اجرا کنید:

```powershell
npm install
cd apps/api
npm install
npx prisma generate
npm test -- --run
```

برای اجرای API، Worker، Scheduler و Web طبق README اصلی پروژه عمل کنید.

## فایل‌های مهم تغییرکرده

- `apps/api/src/modules/ai/decision-core.ts`
- `apps/api/src/modules/ai/chat.service.ts`
- `apps/api/src/modules/ai/workspace-context.ts`
- `apps/api/src/modules/ai/dialogue-intelligence.ts`
- `apps/api/tests/unit/decision-core.test.ts`
- `apps/api/tests/unit/dialogue-intelligence.test.ts`

## نکات ایمنی و محدودیت‌ها

- Decision Core فقط خروجی تحلیلی و رتبه‌بندی نسبی تولید می‌کند؛ هیچ داده‌ای را تغییر نمی‌دهد.
- امتیازها احتمال یا تضمین موفقیت نیستند.
- در نسخه اول فقط نمونه محدود وظایف را رتبه‌بندی می‌کند و صریحاً ناقص بودن نمونه را اعلام می‌کند.
- این نسخه جایگزین Planner نیست و هنوز از وابستگی وظایف، ظرفیت تقویم یا یادگیری رفتار برای امتیازدهی استفاده نمی‌کند.

## وضعیت اعتبارسنجی این بسته

- بررسی نحوی TypeScript برای فایل‌های تغییرکرده: موفق.
- تست‌های Smoke مستقل برای Decision Core و سناریوهای اصلی Dialogue: موفق.
- اجرای کامل Vitest و Typecheck پروژه: انجام نشده؛ نصب وابستگی‌ها در محیط ساخت به timeout خورد. پس از نصب وابستگی‌ها در سیستم توسعه، دستورات بالا را اجرا کنید.
