# NEXORA v18.71.0 — رفع باگ «دستیار می‌گوید به تسک‌ها دسترسی ندارم»

## گزارش کاربر

سؤال «Summarize my most important tasks for today based on due dates and priority.» با این پاسخ برمی‌گشت:

> I don't have access to your task list right now… Since your current task list is empty, I cannot identify any due dates or priorities for today.

## علت ریشه‌ای

مسیر پاسخ این سؤال: Router آن را `workspace_insight` شخصی تشخیص می‌دهد و ابزار `list_my_work_tasks` را انتخاب می‌کند — درست. اما Prefetch قطعی چت (`chat-prefetch.ts`) عبارت‌های رتبه‌بندی مثل «most important tasks» و «priority» را به‌عنوان **فیلتر** `priority=high` تفسیر می‌کرد. برای کاربری که تسکِ با اولویت High ندارد (یا تسک‌های امروزِ او اولویت‌های دیگری دارند)، Slice خالی برمی‌گشت و مدل همان را «لیست خالی / بدون دسترسی» گزارش می‌کرد؛ درحالی‌که درخواست کاربر «رتبه‌بندی بر اساس موعد و اولویت» بود، نه «فقط تسک‌های High».

## رفع

در `apps/api/src/modules/ai/chat-prefetch.ts`:

1. **فیلتر اولویت فقط با عبارت صریح:** Cue مربوط به High به «high-priority» صریح (و معادل‌های فارسی «اولویت بالا») محدود شد؛ «important tasks» و «priority tasks» دیگر فیلتر نمی‌سازند.
2. **تشخیص درخواست رتبه‌بندی/خلاصه** (`TASK_RANKING_CUE`): برای عبارت‌هایی مثل most important / top tasks / based on priority / summarize…tasks (و فارسی: مهم‌ترین، بر اساس اولویت، اولویت‌بندی) کل فهرست باز بدون فیلتر اولویت و با سقف بزرگ‌تر (۲۰ مورد برای My Work) واکشی می‌شود تا مدل خودش بر اساس Priority و Due Date رتبه‌بندی کند.
3. **Fallback خروجی خالی:** اگر با وجود این، Slice فیلتردارِ تسک‌ها صفر ردیف برگرداند، `runPrefetch` یک‌بار بدون فیلتر اولویت دوباره اجرا می‌کند و یادداشت توضیحی به نتیجه اضافه می‌کند تا مدل هرگز نتیجه‌ی فیلتر-خالی را «لیست خالی/عدم دسترسی» گزارش نکند.
4. تست‌های Regression برای جمله دقیق گزارش‌شده (انگلیسی و فارسی) در `chat-prefetch.test.ts` و `chat-context-router.test.ts` اضافه شد.

## تست

```powershell
npm --prefix apps/api exec vitest run tests/unit/chat-prefetch.test.ts tests/unit/chat-context-router.test.ts
npm --prefix apps/api run test:unit
```

- تست‌های هدفمند: ۸۳/۸۳ سبز.
- کل Unit: ۱۱۴۸ سبز، ۳ Fail قبلیِ شناخته‌شده (با Stash روی درخت تمیز هم تأیید شد؛ بی‌ربط به این تغییر).
- TypeCheck API: فقط همان ۴ خطای قبلیِ شناخته‌شده.

> نکته: این تغییر بک‌اند است؛ بعد از `git pull` حتماً سرور API را Restart کنید و سؤال را در یک گفتگوی تازه بپرسید.
