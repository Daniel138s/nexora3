# نصب فاز ۲۶ — Personal Learning Engine

1. از پروژه فعلی نسخه پشتیبان بگیر.
2. ZIP کامل را در یک پوشه جداگانه استخراج کن یا Patch را روی سورس Phase 25 اعمال کن.
3. فایل `.env` فعلی خودت را حفظ کن؛ آن را با فایل دیگری جایگزین نکن.
4. در ریشه پروژه و سپس `apps/api` وابستگی‌ها را نصب کن، اگر قبلاً نصب نشده‌اند.
5. از مسیر `apps/api` اجرا کن:

```powershell
npx prisma generate
npx vitest run src/modules/adaptive/personal-learning.test.ts src/modules/adaptive/adaptive-learning.test.ts
npx tsc --noEmit
```

مسیر API پروفایل تطبیقی همان `/api/v1/schedule/adaptive-profile` است؛ خروجی جدید در فیلد `learning` قرار دارد.
