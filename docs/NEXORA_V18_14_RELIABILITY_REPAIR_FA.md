# NEXORA v18.14 — AI & Workspace Reliability Repair

تاریخ: 2026-12-06

## مبنای کار
این نسخه از سورس کامل `NEXORA_v18_13_Team_Goal_Task_Link_Repair` ساخته شده است. فرانت‌اند و قراردادهای موجود API عمداً بازنویسی نشده‌اند.

## اصلاحات اعمال‌شده

### 1) ادامه مکالمه پس از پاسخ Day-Part
- پاسخ‌هایی مانند «عصر»، «بعدازظهر» و `evening` دیگر فقط در همان نوبت تفسیر نمی‌شوند.
- پاسخ روزبخش از تاریخچه مکالمه بازیابی و روی بازه مبهم اولیه اعمال می‌شود.
- Guardهای ابهام زمانی از متن حل‌شده استفاده می‌کنند؛ در نتیجه پس از دریافت «عصر» نباید همان سؤال AM/PM دوباره تکرار شود.

### 2) تکمیل عنوان Task پس از چند سؤال
- اگر NEXORA بعد از یک درخواست ساخت Task، ابتدا درباره AM/PM و سپس درباره عنوان سؤال کند، پاسخ عنوان به همان درخواست متصل می‌شود.
- این مسیر deterministic است و برای تبدیل پاسخ کوتاه عنوان به Action جدید به Tool Calling مدل وابسته نیست.
- منطق انتخاب Pending Action قبلی دست‌نخورده باقی مانده تا درخواست جدید به Task قبلی متصل نشود.

### 3) حفظ وضعیت Completed در ادامه مکالمه
- وقتی یک عملیات نوشتنی قبلاً تأیید و تکمیل شده، سؤال بعدی درباره همان موجودیت نباید صرفاً به‌دلیل طبقه‌بندی مبهم Intent، وضعیت را به `needs_retry` تنزل دهد.
- این حفظ وضعیت فقط برای ادامه همان مکالمه، بدون Mutation صریح جدید و بدون Pending/Executing Action جدید انجام می‌شود.

### 4) زمان‌بندی دستی در برابر Availability
- ثبت دستی یک بازه دقیق انتخاب‌شده توسط کاربر دیگر صرفاً به‌دلیل خارج بودن از ساعات کاری پیش‌فرض رد نمی‌شود.
- کنترل تعارض واقعی، رویدادهای خارجی، وابستگی Task، ظرفیت روزانه و وضعیت قابل زمان‌بندی Task حفظ شده‌اند.
- Commit یک Proposal تولیدشده توسط Planner همچنان Availability را رعایت می‌کند، مگر اینکه فراخواننده صریحاً سیاست دیگری تعیین کند.

### 5) تأیید نتیجه واقعی Create Task
- پیش از علامت‌گذاری Action از نوع `create_task` به‌عنوان `executed`، شناسه Task برگشتی در دیتابیس و در همان User/Workspace بررسی می‌شود.
- اگر Action شامل Calendar Block باشد، وجود Block، اتصال آن به Task و انطباق زمان با ورودی تأییدشده نیز بررسی می‌شود.
- در صورت عدم امکان تأیید، سیستم نباید پیام موفقیت قطعی نشان دهد.

### 6) پایدارسازی اجرای تست‌ها
- اجرای Vitest به یک Worker محدود شده؛ تست‌های Integration دیتابیس مشترک دارند و در سطح فایل‌ها باید سریالی اجرا شوند.
- خروجی‌های کامپایل‌شده `dist/**` از کشف تست حذف شده‌اند تا تست‌های stale یا duplicate کنار سورس اجرا نشوند.

## فایل‌های تغییرکرده
- `apps/api/src/modules/ai/chat.service.ts`
- `apps/api/src/modules/ai/dialogue-state.ts`
- `apps/api/src/modules/schedule/schedule.service.ts`
- `apps/api/vitest.config.ts`

## شواهد بررسی‌شده در این محیط
- بررسی Syntax با Node `--experimental-strip-types --check` برای هر چهار فایل تغییرکرده: موفق.
- بررسی ساختار ZIP ورودی: موفق.
- Typecheck کامل، Vitest، Build و Integration روی PostgreSQL در این محیط اجرا نشده‌اند.
- محیط موجود Node `v22.16.0` است؛ پروژه Node `>=22.22.2` می‌خواهد.
- نصب وابستگی‌ها و دریافت Audit metadata به‌دلیل عدم دسترسی شبکه به `registry.npmjs.org` ممکن نشد.

## موارد باز و صریح
### npm audit
گزارش کاربر شامل ۵ آسیب‌پذیری (۱ Critical و ۴ High) بود:
- `cross-spawn`
- `effect` از مسیر `@prisma/config` / `prisma`
- `ws`

در این محیط نتوانستم نسخه‌های patched را از npm Registry دریافت کنم و `package-lock.json` را به‌صورت معتبر بازتولید کنم. عمداً `npm audit fix --force` اجرا نشده؛ چون خروجی گزارش‌شده Downgrade شکننده Prisma را پیشنهاد می‌کرد. این موارد در این نسخه «رفع‌شده» اعلام نمی‌شوند.

## دستورات تأیید روی محیط توسعه
با Node `22.22.2` یا بالاتر:

```powershell
cd apps/api
npm ci
npx prisma generate
npx prisma migrate deploy
npm run typecheck
npm test
npm run build
npm audit
```

برای بررسی دقیق شکست‌های قبلی به‌صورت مستقل:

```powershell
npm test -- tests/integration/ai.test.ts -t "extends a pending task action with a linked calendar block and commits both atomically|does not reuse an older pending task while collecting fields for a new task|recovers the exact legacy same-task calendar follow-up and affirmative confirmation|resumes an ambiguous personal calendar request after the user clarifies the day-part|persists structured dialogue state across a multi-turn Persian task creation"

npm test -- tests/integration/workspaces.test.ts -t "cancels the previous assignee's future schedule blocks when a team task is reassigned|serializes team task completion against the assignee's calendar writes"
```

## وضعیت انتشار
این بسته یک **اصلاح سورس آماده بررسی** است، نه Release تأییدشده Production. تا اجرای کامل Typecheck، تست‌ها، Build و Audit روی Node و PostgreSQL سازگار، آماده‌بودن تجاری تأیید نمی‌شود.
