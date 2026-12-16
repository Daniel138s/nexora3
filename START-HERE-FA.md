# راهنمای شروع نسخه کامل NEXORA v18.33.3

این راهنما برای بسته کامل v18.33.3 به‌روزرسانی شده است. این نسخه اصلاح‌های v18.33.2 را حفظ می‌کند و خواندن Graph روابط Task را از داخل Interactive Transaction خارج می‌کند؛ Task و Calendar همچنان در یک Transaction ثبت می‌شوند و جزئیات روابط بعد از Commit خوانده می‌شوند. گزارش تغییرات در `NEXORA_V18_33_3_RELEASE_NOTES_FA.md` آمده است. علاوه بر مقاومت Providerها در نسخه 18.8، وضعیت ساختاریافته و نسخه‌دار مکالمه در PostgreSQL ذخیره می‌شود؛ درخواست اصلی، پاسخ‌های Slot، سؤال باز و Action منتظر تأیید بین درخواست‌ها بازیابی می‌شوند. برای هر Conversation یک Lease دیتابیسی نیز از پردازش هم‌زمان جلوگیری می‌کند. جزئیات Migration و محدودیت‌های راستی‌آزمایی در `docs/NEXORA_PHASE_2B_PERSISTENT_DIALOGUE_INTELLIGENCE_FA.md` آمده است.

این بسته شامل سورس کامل پروژه NEXORA (وب و API) بر پایه آخرین نسخه پشتیبان موجود، به‌همراه ادغام تغییرات زیر است:

- Central AI Hub و لایه یکپارچه Providerها
- شخصیت پایدار و تحلیل موقعیت شخصی (Phase 23)
- تشخیص نیت و پیوستگی مکالمه (Phase 24)
- محافظ مصرف توکن Groq، صف درخواست‌ها و مدیریت محدودیت 429
- Decision Core مستقل و توضیح‌پذیر (Phase 25)
- یادگیری شخصی مدت انجام وظایف (Phase 26)
- یادگیری الگوهای رفتاری (Phase 27)
- ثبت رویدادها و حلقه بازخورد (Phase 28)
- پیش‌بینی ریسک‌های برنامه (Phase 29)
- مقایسه سه سناریوی زمان‌بندی تطبیقی با تأیید صریح کاربر (Phase 30)
- اتصال API مدل‌های GapGPT به Agent Center و AI Gateway، همراه با اطلاع‌رسانی پردازش داده (Phase 31)
- فایل‌های راهنما و تست‌های واحد مرتبط با این تغییرات

## نکته امنیتی

فایل واقعی `.env` و کلیدهای API در این بسته قرار ندارند. پس از استخراج، فایل نمونه محلی و مخصوص GapGPT یعنی `apps/api/.env.example` را با نام `apps/api/.env` کپی کنید و مقادیر محرمانه خودتان را وارد کنید. فایل `.env.example` ریشه برای تنظیمات کامل Docker Compose و Production نگه داشته شده است. کلیدهای API را داخل چت یا فایل ZIP عمومی قرار ندهید.

## نکته مربوط به GapGPT

در این نسخه، GapGPT مدل زبانی را از طریق API فراهم می‌کند؛ اما چرخه Agent، ابزارهای مجاز، حافظه، صف Worker و تأیید عملیات همچنان در NEXORA اجرا می‌شوند. برای تنظیم `GAPGPT_API_KEY` و آزمایش Tool Calling، راهنمای `NEXORA-PHASE31-GAPGPT-INTEGRATION-FA.md` را بخوانید.

## نیازمندی‌ها

- Node.js نسخه `22.22.2` یا بالاتر (مطابق فایل `.nvmrc`)
- PostgreSQL متناسب با تنظیمات پروژه
- npm
- برای این بسته محلی، اتصال اینترنت و کلید معتبر GapGPT لازم است؛ Provider اصلی GapGPT است و Fallback خودکار فعال نیست.

## نصب وابستگی‌ها

پروژه دو lockfile مستقل دارد و در ریشه `package-lock.json` ندارد. از ریشه پروژه اجرا کن:

```powershell
npm --prefix apps/api ci
npm --prefix apps/web ci
```

## تنظیم API

```powershell
Copy-Item apps/api/.env.example apps/api/.env
notepad apps/api/.env
```

مقادیر اتصال PostgreSQL، `GAPGPT_API_KEY` و `JWT_ACCESS_SECRET` را در `apps/api/.env` تکمیل کنید. این فایل فقط GapGPT را فعال می‌کند و `AI_FALLBACK_PROVIDERS` خالی است؛ هیچ Provider جایگزینی فراخوانی نخواهد شد. برای محافظ TPM، مقدار پیش‌فرض پیشنهادی این نسخه چنین است:

```env
AI_TPM_LIMIT=6500
AI_QUEUE_MAX_WAIT_MS=90000
AI_MAX_CONCURRENT_REQUESTS=2
AI_MAX_QUEUED_REQUESTS=100
AI_CONCURRENCY_WAIT_MS=90000
```

مقدار ۶۵۰۰ برای سقف ۸۰۰۰ TPM مشاهده‌شده در لاگ قبلی انتخاب شده است؛ سقف واقعی حساب Provider ممکن است متفاوت باشد. این محافظ در پیاده‌سازی فعلی فقط برای Provider مربوط به Groq اعمال می‌شود و در پروفایل GapGPT-only فعلی، سهمیه GapGPT را محدود نمی‌کند. اگر بعداً Groq را فعال کردی، مقدار را مطابق سهمیه همان حساب تنظیم کن.

## راه‌اندازی دیتابیس

این بسته شامل زنجیره Migrationهای لازم نسخه فعلی است. پیش از اجرا از دیتابیس موجود Backup بگیر؛ برای دیتابیس محلی یا Production که Migrationها را باید اعمال کند، دستور زیر را اجرا کن:

```powershell
npm --prefix apps/api run db:deploy
npm --prefix apps/api run db:generate
```

برای Production ابتدا تنظیمات مستقل `apps/api/.env.production` را بر اساس فایل ریشه `.env.example` بساز و قبل از اجرای Migration، آن را روی یک کپی از دیتابیس واقعی آزمایش کن.

## اجرای برنامه

راهنمای گام‌به‌گام و دستورات کامل نصب، تشخیص GapGPT، تست‌ها و Build در `NEXORA_V18_33_0_NEXT_STEPS_FA.md` قرار دارد. برای اجرای محلی، چهار پردازش API، Worker، Scheduler و Web را در پنجره‌های جداگانه PowerShell از ریشه پروژه اجرا کن:

```powershell
npm run dev:api
```

```powershell
npm run dev:web
```

Worker و Scheduler در صورت استفاده از قابلیت‌های زمان‌بندی و Agent باید طبق راهنمای API اجرا شوند:

```powershell
npm run dev:worker
npm run dev:scheduler
```

## بررسی کد

```powershell
npm run typecheck
npm run test:api
npm run test:web:smoke
npm --prefix apps/api run ai:diagnose:tools
```

برای تست متمرکز قابلیت‌های AI می‌توانید از پوشه `apps/api` تست‌های مربوط به این ماژول‌ها را اجرا کنید. ابتدا مطمئن شوید `TEST_DATABASE_URL` به دیتابیس تست اشاره می‌کند.

## نکات محدودیت Provider

این نسخه احتمال برخورد با محدودیت TPM را با بودجه محلی، صف و تلاش مجدد کنترل می‌کند؛ ولی هیچ کدی نمی‌تواند سهمیه حساب Provider، محدودیت RPM، موجودی حساب یا مصرف همان کلید در خارج از NEXORA را افزایش دهد یا حذف کند. در اجرای چند Replica یا چند فرایند مستقل، بودجه فعلی درون هر فرایند است؛ برای هماهنگی سراسری باید Token Budget توزیع‌شده با Redis یا PostgreSQL پیاده‌سازی شود.

## یادداشت فاز ۳۰

در پنجره زمان‌بندی خودکار سه گزینه «متعادل»، «فشار کمتر» و «تمرکز طولانی‌تر» قابل مقایسه‌اند. امتیازها معیارهای ابتکاری برای مقایسه‌اند، نه احتمال موفقیت. هیچ برنامه‌ای تا زمان انتخاب و تأیید کاربر در تقویم ذخیره نمی‌شود. جزئیات در `docs/PHASE30_AUTONOMOUS_ADAPTIVE_SCHEDULING_FA.md` آمده است.

## وضعیت اعتبارسنجی این بسته

در بسته‌بندی حاضر، Syntax Transpile تعداد ۴۰۸ فایل TypeScript / TSX بدون خطای نحوی انجام شد؛ اسکریپت آفلاین `ai:context:check` نیز اجرا شد و بودجه‌های Context و کاهش ۷۸٫۳٪ طول System Prompt در نمونه ثابت را گزارش کرد. پنج invariant مستقل مربوط به حفظ تاریخچه و Prompt Attribution نیز با موفقیت بررسی شدند. با این حال، Full Vitest، Typecheck کامل و Production Build اجرا نشدند: Node محیط بسته‌بندی `22.16.0` بود، درحالی‌که پروژه `22.22.2` یا بالاتر می‌خواهد، و نصب وابستگی‌ها از npm registry در این محیط کامل نشد. این بررسی‌ها را پس از نصب وابستگی‌ها روی Node `22.22.2` یا بالاتر و تنظیم دیتابیس اجرا کن.

## یادداشت فاز ۳۷ — Semantic Intent Engine

در فاز ۳۷، لایه تشخیص معنایی فارسی و انگلیسی به AI Chat و Agent Center متصل شده است. این لایه نوع درخواست، حوزه، اقدام، عملیات خواندنی/نوشتنی یا ترکیبی و نیاز به سؤال تکمیلی را به‌صورت ساختاریافته تحلیل می‌کند. نتیجه به مدل به‌عنوان راهنمای مسیریابی داده می‌شود و در رابط کاربری نیز برای شفافیت نمایش داده می‌شود؛ این تحلیل هیچ مجوزی برای دور زدن کنترل دسترسی یا تأیید عملیات ایجاد نمی‌کند.

برای اجرای Benchmark مستقل این مرحله:

```powershell
npm run ai:benchmark:semantic
```

جزئیات تغییرات و محدودیت‌های تست در `docs/AI_SEMANTIC_INTENT_ENGINE_PHASE37_FA.md` آمده است. این فاز Migration جدیدی ندارد؛ Migration فاز ۳۶ مربوط به `waiting_input` در Agent 2.0 همچنان لازم است.
