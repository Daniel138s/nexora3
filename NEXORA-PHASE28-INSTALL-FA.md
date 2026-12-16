# نصب فاز ۲۸ NEXORA

1. از پروژه و دیتابیس backup بگیر.
2. فایل‌های Patch را با حفظ ساختار پوشه روی پروژه ادغام کن.
3. فایل `.env` را جایگزین نکن.
4. در `apps/api` اجرا کن:

```powershell
npx prisma migrate deploy
npx prisma generate
npx vitest run src/modules/adaptive/behavior-event-learning.test.ts
npx tsc --noEmit
```

Endpoint جدید: `POST /api/v1/schedule/behavior-events`.
رد و ویرایش پیشنهاد باید از فرانت‌اند به این endpoint گزارش شوند؛ قبول پیشنهاد هنگام `POST /api/v1/schedule/commit` خودکار ثبت می‌شود.
جزئیات: `docs/PHASE28_BEHAVIOR_EVENT_FEEDBACK_LOOP_FA.md`.
