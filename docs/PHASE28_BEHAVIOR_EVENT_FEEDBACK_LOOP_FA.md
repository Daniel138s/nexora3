# NEXORA Phase 28 — Behavior Event Tracking & Feedback Loop

## هدف
ثبت بازخوردهای صریح و تغییرات واقعی کاربر تا موتور Behavioral Learning از رفتار مشاهده‌شده استفاده کند، نه حدس.

## تغییرات
- مدل `BehaviorEvent` با مالکیت کاربر، زمان وقوع، نوع رویداد، موضوع، metadata و idempotency key.
- endpoint ثبت قبول/رد/ویرایش پیشنهاد: `POST /api/v1/schedule/behavior-events`.
- ثبت خودکار `proposal_accepted` هنگام commit برنامه پیشنهادی.
- ثبت خودکار تغییر زمان بلوک و تغییر موعد/اولویت وظیفه.
- اضافه شدن الگوهای بازخورد به `GET /api/v1/schedule/behavior-profile`.
- حداقل سه تصمیم برای محاسبه acceptance rate؛ در غیر این صورت مقدار null است.

## API ثبت بازخورد
```json
{
  "eventType": "proposal_rejected",
  "subjectType": "proposal",
  "idempotencyKey": "proposal-uuid-rejected",
  "metadata": { "reason": "too_busy" }
}
```
مقادیر `eventType`: `proposal_accepted`, `proposal_rejected`, `proposal_edited`.
برای جلوگیری از شمارش تکراری، کلاینت باید برای هر رخداد یک `idempotencyKey` یکتا بسازد.

## اتصال فرانت‌اند
هنگام رد پیشنهاد یا ویرایش پیشنهاد، فرانت‌اند باید endpoint بالا را فراخوانی کند. قبول پیشنهاد از مسیر commit به‌صورت خودکار ثبت می‌شود.

## Migration و تست
```powershell
cd apps/api
npx prisma migrate deploy
npx prisma generate
npx vitest run src/modules/adaptive/behavior-event-learning.test.ts
npx tsc --noEmit
```
این فاز به‌تنهایی برنامه را خودکار تغییر نمی‌دهد؛ رویدادها فقط سیگنال یادگیری و تحلیل‌اند.
