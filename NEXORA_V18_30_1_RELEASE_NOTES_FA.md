# NEXORA v18.30.1 — Chat Follow-up Reliability Hotfix

این نسخهٔ اصلاحی بر اساس خروجی واقعی Vitest نسخهٔ 18.30.0 آماده شده است. در اجرای گزارش‌شده، ۸۸۹ تست از ۸۹۳ تست موفق و چهار تست ناموفق بودند. این نسخه روی سه مسیر مشخص‌شده در آن گزارش سخت‌گیری بیشتری اعمال می‌کند؛ با این حال، اجرای کامل Vitest در محیط بسته‌بندی ممکن نشد و نتیجهٔ نهایی باید روی محیط محلی پروژه تأیید شود.

## اصلاحات

### 1. تفکیک «یه کار بساز» از بلوک تقویم مطالعه

درخواست محاوره‌ای «یه کار برام درست کن برای مطالعه ریاضی» دیگر به‌خاطر وجود واژهٔ «مطالعه» به‌عنوان بلوک مستقل تقویم تفسیر نمی‌شود. یک الگوی محدود برای ساخت Task عمومی اضافه شده است؛ الگوهای مستقل «زمان مطالعه/کار عمیق بگذار» همچنان به مسیر تقویم می‌روند.

### 2. ادامهٔ درست تغییر ساعت پس از سؤال تکمیلی

وقتی NEXORA برای تغییر ساعت یک بلوک تقویم یا Routine ثبت‌شده سؤال می‌پرسد، پاسخ کوتاه بعدی مانند «۱۹ تا ۲۱» با همان موجودیت تأییدشده مرتبط می‌ماند. برای این تشخیص فقط به مقدار ذخیره‌شدهٔ `expectedSlot` وابسته نیستیم؛ متن سؤال قبلی نیز بررسی می‌شود.

### 3. به‌روزرسانی امن Pending Action

ویرایش آرگومان‌های Pending Action اکنون از یک مسیر مشترک و تراکنشی استفاده می‌کند. این مسیر پیش از تغییر، قفل mutation کاربر را می‌گیرد و وضعیت `pending`، شناسه کاربر، فضای کاری و زمان انقضا را در شرط update بررسی می‌کند. بنابراین ویرایش ساعت تسک، Routine یا بلوک تقویم با تأیید هم‌زمان همان Action رقابت نمی‌کند و Action جدید/تکراری ساخته نمی‌شود.

### 4. حفظ رفتارهای قبلی

- ساخت Task همراه با بلوک تقویم همچنان یک Action اتمیک و نیازمند تأیید است.
- جابه‌جایی بلوک ثبت‌شده همچنان با `update_calendar_block` انجام می‌شود، نه حذف و ساخت مجدد.
- برنامه‌های تکرارشونده همچنان از Routine و occurrenceهای مستقل استفاده می‌کنند.
- فرانت‌اند بدون تغییر باقی مانده است.
- Migration جدیدی اضافه نشده است.

## بررسی روی سیستم محلی

ابتدا وابستگی‌ها را نصب کن و سپس تست‌های مرتبط را اجرا کن:

```powershell
npm --prefix apps/api ci
npm --prefix apps/web ci
npm --prefix apps/api run typecheck
npm --prefix apps/api test -- tests/unit/chat-context-router.test.ts tests/integration/ai.test.ts tests/unit/ai-gateway.test.ts
```

برای اینکه اگر خطای HTTP 500 باقی مانده بود، stack trace واقعی آن در خروجی Vitest دیده شود، قبل از اجرای تست این متغیر را در همان پنجرهٔ PowerShell تنظیم کن:

```powershell
$env:NEXORA_TEST_LOG_LEVEL = "error"
npm --prefix apps/api test -- tests/integration/ai.test.ts -t "updates the existing pending task time|reschedules the verified calendar block|creates a recurring study routine"
```

در پایان کل تست‌ها و Build را اجرا کن:

```powershell
npm --prefix apps/api test
npm --prefix apps/api run build
npm --prefix apps/web run build
```

## وضعیت اعتبارسنجی این بسته

- TypeScript syntax transpilation برای دو فایل تغییرکرده موفق بود.
- Full typecheck، Vitest و production build در محیط بسته‌بندی اجرا نشدند؛ نصب npm در این محیط به‌دلیل در دسترس نبودن DNS رجیستری npm کامل نشد.
- بنابراین این نسخه به‌عنوان تست کامل‌شده معرفی نمی‌شود. اگر هرکدام از سه تست Integration هنوز 500 داد، stack trace حاصل از `NEXORA_TEST_LOG_LEVEL=error` برای تعیین علت دقیق لازم است.

این نسخه هیچ Migration جدیدی ندارد و فایل `.env` یا کلید API در آرشیو قرار نگرفته است.
