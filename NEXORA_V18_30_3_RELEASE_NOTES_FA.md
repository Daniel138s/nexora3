# NEXORA v18.30.3 — Calendar Follow-up & Team Assignment Repair

این نسخه بر اساس لاگ واقعی تست‌های v18.30.2 ساخته شده است. خطای 500 دیگر یک حدس نیست: Stack Trace نشان داد که آرایهٔ تاریخچهٔ مکالمه به تابعی داده می‌شد که متن رشته‌ای انتظار دارد.

## اصلاحات

### 1. رفع علت اصلی سه خطای 500

در پنج مسیر مرتبط با ویرایش زمان Pending Task، Pending Routine، Pending Calendar Block و موجودیت‌های تأییدشده، ورودی تابع `applyCalendarDayPartClarification` از `boundedHistory` (آرایهٔ پیام‌ها) به `resolvedCalendarText` (متن رشته‌ای و حل‌شدهٔ مکالمه) تغییر کرد.

این اصلاح از رسیدن آرایه به `normalizeDialogueText` و خطای `value.replace is not a function` جلوگیری می‌کند. همچنین parser آخرین بازهٔ زمانی گفته‌شده توسط کاربر را از context معتبر مکالمه می‌خواند.

### 2. رفع خطاهای TypeScript مربوط به آرگومان تقویم

آرگومان‌های pending calendar update اکنون به‌صورت `Record<string, unknown>` ساخته می‌شوند؛ بنابراین حذف فیلدهای قدیمی `targetDate` و `targetDay` با نوع آبجکت سازگار است و فیلدهای دیگر حفظ می‌شوند.

### 3. اصلاح تخصیص تسک به عضو تیم

درخواست‌هایی مثل `Create a task and assign it to a teammate` دیگر در مسیر میان‌بر فقط `create_task` را دریافت نمی‌کنند. ابزار `list_workspace_members` نیز در دسترس قرار می‌گیرد و در مسیر deterministic، ابتدا فهرست اعضای همان Workspace خوانده می‌شود؛ سپس ساخت تسک با شناسهٔ عضو تأییدشده انجام می‌شود.

این مسیر درخواست تخصیص را به‌اشتباه update روی یک تسک موجود تلقی نمی‌کند. برای زبان فارسی نیز تست بازگشتی اضافه شده است.

## رفتارهای حفظ‌شده

- تغییر Pending Action همان Action قبلی را به‌روزرسانی می‌کند؛ Action تکراری ساخته نمی‌شود.
- تغییر زمان Calendar Block همچنان با `update_calendar_block` و تأیید کاربر انجام می‌شود.
- زمان قبلی تا زمان تأیید تغییر در تقویم باقی می‌ماند.
- هیچ assignee ID از طرف مدل حدس زده نمی‌شود؛ ابتدا باید عضو از Workspace خوانده شود.
- هیچ تغییری در فرانت‌اند یا Prisma Migration ایجاد نشده است.

## بررسی انجام‌شده در محیط بسته‌بندی

- بررسی syntax/transpile برای `chat.service.ts`، `chat-context-router.ts` و تست Router موفق بود.
- Router smoke test برای درخواست تخصیص انگلیسی و فارسی موفق بود؛ همچنین ترتیب اجباری `list_workspace_members` سپس `create_task` بررسی شد.
- Calendar parser smoke test برای اصلاح بازهٔ ۱۹ تا ۲۱ و تفسیر «شب» موفق بود.
- **Typecheck کامل، Vitest کامل و Production Build در این محیط اجرا نشدند.** نصب npm با timeout متوقف شد و Node موجود `v22.16.0` از حداقل نسخهٔ پروژه (`>=22.22.2`) پایین‌تر است. این موارد باید روی محیط محلی کاربر با Node v24.18.0 اجرا شوند.

## دستورات تأیید محلی

```powershell
npm --prefix apps/api run typecheck

$env:NEXORA_TEST_LOG_LEVEL = "error"
npm --prefix apps/api test -- tests/integration/ai.test.ts -t "updates the existing pending task time|reschedules the verified calendar block|creates a recurring study routine"
npm --prefix apps/api test -- tests/unit/chat-context-router.test.ts tests/unit/chat-action-planner.test.ts tests/unit/dialogue-intelligence.test.ts

npm --prefix apps/api test
npm --prefix apps/api run build
npm --prefix apps/web run build
```

تا وقتی این دستورات روی محیط محلی موفق نشده‌اند، این نسخه را برای Production منتشر نکن.
