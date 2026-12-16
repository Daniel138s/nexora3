# NEXORA v18.24 — Sprint 0 Regression Repair

این نسخه بر اساس سورس کامل v18.23 ساخته شده و فقط روی خطاهای واقعی گزارش‌شده در اجرای تست‌ها تمرکز دارد.

## اصلاحات

### 1) پاسخ کوتاه به سؤال عنوان
- پاسخ‌هایی مثل «طراحی دیجیتال» بعد از سؤال «عنوان تسک چی باشه؟» دیگر به‌اشتباه به‌عنوان اصلاح عنوان تفسیر نمی‌شوند.
- پاسخ مستقیم عنوان در اولویت قرار می‌گیرد و مسیر قطعی ساخت Action را کامل می‌کند.
- اصلاح واقعی با «نه، منظورم ...» همچنان از مسیر Correction عبور می‌کند.

### 2) تشخیص سؤال طبیعی عنوان
- سؤال‌های «اسمش چی باشه؟»، «اسم چی باشه؟»، «نامش چیه؟» به Slot عنوان نگاشت می‌شوند.

### 3) جلوگیری از نشت Action قدیمی به درخواست جدید
- وضعیت Action فقط از ابزارهای استفاده‌شده در همین Turn، Actionهای موجود در Scope پیام دستیار، یا عملیات قبلیِ همان Dialogue ادامه پیدا می‌کند.
- آرایه خالی `pendingActionIds` یک Scope صریح است؛ یعنی پیام دستیار در حال پرسیدن سؤال برای درخواست جدید است و نباید Action قدیمی به آن متصل شود.
- یک Regression Test برای سناریوی «تسک قبلی فیزیک در انتظار تأیید است؛ کاربر تسک جدید بدون عنوان می‌سازد و عصر را مشخص می‌کند» اضافه شد.

### 4) جداسازی Context ارسالی به مدل
- وقتی Dialogue State یک درخواست فعال دارد، پیام‌های ارسالی به Conversation Understanding از شروع همان درخواست انتخاب می‌شوند.
- درخواست‌های قدیمی‌تر همان Conversation به‌عنوان Evidence برای عنوان یا زمان درخواست جدید استفاده نمی‌شوند.
- اگر پیام اصلی از تاریخچه حذف شده باشد، فقط Original Request پایدار، آخرین سؤال روشن‌سازی و Turn فعلی به مدل داده می‌شود.

### 5) روشن‌سازی زمان ظهر در Actionهای قدیمی
- برای مکالمات قدیمی که «۶ تا ۷ ظهر» قبلاً به ۱۲:۰۰ تا ۱۳:۰۰ نرمال شده‌اند، هنگام درخواست افزودن به تقویم، تناقض متن اصلی با زمان ذخیره‌شده دوباره بررسی می‌شود.
- تا وقتی کاربر بازه را تأیید نکرده، بلوک تقویم به Action اضافه نمی‌شود.
- پس از تأیید صریح، همان بازه ذخیره‌شده به تقویم متصل می‌شود.

### 6) رفع TypeScript
- متغیر `hasTitle` در تصمیم‌گیری مسیر پاسخ Day-Part استفاده می‌شود.
- تنظیمات سخت‌گیری TypeScript تغییر نکرده‌اند.

## فایل‌های تغییرکرده
- `apps/api/src/modules/ai/chat.service.ts`
- `apps/api/src/modules/ai/conversation-understanding.ts`
- `apps/api/src/modules/ai/dialogue-intelligence.ts`
- `apps/api/src/modules/ai/dialogue-state.ts`
- `apps/api/tests/unit/dialogue-state.test.ts`

## تست‌های مورد انتظار

از مسیر `apps/api` اجرا شود:

```powershell
npx prisma generate
npx vitest run tests/unit/dialogue-state.test.ts tests/unit/conversation-understanding.test.ts tests/unit/chat-context-router.test.ts tests/unit/chat-action-planner.test.ts
npx vitest run tests/integration/ai.test.ts
npm run typecheck
npm run build
npm audit
```

## وضعیت اعتبارسنجی بسته
- TypeScript parser برای پنج فایل تغییرکرده: بدون خطای Syntax.
- بررسی Regex برای سؤال‌های طبیعی عنوان، سؤال AM/PM و تناقض «۶ تا ۷ ظهر»: موفق.
- اجرای کامل Vitest، Typecheck و Build در محیط بسته‌بندی انجام نشده است؛ بنابراین نتیجه سبز تست‌ها ادعا نمی‌شود.
- هیچ Prisma Schema یا Migration در این نسخه تغییر نکرده است.
