# NEXORA v18.33.0 — Phase 54.2
## Intelligent Context & Token Optimization

### هدف مرحله

کاهش ورودی غیرضروری مدل بدون حذف شواهد لازم برای فهم مکالمه، انتخاب ابزار، امنیت عملیات یا تصمیم‌گیری برنامه‌ریزی. این مرحله از یک مدل اصلی فعلی استفاده می‌کند و هیچ مدل ثانویه‌ای اضافه نمی‌کند.

## تغییرات پیاده‌سازی‌شده

### 1) بودجه تطبیقی Context

ماژول `chat-context-budget.ts` بودجه نرم و قابل تست را بر اساس Intent، پروفایل اجرایی و وجود ادامه مکالمه تعیین می‌کند:

| مسیر | سقف تاریخچه ارسالی | سقف Prefetch | آیتم Memory |
|---|---:|---:|---:|
| مکالمه ساده / Fast | 1,400 کاراکتر | ندارد | حداکثر 3 در صورت نیاز |
| درخواست عادی / Balanced | 2,600 کاراکتر | 4,800 برای Workspace Insight | حداکثر 3 |
| Planning / Reasoning | 4,500 کاراکتر | 7,200 | حداکثر 4 |
| ادامه مکالمه فعال | تاریخچه موجود تا سقف قبلی 4,500 حفظ می‌شود | بر اساس Intent | بر اساس Intent |

این اعداد سقف نرم هستند، نه محدودیت سخت. پیام فعلی کاربر، وضعیت تأیید، داده‌های ضروری مکالمه و Schema ابزارها برای رسیدن به عدد هدف حذف یا ناقص نمی‌شوند. اگر پیام فعلی به‌تنهایی از بودجه بزرگ‌تر باشد، کامل نگه داشته می‌شود.

### 2) فشرده‌سازی امن تاریخچه

برای درخواست‌های مستقل، قدیمی‌ترین پیام‌های کامل حذف می‌شوند تا بودجه تاریخچه رعایت شود. پیام نهایی کاربر هرگز کوتاه نمی‌شود. در ادامه مکالمه، زنجیره سؤال و جواب فعال حفظ می‌شود؛ چون حذف عنوان، تاریخ، ساعت یا پاسخ تکمیلی می‌تواند باعث اجرای اشتباه شود.

### 3) Prompt فشرده فقط برای یک ابزار Read-only

Prompt جدید `CHAT_SYSTEM_READ_COMPACT` فقط وقتی فعال می‌شود که تمام شرایط زیر برقرار باشد:

- Intent از نوع `workspace_insight` باشد.
- دقیقاً یک ابزار از فهرست مجاز Read-only در دسترس باشد.
- هیچ Pending Action، ادامه مکالمه، Dialogue State یا Conversation Understanding فعال نباشد.
- Workspace Snapshot، Prefetch، Memory یا Situation Context اضافی ارسال نشود.

این مسیر هیچ ابزار نوشتنی را نمی‌پذیرد. برای Planning، درخواست‌های چندابزاری، تغییرات Workspace و مکالمات چندمرحله‌ای، Prompt کامل یا Compact Action قبلی حفظ می‌شود.

در اندازه‌گیری ثابت این نسخه با تاریخ و منطقه زمانی مشخص، Prompt خواندنی فشرده 2,155 کاراکتر و Prompt کامل 9,924 کاراکتر بود؛ یعنی 78.3٪ کاهش طول متن System Prompt در همان نمونه. این عدد کاهش قطعی توکن کل درخواست یا هزینه Provider نیست؛ ورودی واقعی باید از Usage خود Provider خوانده شود.

### 4) کنترل اندازه Prefetch و Memory

- سقف Prefetch کل برای Workspace Insight به 4,800 و برای Planning به 7,200 کاراکتر محدود شده است.
- هر نتیجه Prefetch نیز با توجه به نوع درخواست محدود می‌شود.
- محدودیت نتیجه باعث حذف بی‌صدای ابزار جایگزین نمی‌شود؛ اگر نتیجه ناموفق یا ناقص باشد، ابزار همچنان برای فراخوانی مدل در دسترس می‌ماند.
- نام ابزارهای تکراری و قطعات System Prompt با محتوای کاملاً یکسان قبل از ارسال حذف می‌شوند.
- تعداد Memoryهای مرتبط به 3 یا 4 مورد محدود می‌شود؛ متن Factها بازنویسی یا به شکل مخرب کوتاه نمی‌شود.

### 5) Prompt Attribution و Token Observability

در لاگ‌های `AI chat context prepared` و `AI chat workflow completed` فقط اندازه‌ها و دسته‌بندی‌ها ثبت می‌شوند؛ هیچ Prompt، متن کاربر، محتوای Memory، آرگومان ابزار یا Credential ثبت نمی‌شود.

دسته‌ها شامل موارد زیر هستند:

- Base System Prompt و Safety Segments
- Semantic Intent و Conversation Understanding
- Persisted Dialogue State و Pending Action
- Prefetched Workspace Data و Workspace Snapshot
- Situation و Memory
- Conversation History
- Tool Results در تاریخچه
- Tool Schemas
- Serialization / Runtime Instructions

برای هر Round، `inputChars`، تخمین کاراکترمحور توکن و در صورت ارائه Provider، `providerInputTokens` و `providerOutputTokens` ثبت می‌شود. عدد دقیق Provider مرجع هزینه است. تخمین `ceil(chars / 3)` فقط برای Attribution و زمانی که Provider Usage نداده است استفاده می‌شود و Tokenizer واقعی نیست.

### 6) Prompt Caching

هیچ قابلیت Cache اختصاصی یا Header فرضی به درخواست GapGPT اضافه نشده است. پشتیبانی و تعرفه Cache در Endpoint/مدل فعلی تأیید نشده؛ بنابراین ادعای صرفه‌جویی Cache نداریم. ترتیب Prompt همچنان به شکل System Policy در ابتدا و Context متغیر در ادامه نگه داشته شده تا در صورت تأیید رسمی Provider، امکان استفاده آینده بررسی شود.

## سازگاری و ایمنی

- مدل اصلی GapGPT و نام مدل فعلی تغییر نکرده است.
- هیچ Provider یا مدل دوم اضافه نشده است.
- هیچ Migration دیتابیس وجود ندارد.
- هیچ وابستگی npm جدیدی اضافه نشده است.
- هیچ فایل Frontend تغییر نکرده است.
- Approval، مالکیت Workspace، اعتبارسنجی Tool و شناسه‌های تأییدشده تغییر نکرده‌اند.
- هیچ Prompt یا داده شخصی در Prompt Attribution لاگ نمی‌شود.

## دستورات بررسی

از ریشه پروژه:

```powershell
npm --prefix apps/api run ai:context:check
npm --prefix apps/api run typecheck
npm --prefix apps/api test -- tests/unit/chat-context-budget.test.ts tests/unit/chat-model-routing.test.ts tests/unit/ai-prompts.test.ts tests/unit/chat-history.test.ts tests/unit/chat-context-router.test.ts
npm --prefix apps/api test
npm --prefix apps/api run build
npm --prefix apps/web run build
```

Benchmark واقعی Provider، در صورت تمایل و با توجه به هزینه:

```powershell
npm --prefix apps/api run ai:benchmark:conversation -- --live --suite=smoke
```

برای مقایسه مصرف، لاگ `AI chat context prepared` و `AI chat workflow completed` را برای همان Prompt و همان مکالمه قبل و بعد مقایسه کنید. ورودی Provider در چند Round جمع می‌شود؛ بنابراین معیار اصلی، مجموع `providerInputTokens` در تمام Roundها و در نهایت `cost per successful action` است، نه فقط اندازه اولین Prompt.

## اصلاح شکنندگی دو تست Schedule

در خروجی ارسالی از نسخه 18.32.1، تست‌های هدفمند AI برابر 109/109 موفق بودند، اما Full Suite برابر 929/931 بود. بررسی کد نشان داد دو تست Schedule از `Date.now() + 2 days` استفاده می‌کردند؛ وقتی Suite نزدیک نیمه‌شب به وقت `Asia/Tehran` اجرا می‌شد، بلوک دوم از نیمه‌شب عبور می‌کرد و API طبق قانون صحیح «هر بلوک باید در یک روز محلی بماند» پاسخ 400 می‌داد.

در `tests/integration/schedule.test.ts` زمان این دو تست به ساعت 10:00 روز محلی آینده Anchor شده است. منطق Production Schedule عمداً تغییر نکرده است. این اصلاح تست هنوز باید در محیط محلی با Vitest اجرا شود تا نتیجه نهایی تأیید شود.

## معیار پذیرش

1. هیچ تاریخچه فعال یا پیام جاری کاربر به دلیل بودجه نرم حذف نشود.
2. Prompt فشرده فقط برای یک ابزار Read-only مجاز فعال شود.
3. عملیات نوشتنی همچنان از مسیر تأیید قبلی عبور کند.
4. Attribution هیچ متن حساس یا محتوای Prompt را ثبت نکند.
5. Usage دقیق Provider بر تخمین کاراکترمحور اولویت داشته باشد.
6. کاهش واقعی Token و Latency فقط پس از اجرای Benchmark یکسان و مقایسه Provider Usage اعلام شود.
