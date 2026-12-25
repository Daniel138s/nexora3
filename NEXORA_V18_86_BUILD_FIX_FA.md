# NEXORA v18.86.0 — تعمیر بیلد production (صفر خطای تایپ)

کاربر طبق راهنمایی قبلی `npm run build` گرفت و بیلد با ۴ خطای تایپ قدیمی خوابید؛ برای همین مجبور بود با `npm run dev` (tsx watch) کار کند — و ری‌استارت‌های خودکار watch دقیقاً همان لحظات ۵۰۰ پروکسی در چت بودند.

## ریشه ۴ خطا

1. **دو کوئری روی `AiDraft` با `orderBy: { updatedAt }`** — مدل AiDraft در اسکیما اصلاً ستون `updatedAt` ندارد (فقط `createdAt` و `appliedAt`). زیر tsx این‌ها هنگام اجرا در مسیرهای برنامه زمان‌بندی هدف، خطای اعتبارسنجی Prisma می‌دادند. اصلاح: مرتب‌سازی با `createdAt desc` (معنای جستجو یکی است: جدیدترین درفت‌های اعمال‌شده، بعد تطبیق با `scheduleProposalId`).
2. **دو شاخه خالی تقویم در `workspace-context.ts`** — وقتی `includeCalendar === false` است، نتیجه خالی با تایپ مدل کامل کست شده بود، پس `block.task` و `event.connection` روی یونیون تایپ وجود نداشتند (در حالی که کوئری‌ها آن‌ها را select می‌کنند). اصلاح: کست با `Prisma.ScheduleBlockGetPayload` و `Prisma.CalendarExternalEventGetPayload` دقیقاً با شکل select واقعی.

## نتیجه و روش اجرا

- `tsc --project ./tsconfig.build.json` با exit 0 تمام می‌شود و `dist/` سالم تولید می‌کند.
- ۱۱۶ تست یونیت هدفمند سبز (شامل workspace-summary و decision-core).

از حالا حالت پایدار (بدون ری‌استارت watch وسط گفتگو):

```
git pull
cd apps/api
npm run build
npm run start
```

در خط بوت باید `applicationVersion: "18.86.0"` ببینی. بعد وب را بالا بیاور و چت را تست کن؛ دیگر هیچ ری‌استارت خودکاری وسط مکالمه رخ نمی‌دهد.
