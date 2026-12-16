# گزارش اصلاحات NEXORA v18.10

## مبنای کار

این اصلاحات روی سورس ZIP نسخه `v18.9 — Persistent Dialogue Intelligence` انجام شده‌اند و بر اساس لاگ ۵۱ تست ناموفق و ۳۰ خطای TypeScript ارسالی کاربر طراحی شده‌اند.

## تغییرات کد

### TypeScript / Prisma
- محدودسازی وضعیت Taskهای ورودی Predictive Intelligence به وضعیت‌های پشتیبانی‌شده.
- پذیرش آرایه‌های readonly در Behavioral Learning.
- ساخت ورودی Chat با narrowing صریح و سازگار با `exactOptionalPropertyTypes`.
- حذف فیلدهای metadata که در نوع واقعی بلوک‌های proposal وجود ندارند.
- اصلاح ورودی اختیاری `limit` برای My Work Calendar.
- افزودن `status` به select رویدادهای تقویم خارجی در Workspace Context.
- اصلاح خروجی parse مربوط به Calendar Provider و حذف مقادیر undefined از query OAuth.
- اصلاح defaultهای Boolean پس از Zod transform.
- حذف فیلدهای undefined از ورودی‌های Update در Project Milestone، Workflow و Workspace.
- استفاده از ورودی Prisma صحیح برای تغییر Owner پروژه و انجام تغییر رابطه در همان تراکنش.
- افزودن `orderBy` به Task groupBy و ایمن‌سازی خواندن `_count`.
- اصلاح دسترسی به workspace مربوط به Schedule Block در مسیر fallback.

### AI Routing و Dialogue
- جلوگیری از انتخاب هم‌زمان ابزارهای `list_tasks` و `list_my_work_tasks` برای یک درخواست واحد.
- تفکیک جابه‌جایی Task از جابه‌جایی Calendar Block.
- هدایت جابه‌جایی Task به `update_task` و نه ابزارهای reschedule تقویم.
- جلوگیری از تبدیل «افزودن تسک موجود به تقویم» به ایجاد Task جدید.
- تشخیص فعالیت «کار عمیق» به‌عنوان بلوک شخصی تقویم.
- اصلاح استخراج عنوان در دستور `Add task: ...`.
- اصلاح تشخیص عملیات جابه‌جایی رویداد فارسی؛ جابه‌جایی بر حذف مقدم است.
- حفظ مسیر deterministic برای تکمیل عنوان Task در مکالمه چندمرحله‌ای؛ این مسیر از فراخوانی غیرضروری مدل جلوگیری می‌کند.
- اصلاح متن صریح فرایند Approval در Prompt.

### Calendar / Scheduling / Access
- بررسی مالکیت Calendar Connection پیش از اعتبارسنجی query؛ این کار از افشای وجود Connection و پاسخ 400 نامناسب جلوگیری می‌کند.
- اعتبارسنجی عنوان Schedule Block پیش از بررسی تعارض زمانی.
- افزودن alias سازگار `/schedule/adaptive/propose` بدون حذف مسیر قدیمی `/schedule/adaptive-propose`.
- افزودن `workspaceId` به خروجی ابزار commit برای بلوک‌های ایجادشده در Workspaceهای متفاوت.

### Reliability / Security
- تبدیل خطای Rate Limit نهایی Groq به خطای پایدار `503 AI_BUSY`؛ در صورت وجود TokenBudget یک Retry کنترل‌شده حفظ شده است.
- رد کردن Base64URL غیر canonical در رمزگشایی Email Outbox تا تغییر بیت‌های padding نیز شناسایی شود.

## اصلاح تست‌ها

- نسخه مورد انتظار Runtime Metadata به `18.10` تغییر می‌کند.
- تست Persistent Dialogue مطابق مسیر deterministic بدون فراخوانی مدل اصلاح شده است.
- تست runaway tool loop با ابزار و شمارش دورهای واقعی هماهنگ شده است.
- تست دسترسی Admin از کاربر فعال غیرادمین استفاده می‌کند؛ کاربر تعلیق‌شده طبق قرارداد Authentication باید 401 دریافت کند.
- تست Calendar Feed از بازه زمانی پایدار روز بعد در ساعات کاری استفاده می‌کند.
- تست‌های Reminder و Focus به‌جای فرض نادرست «حتماً فقط یک HTTP 200»، رفتار خطی‌سازی معتبر عملیات متوالی را بررسی می‌کنند.
- تست My Work با رفتار واقعی sweep که بلوک منقضی‌شده را به `missed` تبدیل می‌کند هماهنگ شده است.
- تست تصمیم‌یار برای بررسی Task بدون deadline، نمونه‌ای شامل همان Task را به‌صورت مستقل می‌سازد.
- تست‌های Routing، Prompt، Groq و رمزنگاری با قرارداد فعلی محصول هماهنگ شده‌اند.

## اعتبارسنجی انجام‌شده در محیط فعلی

- تعداد فایل‌های TypeScript بررسی‌شده در `apps/api/src` و `apps/api/tests`: **۲۷۵**
- خطای Syntax در Parser تایپ‌اسکریپت: **۰**
- Typecheck کامل: **اجرا نشد**
- Vitest: **اجرا نشد**
- Build: **اجرا نشد**
- Prisma migration validation: **اجرا نشد**

علت محدودیت: محیط دارای Node `22.16.0` است، درحالی‌که API حداقل Node `22.22.2` می‌خواهد. همچنین وابستگی `zod@4.6.7` در npm cache موجود نبود و دسترسی به npm Registry در این اجرا برقرار نشد؛ بنابراین `npm ci` کامل نشد.

## موارد باز که نباید موفق فرض شوند

1. خطای 500 سناریوی ایجاد Task متصل به Team Goal هنوز با اجرای مجدد Integration Test و مشاهده body/log runtime تأیید نشده است.
2. نتیجه نهایی تست‌های AI، Calendar، Focus، Reminder و Workspace پس از اعمال patchها باید روی PostgreSQL تست اجرا شود.
3. TypeScript diagnostics پس از تولید مجدد Prisma Client باید دوباره بررسی شود.
4. Providerهای واقعی و OAuth واقعی در این محیط آزمایش نشده‌اند.

## دستورات تأیید روی محیط توسعه

با Node `>=22.22.2` و PostgreSQL تست:

```powershell
cd apps/api
npm ci
npx prisma generate
npx prisma migrate deploy
npm run typecheck
npm test
npm run build
```

در صورت شکست تست، ابتدا body خطای Integration و log امن API را بررسی کنید؛ Assertion را صرفاً برای سبز شدن تغییر ندهید.
