# نصب فاز ۲۹ NEXORA

1. پیش از جایگزینی، از سورس و دیتابیس نسخه پشتیبان بگیرید.
2. نسخه کامل را در پوشه جداگانه استخراج کنید یا Patch را روی همان نسخه Phase 28 اعمال کنید.
3. فایل محیطی `.env` را از پروژه خودتان منتقل کنید؛ این فایل در بسته قرار ندارد.
4. در مسیر `apps/api` اجرا کنید:

```powershell
npx prisma generate
npx vitest run src/modules/adaptive/predictive-intelligence.test.ts
npx tsc --noEmit
```

در این فاز تغییر Prisma Schema یا Migration جدیدی وجود ندارد.

## Endpoint

```http
GET /api/v1/schedule/predictive-profile
```

این endpoint فقط تحلیل می‌کند و هیچ داده‌ای را تغییر نمی‌دهد.
