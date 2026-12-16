# نصب فاز ۲۷ — Behavioral Learning Engine v1

این فاز یک پروفایل رفتاری فقط-خواندنی از داده‌های موجود NEXORA می‌سازد. هیچ جدول یا migration جدیدی لازم نیست.

## قابلیت‌ها
- سنجش پایبندی به بلوک‌های برنامه از روی وضعیت completed و missed؛ بلوک‌های cancelled و planned در مخرج محاسبه وارد نمی‌شوند.
- استخراج ساعت‌های پرتکرار شروع Focus از جلسات کامل‌شده، با استفاده از timezone ثبت‌شده کاربر.
- بررسی تکمیل به‌موقع یا دیرهنگام وظایف دارای deadline.
- نمایش تعداد نمونه‌ها، سطح اطمینان، پیشنهادهای محتاطانه و محدودیت‌های استنباط.
- عدم تغییر خودکار برنامه و عدم نسبت دادن missed شدن کار به انگیزه یا ویژگی شخصیتی کاربر.

## فایل‌ها
- `apps/api/src/modules/adaptive/behavior-learning.ts`
- `apps/api/src/modules/adaptive/behavior-learning.test.ts`
- `apps/api/src/modules/adaptive/adaptive.service.ts`
- `apps/api/src/modules/schedule/schedule.service.ts`
- `apps/api/src/modules/schedule/schedule.controller.ts`
- `apps/api/src/modules/schedule/schedule.routes.ts`

## API
پس از احراز هویت:

`GET /api/v1/schedule/behavior-profile`

داده‌ها از ۱۸۰ روز اخیر خوانده می‌شوند. خروجی شامل `scheduleAdherence`، `focusPatterns`، `deadlinePatterns`، `evidence`، `recommendations` و `limitations` است.

## اجرا و بررسی
از ریشه پروژه:

```powershell
cd apps/api
npx prisma generate
npx vitest run src/modules/adaptive/behavior-learning.test.ts
npx tsc --noEmit
```

در این فاز schema دیتابیس تغییر نکرده و migration لازم نیست. برای استفاده از ساعت‌های محلی، timezone پروفایل کاربر باید معتبر باشد؛ در صورت timezone نامعتبر، محاسبه ساعت به UTC برمی‌گردد.

## محدودیت مهم
نسخه فعلی دیتابیس رویداد صریح accept/reject برای پیشنهاد برنامه‌ریزی را ذخیره نمی‌کند؛ بنابراین این فاز آن رفتار را حدس نمی‌زند. برای یادگیری واقعی پذیرش/رد پیشنهادها، باید در فاز بعد یک رویداد ثبت‌شونده و نسخه‌دار به مسیر پیشنهاد و commit اضافه شود.
