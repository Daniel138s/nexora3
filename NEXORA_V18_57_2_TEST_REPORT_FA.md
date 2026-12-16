# گزارش اصلاحات و اعتبارسنجی NEXORA v18.57.2

## خطاهای هدف

1. `TS6133` برای `scheduleBlock` در `task.service.ts`.
2. هفت خطای `TS18048` برای نتیجه‌های `first` و `second` در تست TaskCommand.
3. تست امنیتی hijacked model که به‌اشتباه وجود Pending Action برای شناسهٔ Task کاربر دیگر را فرض می‌کرد.
4. نبود `.env.example` در ریشه و `apps/api` که دو تست env را fail می‌کرد.
5. اجرای Prisma Validate از cwd نامناسب با `npm --prefix ... exec`.

## اصلاحات انجام‌شده

- حذف assignment بلااستفاده بدون تغییر عملیات دیتابیس.
- اضافه‌کردن guard runtime برای نتیجه‌های concurrent و سپس استفاده از خروجی narrow شده.
- تغییر تست امنیتی برای بررسی عدم ساخت Action غیرمجاز و عدم تغییر دادهٔ قربانی.
- بازسازی هر دو فایل نمونهٔ ENV با مقادیر توسعه و کلیدهای placeholder.
- اضافه‌کردن `db:validate` به scripts ریشه و API.

## اعتبارسنجی انجام‌شده در محیط بسته‌بندی

- ZIP ورودی: سالم و قابل استخراج.
- TypeScript transpile/parser برای سه فایل TypeScript تغییرکرده: بدون خطای Syntax.
- JSON هر دو `package.json`: معتبر.
- هر دو فایل ENV با `node:util.parseEnv` خوانده شدند؛ ریشه ۸۷ متغیر و قالب API تعداد ۷۸ متغیر دارد.
- بررسی کلیدها نشان داد قالب ریشه تمام ۷۸ کلید Schema را دارد؛ قالب API عمداً کلیدهای Providerهای جایگزین و سه override مدل تطبیقی را حذف می‌کند.
- تلاش برای `npm ci --offline --ignore-scripts`: به دلیل نبود `zod@4.6.7` در Cache محلی ناموفق بود.
- Node موجود `22.16.0` است؛ حداقل موردنیاز پروژه `22.22.2` است.
- Full Typecheck، Integration Suite، Vitest و Build پس از Patch در این محیط اجرا نشده‌اند؛ دیتابیس PostgreSQL تست کاربر نیز در دسترس این محیط نیست.

## معیار پذیرش پس از Patch

- `task-command.test.ts`: سه تست موجود، از جمله replay هم‌زمان Task + Calendar، موفق شوند.
- `ai.test.ts`: ۹۰ تست موفق شوند؛ تست امنیتی باید بدون Pending Action غیرمجاز موفق شود.
- `env.test.ts`: هر ۱۹ تست موفق شوند و دو تست فایل نمونه ENV نیز سبز باشند.
- Full suite: نسبت به اجرای قبلی، سه شکست ثبت‌شده (یک تست AI و دو تست ENV) برطرف شوند.
- `typecheck` و `build`: بدون خطا.

این موارد معیار پذیرش هستند، نه ادعای اجرای آن‌ها در محیط بسته‌بندی.
