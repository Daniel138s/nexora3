# NEXORA v18.73.0 — رفع گیرکردن قفل گفتگو بعد از قطع پردازش

## گزارش کاربر

بعد از Restart کردن API هنگام پردازش یک پیام، تلاش‌های بعدی در همان گفتگو با این خطا رد می‌شدند:

> This conversation is already processing another message. Wait for it to finish, then try again.

## علت ریشه‌ای

هر نوبت چت قبل از شروع پردازش، یک Lease در دیتابیس (`AiDialogueState`) می‌گیرد تا دو نوبت هم‌زمان یک گفتگو قاطی نشوند. TTL این Lease پانزده دقیقه بود و فقط پایان تمیز پردازش آن را آزاد می‌کرد. وقتی API وسط استریم Restart شد، پردازش مرد ولی Lease یتیم تا پانزده دقیقه در دیتابیس ماند و همه تلاش‌های بعدی در همان گفتگو `AI_CONVERSATION_BUSY` گرفتند.

## رفع (در `dialogue-state.repository.ts` و `chat.core.ts`)

1. **TTL کوتاه‌تر + Heartbeat:** TTL از ۱۵ دقیقه به ۴ دقیقه کاهش یافت و حین اجرای هر نوبت، Heartbeat هر ۳۰ ثانیه Lease را تمدید می‌کند (`startDialogueLeaseHeartbeat` در مسیر عادی و Regenerate). پردازش زنده هرگز Lease را از دست نمی‌دهد، ولی پردازش مرده حداکثر ظرف چند دقیقه قابل‌تشخیص است.
2. **تحویل‌گرفتن قفل مرده (Stale Reclaim):** در `acquireDialogueLease`، قبل از هر نوشتن، وضعیت Lease خوانده می‌شود؛ اگر Lease منقضی نشده ولی ردیفش بیش از ۲ دقیقه دست‌نخورده مانده (یعنی نه Heartbeat آمده، نه Save، نه Release — صاحبش مرده)، درخواست جدید با یک Update شرطی (Compare-and-Swap روی Token و `updatedAt`) قفل را تحویل می‌گیرد. بررسی قبل از Upsert انجام می‌شود تا تلاش ناموفق بعدی خودش `updatedAt` را تازه نکند و قفل یتیم را زنده نگه ندارد.
3. تست‌ها: Unit برای `isDialogueLeaseStale` و ثابت‌ها (`tests/unit/dialogue-lease.test.ts`) و تست Integration برای تحویل Lease یتیم (در کنار تست Lease قبلی که رفتار Busy عادی را قفل می‌کند).

نکته: این مکانیزم قفل‌هایی را که با کد قبلی یتیم شده‌اند هم پوشش می‌دهد؛ کافی است بعد از آپدیت، ۲ دقیقه از آخرین فعالیت آن گفتگو گذشته باشد.

## تست

```powershell
npm --prefix apps/api exec vitest run tests/unit/dialogue-lease.test.ts tests/unit/chat-prefetch.test.ts tests/unit/chat-context-router.test.ts
npm --prefix apps/api run test:unit
```

- تست‌های هدفمند: ۸۵/۸۵ سبز؛ کل Unit: ۱۱۵۰ سبز و همان ۳ Fail قبلیِ شناخته‌شده.
- TypeCheck API: فقط همان ۴ خطای قبلی.
- تست Integration جدید در CI اجرا می‌شود (نیازمند دیتابیس).

> بعد از `git pull` حتماً API را Restart کنید. گفتگوی گیرکرده فعلی هم پس از آپدیت — به‌محض اینکه ۲ دقیقه از آخرین تلاشتان بگذرد — با اولین پیام بعدی آزاد می‌شود.
