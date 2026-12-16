# NEXORA v14 — AI Assistant & Core UX Refresh

## هدف

رفع اصطکاک تجربه چت و بهبود تعاملات اصلی بدون بازنویسی معماری محصول. این مرحله از ساختار workspace، APIهای فعلی و الگوی تأیید اقدام‌های AI استفاده می‌کند.

## جریان چت

### Token streaming

- در مسیر plain-text بدون tool، GapGPT با `stream: true` فراخوانی می‌شود.
- parser رویدادهای SSE را با حفظ فاصله‌ها و chunkهایی که در مرز event شکسته شده‌اند پردازش می‌کند.
- اگر gateway پاسخ JSON بدهد یا provider دیگری streaming نداشته باشد، پاسخ کامل به‌عنوان یک delta تحویل داده می‌شود.
- درخواست‌های tool-enabled همچنان non-streaming هستند تا متن میانیِ پیش از tool call به‌عنوان پاسخ نهایی نمایش داده نشود.

### Stop response

1. رابط کاربری برای هر درخواست یک `AbortController` می‌سازد.
2. سیگنال به `api.stream` و `fetch` منتقل می‌شود.
3. API با بسته‌شدن درخواست یا پاسخ، سیگنال لغو را فعال می‌کند.
4. سیگنال به `chat.service`، `AiGateway`، `AiConcurrencyGate` و providerهای پشتیبانی‌شده منتقل می‌شود.
5. اگر درخواست در صف باشد از صف خارج می‌شود؛ اگر provider در حال پاسخ باشد، fetch فعال لغو می‌شود.

### Retry و Regenerate

- اگر پیام کاربر ذخیره شده ولی پاسخ دستیار ذخیره نشده باشد، ارسال مجدد همان متن در همان گفتگو از ردیف user موجود استفاده می‌کند.
- Regenerate فقط آخرین پاسخ تکمیل‌شده را هدف می‌گیرد.
- پاسخ قبلی تنها وقتی حذف می‌شود که آخرین پیام assistant و پیام قبل از آن user باشد.
- اگر Action مرتبط هنوز pending یا executing باشد، Regenerate با خطای قابل فهم رد می‌شود.
- پس از حذف پاسخ قبلی، همان پیام user دوباره پردازش می‌شود؛ ردیف user جدید ساخته نمی‌شود.

## تاریخچه گفتگو

- فیلتر سمت کلاینت روی عنوان و preview گفتگوها.
- تغییر نام از طریق `PATCH /ai/conversations/:id`.
- حذف از طریق `DELETE /ai/conversations/:id` با ConfirmDialog.
- کنترل‌های تاریخچه هنگام اجرای درخواست غیرفعال می‌شوند تا کاربر ناخواسته بین گفتگوها جابه‌جا نشود.

## Action review

- جزئیات آرگومان‌های ذخیره‌شده برای Action به شکل key/value نمایش داده می‌شود.
- وضعیت pending و executing از هم متمایز است.
- تأیید و رد به mutationهای موجود متصل‌اند؛ هیچ Action صرفاً به‌دلیل نمایش در UI اجرا نمی‌شود.

## Workspace context

- Tasks، Projects، Calendar و Documents از endpointهای واقعی بررسی می‌شوند.
- وضعیت هر منبع به‌صورت Checking، Ready یا Offline نشان داده می‌شود.
- متن راهنما توضیح می‌دهد که منابع هر پاسخ با توجه به موضوع درخواست و دسترسی workspace انتخاب می‌شوند؛ UI ادعا نمی‌کند تمام داده‌ها در هر پاسخ استفاده شده‌اند.
- اطلاعات پروژه فعال و موعدهای نزدیک فقط از پاسخ timeline واقعی نمایش داده می‌شوند.

## Task creation UX

- تایپوگرافی و فاصله‌گذاری فرم New Task بهبود یافت.
- شمارنده طول عنوان اضافه شد.
- وضعیت loading/error/empty برای پروژه‌ها، اعضای تیم، هدف‌ها، milestoneها و وظایف پیش‌نیاز اضافه شد.
- درخواست‌های ناموفق در همان فرم امکان retry دارند و انتخاب‌های وابسته در حالت بارگذاری/خطا غیرفعال می‌شوند.

## Global search

- جست‌وجوی یکپارچه روی endpointهای Tasks، Projects و Documents.
- نتایج پروژه به صفحه پروژه و نتایج سند به همان سند در Documents deep-link می‌شوند.
- میانبر Ctrl/Cmd + K حفظ شده است.

## تست‌ها

تست‌های جدید در مسیرهای زیر افزوده شده‌اند:

- `apps/api/tests/unit/ai-gateway.test.ts`
- `apps/api/tests/unit/chat-history.test.ts`
- `apps/api/src/modules/ai/providers/gapgpt.provider.test.ts`
- `apps/web/tests/api-stream.test.ts`
- `apps/web/tests/pages.test.tsx`

Build و اجرای کامل تست‌ها باید روی Node.js حداقل 22.22.2 انجام شود.
