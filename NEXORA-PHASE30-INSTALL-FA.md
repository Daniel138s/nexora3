# نصب فاز ۳۰ — زمان‌بندی تطبیقی خودکار

1. پیش از جایگزینی فایل‌ها، از پروژه و دیتابیس نسخه پشتیبان بگیر.
2. ZIP کامل را در پوشه جداگانه استخراج کن یا Patch را روی نسخه Phase 29 خودت اعمال کن.
3. فایل `.env` پروژه قبلی را منتقل کن؛ فایل‌های secret را از ZIP کپی نکن.
4. پروژه حداقل به Node `22.22.2` نیاز دارد. نسخه Node را قبل از نصب وابستگی‌ها بررسی کن:

```powershell
node -v
```

## API

```powershell
cd apps/api
npm ci
npx prisma generate
npx vitest run src/modules/schedule/adaptive-scheduling.test.ts
npx tsc --noEmit
npm run dev
```

## Web

```powershell
cd apps/web
npm ci
npx tsc --noEmit
npm run dev
```

## Endpointهای جدید

- `POST /api/v1/schedule/adaptive-propose`: تولید و مقایسه سه سناریو؛ فقط خواندنی.
- `POST /api/v1/schedule/adaptive-commit`: ثبت بلوک‌های سناریوی انتخاب‌شده پس از تأیید کاربر.

نمونه درخواست پیشنهاد:

```json
{
  "horizonDays": 7,
  "includeScheduled": false
}
```

در زمان commit، مالکیت و بازبودن وظایف، هم‌پوشانی بلوک‌ها و قفل تقویم دوباره بررسی می‌شوند. اگر از زمان تولید پیشنهاد، تقویم تغییر کرده باشد، ممکن است خطای تداخل دریافت کنی؛ در این حالت پیشنهاد تازه بساز.

این فاز تغییر Prisma Schema یا Migration جدیدی ندارد. جزئیات فنی و محدودیت امتیازها در `docs/PHASE30_AUTONOMOUS_ADAPTIVE_SCHEDULING_FA.md` آمده است.
