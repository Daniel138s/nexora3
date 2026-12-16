# گزارش ریشه‌یابی Sprint 0 — NEXORA v18.23

## ورودی بررسی

گزارش اجرای محلی v18.22:
- Unit: 61/61 موفق
- Integration AI: 72/78 موفق
- 6 شکست در `assistant chat and tools` و `persistent AI conversations`
- Typecheck: 6 خطا
- Build: موفق
- npm audit: بدون آسیب‌پذیری گزارش‌شده

## تحلیل شکست‌ها

| شکست | علت در مسیر فعلی | اصلاح v18.23 |
|---|---|---|
| پاسخ کوتاه عنوان | پاسخ title در clarification به‌عنوان unresolved short reply به NLU ارجاع می‌شد | تشخیص پاسخ مستقیم title و تکمیل deterministic |
| درخواست فارسی با زمان گفتاری | slot زمان نرمال‌شده به‌قدر کافی در مرحله ساخت Calendar Block استفاده نمی‌شد | بازیابی grounded normalized range در همان Dialogue |
| درخواست جدید و Pending قدیمی | نبود scope در پیام دستیار می‌توانست همه Pending Actionهای مکالمه را فعال کند | عدم فعال‌سازی unscoped action بدون ارجاع/تأیید صریح |
| عنوان جدید با «همین ساعت» | زمان فقط از Dialogue State خوانده می‌شد و ممکن بود آنجا ثبت نشده باشد | fallback محدود به یک Pending Task زمان‌دار و انتقال فقط clock range |
| حفظ عنوان در day-part | تشخیص noon با substring می‌توانست «بعدازظهر» را هم در بعضی ورودی‌ها noon تلقی کند | تطبیق standalone برای noon و تطبیق دقیق afternoon |
| Dialogue State چندمرحله‌ای | پاسخ عنوان برای اجرای deterministic وابسته به مسیر NLU بود | استفاده مستقیم از title answer و حفظ slot در state |

## نکته درباره خطاهای TypeScript گزارش‌شده

در فایل‌های موجود در ZIP v18.22:
- `ConversationUnderstanding` در ابتدای `tests/unit/dialogue-state.test.ts` import شده است.
- نوع کاربر بازگشتی از `signUp` در `tests/helpers.ts` شامل `timezone` است.
- select مربوط به `scheduleBlock` در تست تقویم شامل `id` است.

این سه مورد با گزارش TypeScript کاربر اختلاف دارند؛ احتمال دارد فایل‌های محلی پس از استخراج با سورس ZIP یکسان نبوده باشند. در v18.23، timezone تست به‌صورت مستقیم از Prisma خوانده می‌شود تا وابستگی به نوع پاسخ helper حذف شود. بررسی نهایی Typecheck باید روی همان پوشه‌ای انجام شود که ZIP جدید در آن استخراج شده است.

## محدودیت اعتبارسنجی

در محیط ساخت این بسته، `node_modules` فقط پوشه‌های خالی دارد؛ بنابراین اجرای Vitest و TypeScript واقعی ممکن نیست. Syntax/ساختار سورس بررسی می‌شود، اما این بررسی جایگزین Typecheck، Build و تست Integration نیست.
