# NEXORA — Phase 2 / Step 3 Delivery Report

## Adaptive Rescheduling Engine

**Base:** NEXORA v18.3 — Phase 2 Step 2 Upgrade  
**Status:** Implementation added; full automated verification is pending in an environment with project dependencies and PostgreSQL.

---

## 1. هدف مرحله

تبدیل قابلیت تشخیص کارهای ازدست‌رفته به یک مسیر واقعی برای بازیابی برنامه؛ به‌طوری‌که NEXORA بتواند کارهای انجام‌نشده را از برنامه و Deadlineها تشخیص دهد، ظرفیت جدید را محاسبه کند، چند سناریوی جایگزین بسازد و فقط پس از تأیید کاربر، بلوک‌های جدید را در تقویم ثبت کند.

این قابلیت روی Unified My Work Engine و همان SchedulePlanProposal / commit pipeline موجود ساخته شده است؛ موتور زمان‌بندی موازی ایجاد نشده است.

## 2. قابلیت‌های پیاده‌سازی‌شده

### 2.1 Recovery Candidate Detection

- شناسایی تسک‌های باز دارای Schedule Block با وضعیت `missed` در ۱۸۰ روز اخیر.
- شناسایی تسک‌های باز با Deadline گذشته.
- پشتیبانی از `taskIds` برای زمانی که کاربر تسک مشخصی را برای بازبرنامه‌ریزی انتخاب می‌کند.
- جلوگیری از واردکردن تسک‌های تکمیل‌شده، لغوشده یا دارای بلوک برنامه‌ریزی‌شده آینده به پیشنهاد بازیابی.
- اجرای همان منطق canonical `sweepMissed` موجود در Calendar قبل از ساخت پیشنهاد؛ بنابراین بلوک‌های زمان‌گذشته‌ای که هنوز `planned` مانده‌اند، مانند رفتار صفحه Calendar به `missed` تبدیل می‌شوند.
- تعداد بلوک‌هایی که در این مرحله تازه به‌عنوان `missed` علامت‌گذاری شده‌اند در پاسخ گزارش می‌شود. این عملیات فقط وضعیت بلوک زمان‌گذشته را نرمال می‌کند و هیچ بلوک جدیدی در تقویم ایجاد نمی‌کند.

### 2.2 Deadline-aware Recovery

- Deadline اصلی تسک حفظ می‌شود و در تحلیل به‌عنوان `overdue` نمایش داده می‌شود.
- برای تسک‌هایی که Deadline آن‌ها پیش از زمان ساخت پیشنهاد گذشته است، Deadline گذشته به‌عنوان محدودیت غیرقابل‌دستیابی در الگوریتم جایگذاری اعمال نمی‌شود؛ در نتیجه موتور می‌تواند یک زمان بازیابی پیشنهاد دهد.
- سیستم صریحاً اعلام می‌کند که زمان جدید، Deadline ازدست‌رفته را به‌صورت گذشته‌نگر محقق نمی‌کند.
- Deadlineهای آینده همچنان محدودیت سخت زمان‌بندی هستند و در Commit نیز مجدداً بررسی می‌شوند.

### 2.3 Task-level Decision Engine

برای هر تسک یکی از اقدام‌های زیر تولید می‌شود:

| Action | کاربرد |
|---|---|
| `reschedule` | زمان جدید در افق و ظرفیت فعلی پیدا شده است. |
| `resolve_dependency` | پیش‌نیاز انجام‌نشده یا چرخه وابستگی مانع زمان‌بندی است. |
| `shorten_or_split` | تسک به بلوک تمرکز پیوسته نیاز دارد و باید تخمین یا امکان تقسیم آن بازبینی شود. |
| `defer_for_capacity` | در افق انتخاب‌شده ظرفیت امن کافی پیدا نشده است. |

هر اقدام شامل دلیل، وضعیت Deadline، تعداد بلوک‌های پیشنهادی، زمان پیشنهادی، دلیل زمان‌بندی‌نشدن، گزینه‌های جایگزین و سطح اطمینان کیفی است.

سطح اطمینان احتمال آماری نیست؛ یک برچسب کیفی مبتنی بر وجود تخمین، شواهد missed و امکان جایگذاری است.

### 2.4 Scenario comparison

سه سناریوی مشترک Planner حفظ شده‌اند:

- `balanced`
- `lighter_load`
- `longer_focus`

هر سناریو تحلیل بازیابی مستقل دارد تا با تغییر سناریو، اقدام‌های مربوط به تسک‌ها نیز مطابق همان برنامه تغییر کند.

### 2.5 My Work UI

- دکمه «بازبرنامه‌ریزی کارهای عقب‌افتاده» به صفحه My Work اضافه شد.
- نتیجه بازیابی در همان Proposal Review فعلی نمایش داده می‌شود.
- تعداد تسک‌های بررسی‌شده، بلوک‌های missed، Deadlineهای گذشته و تسک‌های قابل بازیابی نمایش داده می‌شود.
- اقدام و دلیل هر تسک، همراه با گزینه جایگزین، قابل مشاهده است.
- کاربر می‌تواند سناریو را تغییر دهد، پیشنهاد را رد کند یا آن را تأیید کند.
- اگر سناریو هیچ بلوک قابل اعمالی نداشته باشد، دکمه Commit غیرفعال است.

### 2.6 AI Integration

ابزار جدید `propose_reschedule` اضافه شد.

- درخواست‌های فارسی و انگلیسی مربوط به عقب‌افتادگی و بازیابی برنامه به این ابزار Route می‌شوند.
- این ابزار یک پیشنهاد ذخیره‌شده ایجاد می‌کند، نه تغییر مستقیم تقویم.
- ابزار `commit_schedule` همان مسیر تأیید قبلی را برای Commit استفاده می‌کند.
- Action Preview در Assistant و Agent Center خلاصه بازیابی را نمایش می‌دهد.
- مدل فقط در صورت وجود شواهد، دلیل‌هایی مانند `too_busy` یا `unexpected_work` را ارسال می‌کند.

## 3. Safeguards و صحت داده

- ایجاد بلوک‌های جدید فقط پس از تأیید کاربر انجام می‌شود.
- حذف تسک یا تغییر مالکیت/واگذاری خودکار انجام نمی‌شود.
- برنامه از ظرفیت، تقویم، ساعات کاری، Dependency و Deadlineهای آینده استفاده می‌کند.
- Commit همان Snapshot، مجوز Workspace، وضعیت تسک، وابستگی‌ها، محدودیت‌های زمانی و تداخل تقویم را دوباره بررسی می‌کند.
- تغییر Snapshot باعث منقضی‌شدن پیشنهاد می‌شود.
- Commit تکراری با همان سناریو و انتخاب بلوک‌ها idempotent باقی می‌ماند.
- هیچ Migration دیتابیسی لازم نیست؛ از جدول `SchedulePlanProposal` موجود استفاده شده است.

## 4. API جدید

### Create recovery proposal

`POST /my-work/reschedule/propose`

نمونه ورودی:

```json
{
  "horizonDays": 7,
  "reason": "unexpected_work",
  "notes": "An urgent client request displaced today's planned work"
}
```

مقادیر مجاز `reason`:

- `too_busy`
- `unexpected_work`
- `low_energy`
- `dependency`
- `unclear`
- `other`

فیلدهای `reason` و `notes` اختیاری‌اند.

### Commit / Reject

از مسیرهای موجود استفاده می‌شود:

- `POST /my-work/plans/:id/commit`
- `POST /my-work/plans/:id/reject`

هیچ مسیر Commit جدید یا موازی ساخته نشده است.

## 5. فایل‌های اصلی تغییرکرده

### API / Scheduling

- `apps/api/src/modules/schedule/adaptive-rescheduling.ts` — منطق قطعی تحلیل بازیابی و اقدام‌های تسک.
- `apps/api/src/modules/schedule/adaptive-rescheduling.test.ts` — تست واحد طبقه‌بندی اقدام‌ها و Deadline.
- `apps/api/src/modules/my-work/scheduling.service.ts` — کشف کارهای بازیابی، Snapshot، ساخت سناریوها، ذخیره پیشنهاد و اعتبارسنجی Commit.
- `apps/api/src/modules/my-work/scheduling.schema.ts` — Schema ورودی و داده ذخیره‌شده.
- `apps/api/src/modules/my-work/my-work.controller.ts` — Controller جدید.
- `apps/api/src/modules/my-work/my-work.routes.ts` — Route جدید.
- `apps/api/src/modules/my-work/scheduling.schema.test.ts` — تست Schema.

### AI

- `apps/api/src/modules/ai/ai.tools.ts`
- `apps/api/src/modules/ai/chat-context-router.ts`
- `apps/api/src/modules/ai/prompts.ts`
- `apps/api/src/modules/ai/action-preview.service.ts`
- `apps/api/tests/unit/chat-context-router.test.ts`
- `apps/api/tests/unit/ai-tools.test.ts`
- `apps/api/tests/integration/my-work-scheduling.test.ts`

### Web

- `apps/web/src/features/my-work/queries.ts`
- `apps/web/src/app/(app)/my-work/page.tsx`
- `apps/web/src/lib/api/types.ts`
- `apps/web/src/components/product/agent-center-page.tsx`
- `apps/web/src/components/product/assistant-page.tsx`
- `apps/web/src/app/product-refresh-v16.css`

## 6. تست و Verification

### بررسی‌های انجام‌شده در محیط فعلی

- Transpile/Syntax check برای ۱۹ فایل TypeScript و TSX تغییرکرده: موفق.
- اجرای دستی منطق خالص `buildAdaptiveReschedulingSummary` با سناریوی بازیابی، وابستگی، Deadline گذشته و بلوک‌های تازه Missed: موفق.
- Migration جدید: وجود ندارد.

### تست‌هایی که به پروژه اضافه شده‌اند اما در این محیط اجرا نشده‌اند

- طبقه‌بندی تسک‌های قابل بازیابی، وابسته، نیازمند تقسیم و فاقد ظرفیت.
- حفظ معنای Deadline گذشته.
- اعتبارسنجی Schema و محدودیت Notes.
- Route کردن درخواست‌های فارسی و انگلیسی به `propose_reschedule`.
- بازیابی تسک‌های شخصی و تیمی در یک پیشنهاد.
- نرمال‌سازی بلوک‌های `planned` زمان‌گذشته به `missed`.
- اثبات اینکه پیش از تأیید، بلوک جدیدی ایجاد نمی‌شود.
- Commit پس از تأیید و حفظ بلوک‌های تاریخی Missed.
- اتصال ابزار AI و نمایش Recovery در Action Preview.

### محدودیت اجرای تست کامل

در این محیط `node` برابر `v22.16.0` است، درحالی‌که پروژه حداقل `v22.22.2` می‌خواهد. همچنین `node_modules` نصب‌شده و PostgreSQL قابل استفاده در محیط وجود ندارد. بنابراین اجرای کامل Vitest، Typecheck، Build و Integration Test تأیید نشده است. Syntax check و تست دستی منطق خالص جایگزین این تست‌ها محسوب نمی‌شوند.

## 7. کارهای باقی‌مانده / ریسک‌ها

- اجرای کامل تست‌ها در محیط توسعه پروژه با Node سازگار و PostgreSQL.
- تست دستی UI در Light/Dark و فارسی/انگلیسی.
- تست بار روی کاربرانی با تعداد زیاد بلوک تاریخی و تسک‌های باز.
- افزودن شاخص‌های Observability برای تعداد پیشنهادهای بازیابی، نرخ تأیید/رد و تعداد تسک‌های قابل بازیابی.
- ارزیابی داده واقعی برای کالیبره‌کردن confidence؛ در حال حاضر confidence کیفی و rule-based است.

## 8. مرحله بعد

**Phase 2 — Step 4: Goals & OKR Engine**

- Personal / Team / Organization Goals
- Objective و Key Results واقعی
- Progress مبتنی بر Key Result، نه تعداد تسک‌ها
- Goal hierarchy و parent-child relationships
- Milestones و تاریخچه تغییر پیشرفت
- اتصال Goal به Project و Task
- Goal feasibility و capacity-aware planning
- AI Goal Breakdown و اصلاح مسیر هدف در صورت عقب‌افتادگی

---

**جمع‌بندی:** موتور بازیابی برنامه، Route API، اتصال AI، نمایش در My Work و مسیر Commit امن به سورس اضافه شده‌اند. این تحویل را باید یک پیاده‌سازی Step 3 با تست کاملِ در انتظار محیط مناسب دانست، نه ادعای Build/Integration موفق.
