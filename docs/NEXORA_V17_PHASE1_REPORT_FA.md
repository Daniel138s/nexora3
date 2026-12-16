# گزارش اجرای Phase 1 --- Unified Work Engine

**نسخه:** NEXORA v17\
**سورس مبنا:** NEXORA v16 همراه اصلاحات Phase 0\
**وضعیت:** کد API و تست‌های Integration اضافه شده‌اند؛ Typecheck و اجرای
Integration در این محیط تأیید نشده است.

## 1. خروجی Phase 1

ماژول مستقل `my-work` اضافه شد. این ماژول از Workspace انتخاب‌شده در
Header استفاده نمی‌کند و بر اساس هویت کاربر احراز هویت‌شده، عضویت‌های او را
از دیتابیس می‌خواند.

### Endpointهای اضافه‌شده

  ----------------------------------------------------------------------------
  Method                  Endpoint                     کاربرد
  ----------------------- ---------------------------- -----------------------
  GET                     `/api/v1/my-work/overview`   شمارش Workspaceها و
                                                       خلاصه کارهای باز
                                                       شخصی/تیمی

  GET                     `/api/v1/my-work/items`      فهرست یکپارچه وظایف
                                                       قابل اقدام کاربر
  ----------------------------------------------------------------------------

### Queryهای `/items`

  -----------------------------------------------------------------------
  پارامتر                             مقادیر / توضیح
  ----------------------------------- -----------------------------------
  `page`, `pageSize`                  صفحه‌بندی؛ pageSize بین 1 تا 100

  `source`                            `personal` یا `team`

  `workspaceId`                       محدودکردن به Workspaceای که کاربر
                                      عضو آن است؛ Workspace غیرمجاز 404
                                      می‌دهد

  `status`                            پیش‌فرض `open`؛ همچنین `all`,
                                      `todo`, `in_progress`, `done`,
                                      `cancelled`

  `priority`                          `low`, `medium`, `high`, `urgent`

  `projectId`                         فیلتر پروژه

  `dueAfter`, `dueBefore`             بازه موعد بر اساس ISO 8601

  `overdue`                           فقط کارهای باز با موعد گذشته؛ با
                                      `status` غیر از `open` ترکیب نمی‌شود

  `q`                                 جست‌وجو در عنوان و توضیحات

  `sort`, `order`                     مرتب‌سازی بر اساس `dueAt`,
                                      `priority`, `createdAt`,
                                      `updatedAt`
  -----------------------------------------------------------------------

نمونه:

``` http
GET /api/v1/my-work/items?source=team&status=open&sort=dueAt&order=asc
Authorization: Bearer <access-token>
```

برای My Work ارسال `X-Workspace-Id` لازم نیست؛ حتی اگر کلاینت آن Header
را بفرستد، فهرست بر اساس تمام Workspaceهای مجاز کاربر ساخته می‌شود.

## 2. قرارداد Scope و جداسازی داده

### وظایف شخصی

فقط Taskهایی وارد My Work می‌شوند که:

-   Workspace آن‌ها از نوع `personal` باشد.
-   مالک Workspace همان کاربر احراز هویت‌شده باشد.
-   `Task.userId` برابر همان کاربر باشد.
-   کاربر هنوز عضو Workspace باشد.

### وظایف تیمی

فقط Taskهایی وارد My Work می‌شوند که:

-   Workspace آن‌ها از نوع `team` باشد.
-   کاربر عضو فعال همان Workspace باشد.
-   `Task.assigneeId` برابر همان کاربر باشد.

Task تیمی که کاربر صرفاً ایجاد کرده ولی به او تخصیص نیافته است، به صف
اجرای شخصی او اضافه نمی‌شود. Task تخصیص‌یافته به عضو دیگر نیز نمایش داده
نمی‌شود.

### کنترل عضویت در Query

علاوه بر خواندن عضویت‌ها برای resolve کردن Scope و نام Workspace، شرط
عضویت مجدداً داخل Query اصلی Task اعمال می‌شود. در نتیجه اگر عضویت کاربر
هم‌زمان با درخواست لغو شود، Query نباید Task آن Workspace را برگرداند.

هیچ جدول یا کپی جدیدی برای UnifiedTask ساخته نشده است؛ مدل اصلی `Task`
همچنان تنها منبع حقیقت باقی می‌ماند.

## 3. شکل داده خروجی

هر آیتم شامل این داده‌ها است:

-   شناسه Task، عنوان، توضیحات، وضعیت، اولویت و موعد
-   تخمین زمان، انرژی، تمرکز و امکان تقسیم کار
-   `source`: شخصی یا تیمی
-   Workspace و نقش کاربر در آن
-   Project و Project Milestone در صورت وجود
-   Assignee
-   پیش‌نیازها و وضعیت `dependencyState`
-   Labelها
-   حداکثر سه ScheduleBlock برنامه‌ریزی‌شده آینده متعلق به همین کاربر
-   `scheduledState`
-   شمارنده Comment و Subtask
-   `permissions`: امکان مشاهده، ویرایش، تکمیل و زمان‌بندی

برای Guest، مشاهده مجاز است اما `canEdit`, `canComplete` و `canSchedule`
برابر false هستند. کنترل نهایی مجوز همچنان در API دامنه‌ای مربوط به
عملیات نوشتن انجام می‌شود؛ این DTO جایگزین مجوز سمت سرور نیست.

## 4. فایل‌های اضافه / تغییرکرده

### ماژول جدید

-   `apps/api/src/modules/my-work/my-work.schema.ts`
-   `apps/api/src/modules/my-work/my-work.service.ts`
-   `apps/api/src/modules/my-work/my-work.controller.ts`
-   `apps/api/src/modules/my-work/my-work.routes.ts`

### اتصال Router

-   `apps/api/src/routes/index.ts`

ماژول با `authenticate` و `apiRateLimiter` ثبت شده است و عمداً از
`resolveWorkspaceContext` استفاده نمی‌کند.

### تست‌های Integration

-   `apps/api/tests/integration/my-work.test.ts`

سناریوهای پوشش‌داده‌شده در تست:

1.  جمع‌آوری Task شخصی و Taskهای تخصیص‌یافته از دو Team Workspace
2.  عدم نمایش Task تیمی بدون Assignee یا تخصیص‌یافته به شخص دیگر
3.  عدم نمایش داده کاربر خارج از Workspace
4.  بی‌اثر بودن Header انتخاب Workspace روی Scope سراسری My Work
5.  فیلتر source، workspace، status، priority، جست‌وجو و overdue
6.  خلاصه overview
7.  پاسخ 404 برای Workspace غیرعضو
8.  مجوز read-only برای Guest
9.  صفحه‌بندی و ترتیب پایدار

## 5. اعتبارسنجی انجام‌شده

  بررسی                                     نتیجه
  ----------------------------------------- ----------------------------------------
  TypeScript Parser روی فایل‌های تغییرکرده   موفق
  بررسی Syntax روی کل API                   نیازمند اجرای مجدد در محیط Node سازگار
  API Typecheck                             اجرا نشده
  Integration Tests با PostgreSQL           اجرا نشده
  Prisma Generate                           اجرا نشده
  API Build                                 اجرا نشده

این محیط همچنان Node `22.16.0` دارد، درحالی‌که پروژه حداقل `22.22.2`
می‌خواهد؛ وابستگی‌ها و Prisma Client تولیدشده نیز در محیط نصب نیستند.
بنابراین تست‌های Integration نوشته شده‌اند اما اجراشده یا سبز اعلام
نمی‌شوند.

## 6. محدودیت عمدی Phase 1

این فاز هنوز زمان‌بندی یکپارچه را اعمال نمی‌کند. ScheduleBlockها فقط
به‌صورت اطلاعات برنامه‌ریزی موجود روی هر Task خوانده می‌شوند. ساخت Proposal
چندWorkspace، Commit تراکنشی و ادغام همه تعهدات تقویم در Planner مربوط
به Phase 2 است.

همچنین این فاز هنوز UI نهایی My Work را نمی‌سازد؛ تجربه فرانت‌اند در Phase
3 قرار دارد.

## 7. معیار خروج

از نظر پیاده‌سازی API، مسیرهای پایه و تست‌های پذیرش نوشته شده‌اند. Phase 1
فقط پس از اجرای Typecheck، Prisma Generate و Integration Tests با
PostgreSQL و رفع خطاهای احتمالی قابل تأیید نهایی است.

**گام بعدی پس از اعتبارسنجی:** Phase 2 --- Unified Scheduling and
Proposal Commit؛ توسعه Planner چندWorkspace با Snapshot، سناریوهای قابل
بررسی و Commit تراکنشی.
