# NEXORA v18.21 — Conversational Intelligence Core

## هدف

بازطراحی مرحله‌ای مغز مکالمه برای فهم فارسی/انگلیسی طبیعی، محاوره‌ای، ناقص، دارای غلط تایپی و پیام‌های وابسته به زمینه؛ بدون اجبار کاربر به استفاده از عبارت‌های دستوری از پیش تعریف‌شده.

## تغییرات

### Backend
- افزودن `conversation-understanding.ts` به‌عنوان semantic fallback مدل‌محور برای turnهای مبهم، correctionها، short replyها، فعل‌های اجرایی دارای غلط تایپی و عبارت‌های زمان‌دار بدون فعل.
- استفاده از Structured Output از طریق AiGateway با سقف خروجی ۴۲۰ توکن.
- پشتیبانی از تبدیل زمان گفتاری به بازه ۲۴ساعته فقط با evidence صریح؛ بازه مبهم همچنان clarification می‌خواهد.
- grounding تمام slotهای استخراج‌شده با evidence موجود در user messages.
- جلوگیری از expose شدن write tools برای intent مبهم یا inferred.
- نگاشت محدود domain/action به ابزارهای ثبت‌شده.
- افزودن فهم عبارت‌های فارسی `به اسم` و `اسمش` در استخراج عنوان Task.
- تشخیص correctionهای کوتاه مانند «نه، فیزیک ۴».
- اصلاح عنوان یک pending task بدون ساخت action تکراری و با حفظ زمان‌بندی قبلی.
- ثبت عنوان action تأییدشده در Dialogue State با source برابر `verified_action`.
- تقویت دستورهای Chat برای فهم زبان طبیعی و عدم تکرار سؤال.

### Tests
- افزودن تست‌های unit برای evidence grounding، confidence/explicitness gate، no-verb escalation، greeting fast path و رد زمان ۲۴ساعته بدون evidence کافی.
- افزودن Integration برای فهم درخواست فارسی با زمان گفتاری و آماده‌سازی یک Task همراه Calendar Block.
- افزودن سناریوهای استخراج عنوان با `به اسم`.
- افزودن تست correction در Dialogue Intelligence.
- افزودن تست Integration برای اصلاح عنوان pending task بدون duplicate.

### Database / Frontend
- Prisma schema تغییر نکرده است.
- Migration جدید نیاز نیست.
- قرارداد API و UI تأیید عملیات تغییر نکرده‌اند.

## اعتبارسنجی

در محیط بسته‌بندی این نسخه، npm dependencies و اجرای کامل تست‌ها تأیید نشده‌اند. نسخه تا دریافت خروجی محلی `typecheck`, `build`, `ai.test.ts` و full `vitest`، Production-verified نیست.
