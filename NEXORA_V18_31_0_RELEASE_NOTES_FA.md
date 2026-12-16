# NEXORA v18.31.0 — Phase 53: Live Conversational Quality Benchmark

## خلاصه

این نسخه شکاف بین Benchmark قطعی Router و کیفیت واقعی Provider را پوشش می‌دهد. یک Harness زنده اضافه شده که از Prompt اصلی NEXORA، Tool Schemaهای Registry، Router و AiGateway استفاده می‌کند و انتخاب ابزار، آرگومان‌ها، توکن، Latency و هزینه را گزارش می‌دهد.

## تغییرات

- اضافه شدن `ai:benchmark:conversation` در API و Root Package.
- اضافه شدن ۱۰ سناریوی Live فارسی/انگلیسی در دو سطح Smoke و Full.
- ارزیابی زنده Tool Calling برای Task Create، Task Delete، Task Complete، Calendar Move، Routine و Team Assignment.
- شبیه‌سازی فقط ابزارهای Read؛ ابزارهای Write هرگز اجرا نمی‌شوند.
- افزودن No-op Usage Ledger برای جلوگیری از نوشتن Usage Event و مصرف سهمیه روزانه در Benchmark.
- گزارش Provider Attempts، Usage دقیق/تخمینی، P50/P95، Pricing Coverage و هزینه به تفکیک Provider/Model؛ هزینه دقیق فقط با Usage دقیق گزارش می‌شود.
- افزودن چهار سناریوی آفلاین پیوستگی مکالمه برای حذف pending، اصلاح ساعت، پاسخ عنوان و New Topic.
- افزودن تست Fixture و Router/Continuity در `ai-conversation-quality-benchmark.test.ts`.
- اصلاح Regression: ساخت Task همراه با تخصیص عضو، دیگر `update_task` را بی‌دلیل فعال نمی‌کند؛ تکمیل تسک نام‌دار با عبارت طبیعی طولانی‌تر نیز ابتدا Lookup دقیق را اجباری می‌کند.
- اضافه شدن تست رگرسیون برای حفظ رفتار Update هنگام تخصیص به یک Task موجود.

## ایمنی

اجرای عادی فقط Preflight آفلاین است. برای تماس با Provider باید `--live` صریحاً داده شود. فراخوانی‌های زنده ممکن است هزینه داشته باشند. هیچ تغییری در دیتابیس انجام نمی‌شود.

## سازگاری

- نسخه AI: `18.31.0`
- Prisma Schema/Migration: بدون تغییر
- Frontend: بدون تغییر
- وابستگی جدید: ندارد

## دستورات

```powershell
npm --prefix apps/api run ai:benchmark:conversation
npm --prefix apps/api run ai:benchmark:conversation -- --live --suite=smoke
npm --prefix apps/api run ai:benchmark:conversation -- --live --suite=full
```

تست کامل، Typecheck و Build باید در محیط محلی با Node.js حداقل `22.22.2` اجرا شوند. نتیجه Benchmark زنده تا اجرای کاربر اعلام نشده است.
