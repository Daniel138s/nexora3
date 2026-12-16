# NEXORA v18.33.6 — Opt-in Automatic Scheduling

این نسخه بر پایه v18.33.5 ساخته شده و Phase 56 را اضافه می‌کند: زمان‌بندی خودکار و اختیاری وظایف جدید با استفاده از Unified My Work Scheduling Engine.

## تغییرات اصلی

- افزودن Preference جدید `autoScheduleNewTasks` با مقدار پیش‌فرض خاموش.
- اضافه‌شدن کنترل فعال/غیرفعال‌سازی به Settings → Planning rules در Frontend فارسی/انگلیسی.
- اتصال رویداد `task.created` به Unified Scheduler از طریق Workflow Worker.
- زمان‌بندی وظایف شخصی بر اساس Preference مالک فضای شخصی.
- زمان‌بندی وظایف تیمی فقط برای Assignee واقعی و فقط با Preference فعال همان Assignee؛ تنظیم سازنده یا مدیر پروژه استفاده نمی‌شود.
- رعایت Availability، ظرفیت روزانه، Buffer، Deadline، Start date، Dependency، Internal Schedule Blocks و External Calendar Events.
- جلوگیری از جابه‌جایی یا حذف خودکار بلوک‌های موجود.
- اعلان موفقیت یا نبود زمان آزاد.
- ثبت موفقیت ScheduleBlock و اعلان آن در یک تراکنش.
- محافظت در برابر Replay رویداد و ایجاد بلوک/اعلان تکراری.
- تفکیک `proposal_auto_applied` از `proposal_accepted` برای جلوگیری از یادگیری اشتباه پذیرش کاربر.

## دیتابیس و سازگاری

- یک Migration افزایشی جدید برای `UserPreference.autoScheduleNewTasks` اضافه شده است.
- مقدار پیش‌فرض `FALSE` است؛ رفتار کاربران فعلی تغییر نمی‌کند تا خودشان قابلیت را فعال کنند.
- وابستگی npm جدیدی اضافه نشده است.
- API Preferences و Frontend Settings به‌روزرسانی شده‌اند.
- مسیر دستی AI Planner و تأیید طرح‌های پیشنهادی قبلی حفظ شده است.
- در توسعه محلی، Background Worker باید جداگانه با `npm --prefix apps/api run dev:worker` اجرا شود.

## محدوده فعلی

این نسخه وظایف جدید را به‌صورت خودکار زمان‌بندی می‌کند. بازبرنامه‌ریزی خودکار وظایف موجود پس از تغییر اولویت، Deadline، تخمین زمان یا تعهدات تقویم، در فاز بعدی توسعه داده خواهد شد.

جزئیات: `docs/PHASE56_OPT_IN_AUTOMATIC_SCHEDULING_FA.md`

## اعتبارسنجی

تست‌های جدید Integration به `tests/integration/my-work-scheduling.test.ts` اضافه شده‌اند. اجرای نهایی Typecheck، Vitest و Build باید روی محیط توسعه با Node.js نسخه `22.22.2` یا بالاتر و دیتابیس تست مجزا انجام شود.
