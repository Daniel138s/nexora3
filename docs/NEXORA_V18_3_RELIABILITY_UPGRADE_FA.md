# NEXORA v18.3 — یکپارچه‌سازی برنامه‌ریزی هوشمند و اصلاحات پایداری

## هدف نسخه

این نسخه هسته اجرای AI را به موتور واحد My Work متصل می‌کند تا برنامه‌ریزی شخصی و تسک‌های تیمی تخصیص‌یافته به کاربر از یک مسیر معتبر استفاده کنند. معماری فعلی حفظ شده و تغییرات به‌صورت افزایشی اعمال شده‌اند.

## تغییرات اصلی

### ۱. اتصال AI به Unified My Work

- ابزار جدید `list_my_work_tasks` تسک‌های شخصی و تسک‌های تیمی تخصیص‌یافته به کاربر را در تمام Workspaceهای مجاز فهرست می‌کند.
- `propose_schedule` از `proposeMyWorkSchedule` استفاده می‌کند و دیگر به برنامه‌ریز قدیمی Workspace-local متکی نیست.
- پیشنهاد زمان‌بندی شامل `proposalId` و شناسه سناریوی پیشنهادی است.
- `commit_schedule` برای اعمال پیشنهاد واحد، `proposalId` و `scenarioId` می‌گیرد و از `commitMyWorkSchedulePlan` استفاده می‌کند.
- زمان‌بندی دقیق با `taskId` نیز از مسیر یکپارچه پشتیبانی می‌شود؛ می‌توان در یک عملیات، تسک‌های شخصی و تسک‌های تخصیص‌یافته از چند Workspace را زمان‌بندی کرد. مجوز عضویت، وضعیت تسک، محدودیت شروع/Deadline، Dependency و تداخل‌های تقویم دوباره بررسی می‌شوند.
- جزئیات واقعی سناریوی ذخیره‌شده در کارت تأیید Chat و Agent Center نمایش داده می‌شود و مهلت تأیید با زمان انقضای همان پیشنهاد هماهنگ است.
- قبل از ثبت، Snapshot، عضویت، وضعیت تسک‌ها، ظرفیت روزانه و تداخل‌های تقویم دوباره اعتبارسنجی می‌شوند.
- زمان‌بندی دقیق و صریح همچنان از مسیر بلوک‌های دقیق `commit_schedule` پشتیبانی می‌شود و تأیید کاربر را لازم دارد.

### ۲. Context و Situational Awareness

- تعداد تسک‌های عقب‌افتاده، تسک‌های سررسید امروز و روند تکمیل از تسک‌های شخصی و تسک‌های تیمی تخصیص‌یافته به کاربر محاسبه می‌شود.
- تسک‌های تیمی در Workspaceهایی که کاربر در آن‌ها Guest است، در محاسبه ظرفیت قابل‌برنامه‌ریزی وارد نمی‌شوند.
- زمان تقویم از اجتماع بازه‌های داخلی و رویدادهای خارجی محاسبه می‌شود تا بازه‌های هم‌پوشان دوبار شمرده نشوند.

### ۳. اصلاح Dependency در برنامه‌ریز

- پیش‌نیازهای باز با ترتیب توپولوژیک پردازش می‌شوند.
- تسک وابسته پس از پایان زمانی آخرین بلاک پیش‌نیاز قرار می‌گیرد.
- اگر پیش‌نیاز خارج از مجموعه انتخابی باشد یا قابل زمان‌بندی نباشد، تسک وابسته نیز زمان‌بندی نمی‌شود.
- زنجیره‌های دارای چرخه شناسایی و بدون رزرو زمان، از برنامه خارج می‌شوند.
- ورودی قدیمی `blockedBy` برای برنامه‌ریز Workspace-local حفظ شده است.

### ۴. دسترسی و پاک‌سازی

- Guest نمی‌تواند کامنت را ایجاد، ویرایش یا حذف کند؛ حتی اگر کامنت را قبل از تنزل نقش نوشته باشد.
- Actionهای تأییدنشده بعد از پایان TTL به وضعیت `failed` با خطای `ACTION_EXPIRED` منتقل می‌شوند و هیچ Writeای اجرا نمی‌شود.
- مأموریت Agent منتظر تأیید پس از منقضی شدن Action با نتیجه خطا به صف ادامه بازمی‌گردد؛ عملیات منقضی‌شده Replay نمی‌شود.
- Schedule Proposalهای Draft منقضی‌شده توسط Scheduler به وضعیت `expired` منتقل می‌شوند.
- برای جست‌وجوی کارآمد Actionهای منقضی‌شده، ایندکس `AiPendingAction(status, expiresAt)` اضافه شده است.

### ۵. تنظیمات تجاری Production

- در محیط Production، مقدار `ENFORCE_PLAN_LIMITS=true` اجباری شده است.
- فایل `apps/api/.env.production.example` که راهنمای استقرار به آن ارجاع می‌دهد اضافه شده و مقدارهای تجاری/امنیتی لازم را مشخص می‌کند.
- توسعه و تست همچنان می‌توانند با مقدار پیش‌فرض خاموش کار کنند.

## فایل‌های کلیدی

- `apps/api/src/modules/ai/ai.tools.ts`
- `apps/api/src/modules/ai/chat-context-router.ts`
- `apps/api/src/modules/ai/chat-prefetch.ts`
- `apps/api/src/modules/ai/prompts.ts`
- `apps/api/src/modules/ai/situation-awareness.ts`
- `apps/api/src/modules/ai/agent-run.service.ts`
- `apps/api/src/modules/my-work/scheduling.service.ts`
- `apps/api/src/modules/schedule/planner.ts`
- `apps/api/src/modules/tasks/task-comment.service.ts`
- `apps/api/src/config/env.ts`
- `apps/api/src/scheduler.ts`
- `apps/api/prisma/migrations/20261204170000_ai_action_expiration_index/migration.sql`

## مهاجرت دیتابیس

قبل از اجرای نسخه جدید در محیطی که دیتابیس آن به‌روز است:

```bash
cd apps/api
npm run db:deploy
```

این Migration فقط ایندکس جدید Actionهای منقضی‌شده را ایجاد می‌کند؛ داده‌های موجود را حذف یا بازنویسی نمی‌کند.

## تست‌های اضافه‌شده

- اتصال ابزارهای AI به برنامه‌ریزی و Commit واحد My Work
- مشاهده تسک‌های شخصی و تیمی از ابزار AI
- تجمیع Context شخصی و تیمی
- رعایت ترتیب Dependency و توقف وابستگی‌های غیرقابل زمان‌بندی
- شناسایی چرخه Dependency
- جلوگیری از ویرایش/حذف کامنت توسط Guest
- منقضی شدن Pending Action و Schedule Proposal
- اجباری بودن محدودیت‌های پلن در Production

## محدودیت تأیید این بسته

در محیط ساخت این بسته، نصب وابستگی‌ها به علت عدم دسترسی DNS به npm registry کامل نشد. نسخه Node محیط نیز `22.16.0` بود، درحالی‌که پروژه `22.22.2` یا بالاتر می‌خواهد. بنابراین اجرای کامل TypeScript typecheck، Vitest، Prisma Client generation، Migration روی PostgreSQL و Build نهایی در این محیط تأیید نشده است.

Parse نحوی فایل‌های TypeScript/TSX در `apps/api` و `apps/web` انجام شد و خطای Syntax مشاهده نشد. همچنین ترتیب Dependency، پیش‌نیاز غایب و چرخه Dependency در یک اجرای مستقل از Planner بررسی شد. چند بررسی TypeScript ایزوله برای Planner و سرویس‌های جدید نیز انجام شد؛ این موارد جایگزین Typecheck کامل پروژه و اجرای Vitest نیستند.

## تنظیمات لازم در Production

```env
NODE_ENV=production
ENFORCE_PLAN_LIMITS=true
```

همچنین باید سایر متغیرهای الزامی Production و قیمت واقعی Provider انتخاب‌شده مطابق راهنمای استقرار پروژه تنظیم شوند.
