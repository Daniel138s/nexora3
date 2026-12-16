# NEXORA v18.20 — AI Chat & Calendar Runtime Stabilization

## چرا این نسخه ساخته شد؟

گزارش اجرای محلی v18.19 نشان داد 821 تست از 838 تست موفق‌اند، اما 17 تست شکست خورده و TypeScript نیز چهار خطا گزارش کرده است. شکست‌های Chat عمدتاً از یک خطای ترتیب مقداردهی در مسیر deterministic task creation می‌آمدند: متغیر block-scoped به نام `window` پیش از مقداردهی خوانده می‌شد و درخواست‌های چت با خطای runtime/HTTP 500 متوقف می‌شدند.

## تغییرات Backend

1. **رفع خطای اصلی Task + Calendar**
   - ابتدا بازه زمانی parse می‌شود و بعد `calendarRequested` محاسبه می‌شود.
   - هر Task دارای بازه دقیق شروع و پایان، حتی بدون ذکر واژه «تقویم»، به‌عنوان تعهد تقویمی در نظر گرفته می‌شود.
   - درخواست‌های بدون بازه همچنان فقط Task می‌سازند، مگر کاربر صریحاً درخواست تقویم داده باشد؛ در آن حالت ابتدا زمان دقیق پرسیده می‌شود.

2. **ترمیم مکالمه‌های قدیمی فاقد Dialogue State**
   - هنگام گزارش نبودن بلوک تقویم، ابتدا Task ID تأییدشده در Dialogue State استفاده می‌شود.
   - اگر مکالمه legacy هنوز state record نداشته باشد، شناسه فقط از نتیجه یک عملیات `create_task` اجراشده و یکتای ثبت‌شده در همان مکالمه بازیابی می‌شود.
   - همچنان هیچ ID ساخته‌شده توسط مدل یا تطبیق فازی عنوان برای تغییر داده استفاده نمی‌شود.
   - مالکیت و دسترسی workspace قبل از آماده‌سازی `commit_schedule` بررسی می‌شود و وجود بلوک قبلی مانع ایجاد مورد تکراری است.

3. **رفع TypeScript در Dialogue State**
   - دسترسی به عضو اول آرایه task ID با کنترل مقدار `undefined` سازگار با `noUncheckedIndexedAccess` و `exactOptionalPropertyTypes` شد.

4. **حفظ اعتبارسنجی Goal Plan**
   - منطق سخت‌گیرانه‌ای که اجازه نمی‌دهد موعد Task بعد از موعد Milestone باشد تغییر نکرده است.
   - تست ویرایش Plan اصلاح شد تا وقتی کاربر موعد Milestone را جلو می‌آورد، موعد Taskهای فرزند را نیز در محدوده همان Milestone نگه دارد. تست همچنان Plan نامعتبر را رد می‌کند.

## دیتابیس و Frontend

- هیچ Prisma schema یا migration جدیدی لازم نیست.
- هیچ تغییر Frontend لازم نیست؛ خروجی Calendar همچنان از ScheduleBlockهای ذخیره‌شده خوانده می‌شود.
- ساخت Task و Calendar Block همچنان در یک مسیر approval و transaction اتمیک انجام می‌شود.

## اعتبارسنجی در محیط بسته‌بندی

- TypeScript syntax transpilation برای سه فایل TypeScript تغییرکرده موفق بود.
- Parser smoke check با ورودی فارسی و پاسخ «بعد از ظهر» عنوان «فیزیک 2» و بازه 18:00 تا 20:00 را در `Asia/Tehran` استخراج کرد.
- اجرای کامل Vitest، Typecheck و Build در این محیط انجام نشد: نصب وابستگی‌ها از npm Registry در زمان مجاز کامل نشد و Node موجود `22.16.0` است، درحالی‌که پروژه Node `22.22.2` یا بالاتر می‌خواهد.
- بنابراین این نسخه هنوز Production-verified اعلام نمی‌شود؛ خروجی اجرای محلی کاربر مرجع تأیید نهایی است.

## دستورات تأیید محلی

با Node.js نسخه `22.22.2` یا بالاتر، از مسیر `apps/api`:

```powershell
npm ci
npm run test -- tests/unit/chat-action-planner.test.ts tests/unit/dialogue-state.test.ts
npm run test -- tests/integration/ai.test.ts
npm run typecheck
npm run build
npm audit
npm test
```

نکته: دستور `npm test` (و `npm run test -- ...`) ابتدا `prisma generate` را اجرا می‌کند. اجرای مستقیم `npx vitest run ...` این مرحله را انجام نمی‌دهد؛ بنابراین پس از نصب تازه، ممکن است خطای `Cannot find module '../generated/prisma/client.js'` دیده شود. در صورت استفاده مستقیم از Vitest، ابتدا `npx prisma generate` را اجرا کنید.
