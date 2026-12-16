# NEXORA v18.22 — Conversational Understanding Reliability

## هدف این نسخه

این نسخه ادامه بازطراحی Conversational Intelligence در v18.21 است. تمرکز این مرحله روی سه مشکل واقعی است:

1. از دست رفتن اطلاعات اولیه هنگام پاسخ کوتاه به سؤال روشن‌کننده
2. پایدار نبودن slotهای استخراج‌شده توسط مدل در Dialogue State
3. امکان انتخاب ابزار نوشتنی از مسیر deterministic، حتی وقتی فهم مدل‌محور یک درخواست را inferred یا ambiguous تشخیص داده است

اصل این نسخه:

**اطلاعاتی که کاربر یک بار گفته، تا وقتی خودش اصلاح نکرده نباید از مکالمه حذف شود؛ اصلاح جدید هم فقط همان فیلد را تغییر می‌دهد.**

## تغییرات Backend

### 1. Adaptive Understanding Policy
- پیام‌های کوتاه در یک clarification فعال، در صورت ناقص بودن state به فهم مدل‌محور ارجاع می‌شوند.
- پاسخ ساده صبح/عصر فقط وقتی از مسیر سریع عبور می‌کند که عنوان، تاریخ و بازه زمانی قبلی در state موجود باشند.
- درخواست‌های طبیعی درباره شلوغی برنامه، کمبود وقت، عقب‌افتادگی و سبک‌کردن برنامه به‌عنوان candidate برای فهم مدل‌محور شناسایی می‌شوند.
- درخواست‌های صریح و کاملاً قابل‌استخراج همچنان از fast path استفاده می‌کنند تا هزینه بی‌دلیل افزایش پیدا نکند.
- greeting و مکالمه عادی وارد NLU ساختاریافته نمی‌شوند.

### 2. Grounded Dialogue State
- خروجی معتبر Conversation Understanding به مرحله نهایی ساخت Dialogue State منتقل می‌شود.
- slotهای مدل فقط در صورتی ذخیره می‌شوند که evidence آن‌ها در پیام واقعی کاربر وجود داشته باشد.
- slot استخراج‌شده از پیام قبلی می‌تواند یک مقدار گم‌شده را بازیابی کند، اما مقدار موجود را بازنویسی نمی‌کند.
- اصلاحی که evidence آن در آخرین پیام کاربر است، می‌تواند همان slot را به‌روزرسانی کند.
- عنوان، تاریخ، بازه زمانی، day-part، مرجع تسک و نام مسئول در state ساختاریافته نگهداری می‌شوند.
- هیچ ID دیتابیس از مدل پذیرفته نمی‌شود.

### 3. Correction Precedence
- در اصلاح عنوان، مقدار قدیمی از پیام‌های قبلی دیگر به‌عنوان fallback انتخاب نمی‌شود.
- اگر مدل نتواند عنوان جدید را با evidence پیام جاری تأیید کند، سیستم باید سؤال روشن‌کننده بپرسد، نه اینکه عنوان قبلی را دوباره استفاده کند.
- سایر slotهای معتبر مانند تاریخ و زمان حفظ می‌شوند.

### 4. Day-part Continuation
- سؤال‌هایی مانند «صبح یا بعدازظهر؟» اکنون به‌درستی به slot زمان متصل می‌شوند.
- پاسخ «بعدازظهر» در صورت وجود عنوان، تاریخ و بازه اولیه از state، بدون فراخوانی اضافه NLU پردازش می‌شود.
- اگر یکی از اطلاعات اصلی گم شده باشد، فهم مدل‌محور برای بازیابی آن فعال می‌شود.
- بازه ۶ تا ۸ با پاسخ صریح «بعدازظهر» به ۱۸ تا ۲۰ تبدیل می‌شود؛ بدون حدس صبح/عصر.

### 5. Evidence Integrity
- evidence هر slot باید داخل یک پیام واحد از نقش user وجود داشته باشد.
- مدل نمی‌تواند با ترکیب تکه‌ای از دو پیام، evidence مصنوعی برای normalized time range بسازد.
- اگر زمان و day-part در دو پیام جدا آمده باشند، هرکدام به‌صورت slot مستقل ذخیره می‌شوند و تبدیل نهایی با منطق قطعی سرور انجام می‌شود.

### 6. Central Conversation Router & Write Safety
- تصمیم نهایی Route و Tool Selection در ماژول مستقل `conversation-router.ts` متمرکز شد.
- اگر مدل یک عبارت را hypothetical، negated، read-only یا inferred تشخیص دهد، candidateهای write از Router قطعی هم مسدود می‌شوند.
- پیشنهادهای غیرتغییردهنده مثل `propose_schedule` و `propose_reschedule` از عملیات write جدا شدند.
- مسیر approval و ابزارهای ثبت‌شده حفظ شده‌اند.
- عملیات مبهم به سؤال روشن‌کننده تبدیل می‌شود؛ نه اجرای خودکار.

### 7. Dialogue State
- تشخیص سؤال «صبح یا بعدازظهر؟» به expectedSlot برابر `date_time` اضافه شد.
- slotهای جدید در JSON موجود Dialogue State ذخیره می‌شوند.
- Prisma schema و migration تغییر نکرده‌اند.

## تست‌های افزوده‌شده

- escalation پاسخ day-part در صورت گم‌شدن عنوان
- fast path پاسخ day-part در صورت کامل بودن state
- تشخیص درخواست طبیعی «این هفته سرم شلوغه، سبک‌ترش کن»
- تشخیص عبارت‌های فرضی و منفی مانند «به نظرت بسازم؟» و «نمی‌خوام بسازی»
- جلوگیری از تبدیل پیشنهاد برنامه‌ریزی به عملیات write
- تمرکز تصمیم Route و Tool Selection در یک Conversation Router
- جلوگیری از evidence ترکیبی بین چند پیام
- حفظ عنوان تسک و تاریخ/زمان بین clarificationها
- تقدم اصلاح عنوان پیام آخر نسبت به عنوان قبلی
- Integration کامل ساخت Task همراه Calendar Block پس از پاسخ «بعدازظهر» و یک approval

## محدوده تغییر

- Backend: تغییر کرده
- Frontend: بدون تغییر UI؛ قرارداد پاسخ عمومی تغییر نکرده
- Prisma schema: بدون تغییر
- Migration: نیاز نیست
- API routes: بدون تغییر

## اعتبارسنجی محیط بسته‌بندی

- TypeScript parser diagnostics برای ۱۰ فایل TypeScript تغییرکرده: بدون خطای syntax
- `npm ci --offline`: به دلیل نبود cache کامل dependencyها انجام نشد.
- تلاش عادی `npm ci --ignore-scripts` نیز پس از ۱۲۰ ثانیه timeout شد.
- محیط موجود Node v22.16.0 است؛ پروژه Node >=22.22.2 می‌خواهد.
- بنابراین `typecheck`, `build`, Vitest و `npm audit` در این محیط اجرا و تأیید نشده‌اند.

## تست محلی پیشنهادی

از مسیر `apps/api`:

```powershell
node -v
npm ci
npx prisma generate

npx vitest run tests/unit/conversation-understanding.test.ts tests/unit/conversation-router.test.ts tests/unit/dialogue-state.test.ts tests/unit/chat-action-planner.test.ts
npx vitest run tests/integration/ai.test.ts

npm run typecheck
npm run build
npm audit
npx vitest run
```

## تست عملی ضروری

در یک مکالمه جدید:

1. «برای فردا یک تسک به اسم «فیزیک 4 - تست تقویم» بساز، از ساعت ۶ تا ۸»
2. در پاسخ به سؤال صبح/عصر: «بعدازظهر»

انتظار:
- سؤال تکراری درباره عنوان پرسیده نشود.
- یک pending action از نوع `create_task` آماده شود.
- همان action شامل `calendarBlock` از ۱۸:۰۰ تا ۲۰:۰۰ باشد.
- قبل از approval هیچ Task یا Calendar Blockی در دیتابیس ایجاد نشود.
- بعد از approval دقیقاً یک Task و یک بلوک متصل به آن ایجاد شوند.
