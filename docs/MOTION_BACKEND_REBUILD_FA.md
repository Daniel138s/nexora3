# بازطراحی Backend برای محصول هم‌سطح Motion

**وضعیت:** پیاده‌سازی هسته چندفضایی و تیمی روی کدبیس موجود NEXORA  
**تاریخ:** 2026-12-02

## جهت محصول

NEXORA از یک دستیار برنامه‌ریزی شخصی به یک پلتفرم جامع مدیریت کار و پروژه برای افراد و تیم‌ها توسعه داده می‌شود. Motion معیار کیفیت محصول، عمق تجربه و رفتار هوشمند است؛ نه منبعی برای کپی‌کردن کد یا معماری خصوصی.

## تصمیم مهم معماری

Backend موجود Express 5 + TypeScript حفظ شده است. مهاجرت به NestJS در این مرحله ارزش عملی متناسب با ریسک و هزینه بازنویسی ندارد. لایه‌های فعلی API، Agent Worker، Scheduler و AI Gateway حفظ می‌شوند و قابلیت‌های جدید در ماژول‌های مستقل اضافه می‌شوند.

## موارد بازطراحی‌شده

- Multi-Tenant Workspace با Personal و Team Workspace
- عضویت، دعوت، نقش‌های owner/admin/member/guest و انتقال مالکیت
- ایجاد Personal Workspace هنگام ثبت‌نام و backfill کاربران قدیمی
- Projectهای workspace-scoped با owner مستقل از creator
- Taskهای workspace-scoped با assignee، parent/subtasks، labels، dependencies، comments، start/due date و priority شامل urgent
- کنترل دسترسی مهمان به‌صورت read-only
- حفظ داده‌های مشترک در صورت حذف سازنده: creator/authorها nullable و SetNull شده‌اند؛ حذف حساب مالک Team Workspace تا انتقال مالکیت مسدود است
- Workspace Activity Feed
- Documents و Wiki foundation با revision history
- Workspace Analytics و Team Capacity
- جستجوی سراسری اولیه در Task، Project، Document title و اعضای Workspace
- Focus Sessions و Reminders دارای workspace context
- زمان‌بندی در Team Workspace برای taskهای تخصیص‌یافته به کاربر جاری
- AI Conversation، Action و Agent Run دارای workspaceId
- ابزارهای AI برای اعضای تیم، پروژه‌ها، وظایف، اسناد و تحلیل workspace
- ارسال دعوت‌نامه از طریق Email Outbox در صورت پیکربندی ایمیل؛ در حالت توسعه، توکن یک‌بار به سازنده دعوت برگردانده می‌شود

## اصول امنیت و جداسازی داده

1. تمام APIهای workspace-scoped از هدر `X-Workspace-Id` استفاده می‌کنند؛ در نبود آن، Personal Workspace کاربر انتخاب می‌شود.
2. Middleware عضویت کاربر را بررسی می‌کند؛ سرویس‌ها نیز مالکیت workspace را مجدداً بررسی می‌کنند.
3. شناسه workspace از مدل زبانی دریافت نمی‌شود؛ از Context احراز هویت‌شده سرور به ابزارها منتقل می‌شود.
4. مدل AI به دیتابیس دسترسی مستقیم ندارد. ابزارها Zod validation و سرویس‌های تجاری را فراخوانی می‌کنند.
5. عملیات نوشتنی AI به‌صورت Action Proposal ذخیره می‌شوند و قبل از اجرا نیازمند تأیید کاربر هستند.
6. Task assignee و Project owner باید عضو همان workspace باشند؛ triggerهای PostgreSQL نیز این شرط را کنترل می‌کنند.
7. Guest می‌تواند بخواند اما اجازه ایجاد یا تغییر پروژه، وظیفه، سند، کامنت، یادآور یا برنامه کاری ندارد.
8. Tokenهای دعوت فقط به‌صورت hash ذخیره می‌شوند؛ در صورت فعال بودن ایمیل تراکنشی، token رمزگذاری‌شده در outbox قرار می‌گیرد.

## محدودیت‌های صریح نسخه فعلی

این بازطراحی، هسته مدیریت workspace، پروژه، وظیفه، سند، تحلیل و AI را پوشش می‌دهد؛ اما به معنی تکمیل تمام قابلیت‌های Motion نیست. موارد زیر همچنان نیازمند Sprintهای مستقل هستند:

- OAuth واقعی و همگام‌سازی دوطرفه Google Calendar و Microsoft Outlook
- Workflow Builder و اجرای خودکار Trigger/Action
- Meeting capture، transcription و استخراج action items
- Gantt/Timeline APIهای پیشرفته و baseline/snapshot
- جستجوی کامل متن اسناد با PostgreSQL full-text و semantic search
- Billing تیمی/seat-based و محدودیت تعداد اعضا بر اساس پلن
- تست فشار و benchmark واقعی در محیط production-like

## روش مهاجرت

Migration جدید به‌صورت additive طراحی شده است: Workspace شخصی برای هر کاربر موجود ساخته می‌شود و Project، Task، AI Conversation، AI Action، Agent Run، Reminder و Focus Session قدیمی به Personal Workspace منتقل می‌شوند. داده‌های مشترک با حذف سازنده از بین نمی‌روند. پیش از deploy روی دیتابیس واقعی باید backup گرفته شود و Migration روی clone داده production آزمایش شود.

## معیار پذیرش Backend Core

- کاربر جدید پس از ثبت‌نام Personal Workspace دارد.
- عضو تیم فقط داده Workspaceهایی را می‌بیند که عضو آن‌هاست.
- task در یک workspace با assignee خارج از همان workspace قابل ثبت نیست.
- guest نمی‌تواند داده را تغییر دهد.
- حذف سازنده، داده مشترک تیم را حذف نمی‌کند.
- AI در Workspace انتخاب‌شده کار می‌کند و Actionهای pending از Workspace دیگر قابل مشاهده یا اجرا نیستند.
- برنامه‌ریز تیم فقط taskهای تخصیص‌یافته به کاربر جاری را زمان‌بندی می‌کند.
- تست‌های integration و migration روی PostgreSQL واقعی موفق هستند.
