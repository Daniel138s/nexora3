# گزارش تحویل NEXORA — Phase 2 / Step 4

## Goals & OKR Intelligence Engine

### خلاصه

در این مرحله مدل Goal از یک رکورد ساده و شخصی به یک ساختار workspace-scoped برای اهداف شخصی، تیمی و سازمانی توسعه داده شد. همچنین Key Result به‌عنوان معیار اصلی سنجش خروجی اضافه شد؛ بنابراین وقتی یک Goal دارای Key Result باشد، درصد پیشرفت آن از میانگین وزنی نتایج کلیدی محاسبه می‌شود، نه از تعداد Taskهای انجام‌شده.

این تحویل، زیرساخت و مسیر اصلی OKR را پیاده‌سازی می‌کند؛ هنوز Stepهای Team Intelligence و Project Risk Prediction جزو این تحویل نیستند.

## قابلیت‌های پیاده‌سازی‌شده

### 1) Goal Model و Hierarchy

- اضافه‌شدن `workspaceId` و انتقال Goalهای قدیمی به Personal Workspace مالک قبلی در Migration.
- اضافه‌شدن `ownerId` مستقل از ایجادکننده Goal.
- اضافه‌شدن `parentGoalId` و ارتباط والد/فرزند با جلوگیری از چرخه.
- اضافه‌شدن سطح هدف: `personal`, `team`, `organization`.
- اضافه‌شدن دوره هدف: `weekly`, `monthly`, `quarterly`, `yearly`, `custom`.
- اضافه‌شدن `startDate` و استفاده از timezone فضای کاری برای تاریخ‌های Goal و Milestone.
- اتصال چند پروژه به یک Goal از طریق `GoalProject`.

### 2) Key Results

مدل‌های جدید:

- `KeyResult`
- `KeyResultHistory`
- `GoalProgressHistory`

هر Key Result شامل عنوان، توضیحات، واحد، جهت سنجش، مقدار مبنا، مقدار فعلی، مقدار هدف، وزن و مهلت مستقل است.

جهت‌ها:

- `increase`: مقدار بیشتر بهتر است.
- `decrease`: مقدار کمتر بهتر است.
- `maintain`: نزدیک‌ماندن به مقدار هدف مطلوب است؛ در این نسخه تلورانس پیش‌فرض ۵ درصد مقدار هدف به‌عنوان heuristic استفاده می‌شود.

فرمول پیشرفت:

- Increase: `(current - baseline) / (target - baseline) × 100`
- Decrease: `(baseline - current) / (baseline - target) × 100`
- Maintain: امتیاز نزدیکی به مقدار هدف با تلورانس ۵ درصد.

مقادیر نهایی بین صفر تا صد محدود می‌شوند. پیشرفت Goal برابر میانگین وزنی Key Resultهاست. وزن باید مثبت و محدود باشد.

اگر Goal هنوز Key Result نداشته باشد، برای سازگاری با داده‌های قدیمی، محاسبه قبلی مبتنی بر Task و سپس Milestone به‌عنوان fallback حفظ شده است.

### 3) Workspace و Permission

- تمام مسیرهای Goal با `resolveWorkspaceContext` محافظت می‌شوند.
- فهرست و جزئیات Goal فقط در Workspace انتخاب‌شده قابل مشاهده است.
- Goal شخصی فقط در Personal Workspace قابل ایجاد است.
- در Team Workspace فقط Goal سطح Team یا Organization قابل ایجاد است؛ این قانون مانع نمایش ناخواسته هدف شخصی در فضای تیمی می‌شود.
- اعضای تیم Goal را می‌خوانند؛ ویرایش ساختار Goal، Key Result، Milestone و حذف آن فقط برای Owner/Admin فضای کاری یا Owner خود Goal مجاز است.
- تغییر Owner توسط Owner/Admin انجام می‌شود و Owner جدید باید عضو فعال همان Workspace باشد.
- Guest نمی‌تواند Goal جدید بسازد.
- Task می‌تواند به Goal یا Milestone همان Workspace متصل شود؛ اتصال بین Workspaceها رد می‌شود.
- دسترسی AI و Dashboard نیز به Workspace انتخاب‌شده محدود شده است.

### 4) APIهای جدید و توسعه‌یافته

- `POST /goals/:id/key-results`
- `PATCH /goals/:id/key-results/:keyResultId`
- `PATCH /goals/:id/key-results/:keyResultId/progress`
- `DELETE /goals/:id/key-results/:keyResultId`

همچنین CRUD موجود Goal و Milestone اکنون workspace-scoped است. ایجاد و ویرایش Goal از فیلدهای level، period، startDate، parentGoalId، ownerId و projectIds پشتیبانی می‌کند.

### 5) Progress History و Audit

- هر ایجاد یا تغییر مقدار Key Result در `KeyResultHistory` ثبت می‌شود.
- بعد از تغییرات مؤثر بر پیشرفت، Snapshot در `GoalProgressHistory` ثبت می‌شود.
- ایجاد، ویرایش، حذف Goal و عملیات Key Result دارای Audit Log هستند.
- جزئیات Goal حداکثر ۳۰ Snapshot پیشرفت و ۱۲ ثبت آخر هر Key Result را برمی‌گرداند.

### 6) AI Integration

ابزارهای جدید:

- `propose_goal_plan`: با هدف و Deadline آینده، پیش‌نویس قابل بررسی می‌سازد. این ابزار Goal یا Task واقعی ایجاد نمی‌کند؛ کاربر باید Draft را در Planner بررسی و Apply کند.
- `goal_intelligence`: تحلیل مبتنی بر Key Resultهای وزن‌دار، Deadline، Milestone، پروژه‌های مرتبط و کارهای عقب‌افتاده را ارائه می‌دهد.

فرآیند Goal Planning موجود نیز توسعه داده شد تا Draft بتواند Key Resultهای اندازه‌پذیر را تولید و هنگام Apply در همان Transaction ایجاد کند.

- AI Draft در Workspace انتخاب‌شده ساخته می‌شود.
- Workspace و timezone در Draft ذخیره می‌شوند.
- Apply دوباره عضویت کاربر در Workspace را بررسی می‌کند.
- Re-plan مربوط به Goal تیمی نیز به Workspace صحیح محدود شده و دیگر فقط به `userId` ایجادکننده وابسته نیست.
- ابزار تحلیل AI صراحتاً اعلام می‌کند که نرخ پیشرفت هفتگی موردنیاز یک heuristic است، نه پیش‌بینی آماری آموزش‌دیده یا احتمال قطعی.

### 7) Frontend

- فرم Goal: سطح، دوره، تاریخ شروع، مهلت، هدف والد، Owner و پروژه‌های مرتبط.
- صفحه جزئیات Goal: بخش Key Results، درصد و وزن هر نتیجه، تاریخچه اندازه‌گیری، تاریخچه پیشرفت Goal، پروژه‌های مرتبط و اهداف فرزند.
- ویرایش Goal و Key Result بر اساس مجوزهای Workspace/Owner نمایش داده می‌شود.
- ویرایش مقدار فعلی Key Result تاریخچه جدید ثبت می‌کند.
- صفحه Draft Editor امکان بررسی و ویرایش Key Resultهای پیشنهادی AI را پیش از Apply فراهم می‌کند.

## Migration

فایل:

`apps/api/prisma/migrations/20261204210000_goals_okr_intelligence/migration.sql`

این Migration:

1. Enumهای GoalLevel، GoalPeriod و KeyResultDirection را اضافه می‌کند.
2. Goalهای قدیمی را به Personal Workspace مالکشان متصل می‌کند.
3. در صورت نبود Personal Workspace برای هر Goal قدیمی، Migration را با خطا متوقف می‌کند؛ داده را بی‌صدا حذف یا حدس نمی‌زند.
4. مدل‌های KeyResult، KeyResultHistory، GoalProject و GoalProgressHistory را ایجاد می‌کند.
5. Foreign Key، Index و Check Constraintهای لازم را اضافه می‌کند.

قبل از اجرای Migration روی محیط واقعی، Backup دیتابیس الزامی است. Migration روی PostgreSQL واقعی در این محیط اجرا نشده است.

## تست‌ها اضافه‌شده

- محاسبه پیشرفت Increase / Decrease / Maintain.
- تجمیع وزن‌دار Key Resultها.
- اطمینان از اینکه وجود Key Result، پیشرفت مبتنی بر Task را کنار می‌زند.
- ایجاد Goal تیمی و Key Result در Workspace صحیح.
- اتصال Task به Goal تیمی.
- ثبت تاریخچه مقدار و Snapshot پیشرفت.
- جلوگیری از دسترسی خارج از Workspace.
- جلوگیری از قرارگرفتن Goal شخصی در Team Workspace.
- ساخت Goal، Key Result و Task از AI Draft در Team Workspace.
- Re-plan کردن Taskهای Goal تیمی.

## وضعیت اعتبارسنجی در این محیط

- بررسی نحوی TypeScript/TSX با TypeScript Compiler سراسری: هیچ خطای Syntax (TS1xxx) مشاهده نشد.
- Full Typecheck، Vitest، Build و Prisma Validate اجرا نشدند.
- نصب وابستگی‌های API با `npm ci` به Timeout رسید؛ محیط Node فعلی `22.16.0` است، درحالی‌که پروژه حداقل `22.22.2` می‌خواهد.
- PostgreSQL در دسترس نبود؛ بنابراین Migration و Integration Test دیتابیسی تأیید نشده‌اند.

این گزارش بین «تست نوشته‌شده» و «تست اجراشده» تفاوت می‌گذارد و نتیجه‌ای را که اجرا نشده موفق اعلام نمی‌کند.

## گام بعدی

Phase 2 / Step 5 — Team Capacity & Performance Intelligence:

- ظرفیت قابل برنامه‌ریزی اعضا در افق‌های آینده.
- تشخیص توزیع نامتعادل بار کاری.
- پیشنهاد تخصیص بر اساس مهارت، ظرفیت، وابستگی و دسترسی.
- محافظت از برنامه شخصی اعضا و نمایش فقط اطلاعاتی که مجوز اشتراک آن وجود دارد.
- تحلیل عملکرد بر اساس پیچیدگی و کیفیت، نه صرفاً تعداد Task.
