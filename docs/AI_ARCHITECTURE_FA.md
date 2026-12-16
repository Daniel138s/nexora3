# معماری هوش مصنوعی NEXORA

## هدف

این سند معماری AI را برای یک SaaS چندکاربره با رشد تدریجی تا ۱۰ هزار حساب ثبت‌شده تعریف می‌کند. عدد ۱۰ هزار به معنی ۱۰ هزار درخواست هم‌زمان نیست؛ ظرفیت واقعی باید با Load Test و معیارهای p95/p99 سنجیده شود.

اصل طراحی: **Workflow-first، با Agent محدود برای وظایف واقعاً پویا.** مدل زبانی درخواست را درک می‌کند، خروجی/ابزار پیشنهادی می‌دهد و Backend مستقل از مدل، مالک قوانین، اعتبارسنجی، مجوز و اجرای عملیات باقی می‌ماند.

## نمای کلی

```mermaid
flowchart TD
  U[User / Web / Mobile] --> API[Stateless API]
  API --> AUTH[Auth + Ownership + Rate Limit]
  AUTH --> CHAT[Chat / Draft / Goal / Agent Use Cases]
  CHAT --> GW[AI Gateway]
  GW --> POLICY[Feature Budgets + Input Guard + Concurrency Gate]
  POLICY --> ADAPTER[Configured Provider Adapter]
  ADAPTER --> LLM[Cloud or Local LLM]
  LLM --> ADAPTER
  ADAPTER --> GW
  GW --> CHAT
  CHAT --> CORE[NEXORA Core Services]
  CORE --> DB[(PostgreSQL)]
  CHAT --> QUEUE[Durable Agent Queue]
  QUEUE --> WORKER[Agent Worker]
  WORKER --> GW
  WORKER --> CORE
```

## مسئولیت لایه‌ها

### 1. Product workflows

- **Chat:** پاسخ‌گویی و استفاده از ابزارهای ثبت‌شده؛ حداکثر ۵ دور ابزار در مسیر Chat.
- **Goal clarification / planning / replanning:** تولید ساختاریافته، اعتبارسنجی Zod و بررسی معنایی برنامه؛ یک تلاش اصلاحی محدود پس از خروجی نامعتبر.
- **Agent:** فقط برای کارهایی که مراحلشان از ابتدا کاملاً معلوم نیست؛ صف ماندگار PostgreSQL، حداکثر ۶ دور ابزار و تأیید کاربر برای عملیات نوشتنی.
- **Scheduling:** الگوریتم و قوانین دامنه NEXORA مرجع نهایی زمان‌بندی هستند. مدل نباید بدون اعتبارسنجی برنامه را مستقیماً ذخیره کند.

### 2. AI Gateway

`apps/api/src/modules/ai/gateway.ts` تنها ورودی کاربردی به Provider است. مسئولیت‌های آن:

- دریافت Provider تنظیم‌شده از Registry؛ Adapter در هر Process به‌صورت Lazy ساخته و برای درخواست‌های بعدی همان Process reuse می‌شود؛
- سقف سخت خروجی بر اساس نوع Feature؛
- سقف اندازه ورودی سریال‌شده (`AI_MAX_INPUT_CHARS`) برای جلوگیری از Context و هزینه کنترل‌نشده؛
- کنترل هم‌زمانی و صف کوتاه FIFO در هر فرایند؛
- زمان‌سنجی و ثبت Provider، Model، Feature، طول ورودی/خروجی، مدت اجرا، انتظار صف و تعداد Tool Call؛
- شناسه همبستگی یکتا برای هر فراخوانی؛
- تبدیل خطاهای ناشناخته به خطای عمومی امن و عدم ثبت Prompt/Completion یا شناسه کاربر در لاگ Gateway.

Gateway برای هر درخواست تنها یک رزرو مصرف انجام می‌دهد و Failover را فقط از زنجیره صریحاً پیکربندی‌شده در `AI_FALLBACK_PROVIDERS` اجرا می‌کند. انتقال درخواست به Provider بعدی فقط برای خطاهای 429 و 5xx مجاز است؛ خطاهای ورودی/اعتبارسنجی باعث Failover نمی‌شوند. این تنظیم یک رضایت فنی در سطح Deployment است، نه رضایت خودکار کاربر: اضافه‌کردن هر Provider ابری به این فهرست یعنی داده همان درخواست ممکن است به آن سرویس ثالث ارسال شود؛ بنابراین قبل از فعال‌سازی باید اطلاع‌رسانی، قرارداد پردازش داده و رضایت کاربر متناسب با محصول برقرار باشد. به‌صورت پیش‌فرض این فهرست خالی است.

### 3. Provider adapters

قرارداد مشترک در `provider.ts` است. Adapterهای Gemini، Anthropic، Groq، GapGPT و OrcaRouter فقط جزئیات پروتکل هر سرویس را پیاده می‌کنند. منطق محصول نباید SDK یا ساختار پاسخ یک Vendor را مستقیماً فراخوانی کند.

- کلیدهای API فقط در Backend و Environment نگهداری می‌شوند.
- هر Adapter باید Timeout، نگاشت خطای امن و سقف خروجی را رعایت کند.
- اضافه‌کردن Provider جدید نباید نیازمند تغییر در Chat، Agent یا منطق برنامه‌ریزی باشد.
- انتخاب Provider فعلاً پیکربندی سراسری هر Deployment است؛ Registry یک Adapter را در هر Process نگه می‌دارد. انتخاب شخصی کاربر یا مسیریابی هوشمند چندمدلی هنوز پیاده‌سازی نشده است.

### 4. Tool execution و ایمنی

- مدل فقط Toolهای ثبت‌شده را می‌بیند.
- ورودی هر Tool قبل از اجرا با Zod اعتبارسنجی می‌شود.
- Toolهای Read فقط داده متعلق به کاربر احرازشده را برمی‌گردانند.
- Toolهای Write مستقیماً اجرا نمی‌شوند؛ Action در انتظار تأیید کاربر ساخته می‌شود.
- تعداد Tool Call در هر دور محدود است و اجرای Toolها در Backend انجام می‌شود.
- پاسخ Tool و خروجی مدل داده غیرقابل‌اعتماد است و باید قبل از هر عملیات دامنه‌ای اعتبارسنجی شود.

## حدود عملیاتی فعلی

مقادیر زیر از Environment قابل تنظیم‌اند:

| متغیر | پیش‌فرض | نقش |
|---|---:|---|
| `AI_MAX_CONCURRENT_REQUESTS` | 2 | تعداد درخواست‌های فعال AI در هر فرایند |
| `AI_MAX_QUEUED_REQUESTS` | 64 | حداکثر درخواست منتظر در هر فرایند |
| `AI_CONCURRENCY_WAIT_MS` | 10000 | حداکثر انتظار در صف Gateway |
| `AI_MAX_INPUT_CHARS` | 80000 | سقف کاراکتر ورودی سریال‌شده |
| `AI_CHAT_MAX_OUTPUT_TOKENS` | 1200 | سقف خروجی Chat |
| `AI_AGENT_MAX_OUTPUT_TOKENS` | 1024 | سقف خروجی هر دور Agent |
| `AI_STRUCTURED_MAX_OUTPUT_TOKENS` | 3072 | سقف تولید ساختاریافته |
| `AI_MAX_TOOL_CALLS_PER_ROUND` | 4 | حداکثر Tool Call در هر دور |
| `AI_AGENT_MAX_TOOL_ROUNDS` | 12 | سقف دورهای Agent در هر مأموریت |
| `AI_AGENT_MAX_TOTAL_TOOL_CALLS` | 40 | سقف مجموع Tool Callهای هر مأموریت |
| `AI_AGENT_MAX_CLARIFICATIONS` | 3 | حداکثر سؤال ضروری برای رفع ابهام در هر مأموریت |
| `AI_TIMEOUT_MS` | 60000 | Timeout درخواست در Adapterها |
| `AI_RATE_LIMIT_PER_HOUR` | 40 | فیلتر سریع ساعتی در Middleware فعلی؛ Store آن هنوز در حافظه Process است |
| `AI_USER_DAILY_REQUEST_LIMIT` | 100 | سقف روزانه و سراسری فراخوانی مدل برای هر کاربر، با UPSERT اتمیک PostgreSQL |
| `AI_MODEL_PRICING_JSON` | `{}` | Catalog نرخ مستقل برای `provider:model` یا `provider:*`، بر حسب USD برای یک میلیون توکن |
| `AI_INPUT_PRICE_PER_MILLION_USD` | 0 | نرخ قدیمی ورودی؛ فقط برای Provider/Model اصلی و در نبود Catalog، صفر یعنی بدون قیمت |
| `AI_OUTPUT_PRICE_PER_MILLION_USD` | 0 | نرخ قدیمی خروجی؛ فقط برای Provider/Model اصلی و در نبود Catalog، صفر یعنی بدون قیمت |
| `AI_USAGE_EVENT_RETENTION_DAYS` | 90 | مدت نگهداری جزئیات رویداد AI؛ خلاصه روزانه نگهداری می‌شود |

سهمیه روزانه PostgreSQL بین تمام API و Agent Worker Processها مشترک و مرجع نهایی است. هر Provider invocation واقعی، از جمله تلاش‌های Fallback، هر دور Agent و تلاش اصلاحی Structured Output، یک واحد مصرف می‌کند؛ Providerهایی که توسط Circuit Breaker پیش از ارسال درخواست Skip شوند سهمیه مصرف نمی‌کنند. بنابراین «تعداد درخواست مدل» با «تعداد پیام کاربر» برابر نیست. رزرو سهمیه پیش از تماس با Provider انجام می‌شود تا درخواست هم‌زمان نتواند سقف را دور بزند.

`AI_RATE_LIMIT_PER_HOUR` و `AI_TPM_LIMIT` هنوز per-process هستند؛ Concurrency Gate نیز per-process است. پس قبل از چند Replica API، برای محدودیت‌های burst و concurrency مشترک باید Redis یا Store توزیع‌شده اضافه شود. PostgreSQL برای دفترکل پایدار مصرف مناسب‌تر است و Redis جایگزین دفترکل قابل ممیزی نیست.

## حریم خصوصی و Provider routing

- Provider اصلی در سطح Deployment از `AI_PROVIDER` انتخاب می‌شود و Fallbackها فقط با `AI_FALLBACK_PROVIDERS` به‌صورت مرتب و صریح فعال می‌شوند.
- Provider محلی در بسته فعلی ارائه نمی‌شود. فهرست‌کردن هر Provider ابری به‌عنوان Fallback می‌تواند داده درخواست را به آن سرویس ثالث منتقل کند؛ این کار باید با سیاست داده، اطلاع‌رسانی و رضایت متناسب با بازار هدف هماهنگ باشد.
- انتخاب Provider شخصی در سطح هر کاربر و کنترل حریم خصوصی/Cloud-vs-Local هنوز پیاده‌سازی نشده است.
- طبقه‌بندی خودکار محتوای خصوصی و تنظیم ترجیح Cloud/Local در سطح کاربر هنوز پیاده‌سازی نشده است؛ تا آن زمان نباید ادعا شود که Gateway تشخیص محرمانگی انجام می‌دهد.

## Usage Metering و سهمیه کاربر

- قرارداد `AiProvider` اکنون `AiTokenUsage` را برای Conversation و Structured Output برمی‌گرداند.
- Gemini، Anthropic، Groq، GapGPT و OrcaRouter فیلدهای Usage متناظر خود را به قرارداد عمومی نگاشت می‌کنند.
- Tokenهای گزارش‌شده توسط Provider از تخمین کاراکتری جدا می‌شوند؛ Usage ناقص با `usageSource=mixed`، Usage کاملاً تخمینی با `estimated` و شکست بدون Usage با `unknown` ثبت می‌شود. تخمین Tokenizer نیست و صورتحساب قطعی Provider محسوب نمی‌شود.
- مدل `AiUsageDaily` با کلید مرکب کاربر/روز، شمارنده درخواست و جمع توکن/هزینه را ذخیره می‌کند.
- در v18.29 هر `AiUsageEvent` یک Provider attempt واقعی را ثبت می‌کند. `gatewayRequestId` تلاش‌های Fallback را گروه‌بندی می‌کند و `conversationTurnId` فراخوانی‌های مکالمه‌ای یک نوبت را به هم وصل می‌کند؛ Prompt، Completion، Memory و ورودی ابزار ذخیره نمی‌شوند.
- `GET /api/v1/ai/usage` خلاصه روز جاری و ۳۰ روز گذشته را فقط برای کاربر احرازشده برمی‌گرداند.
- هزینه با Catalog مدل‌محور `AI_MODEL_PRICING_JSON` محاسبه می‌شود؛ نرخ دقیق `provider:model` یا wildcard همان Provider استفاده می‌شود و نرخ زمان مصرف در رویداد snapshot می‌شود. اگر برای هرکدام از Provider/Modelهای فعال (از جمله Fallbackها) نرخ معتبری تنظیم نشده باشد `costConfigured=false` است و مقدار صفر نباید به‌عنوان سرویس رایگان تعبیر شود.
- اگر Provider پیش از Timeout یا خطا مصرف انجام داده باشد ولی Usage را برنگرداند، هزینه رویداد شکست‌خورده با تخمین ورودی محاسبه می‌شود و ممکن است با صورتحساب واقعی اختلاف داشته باشد؛ این محدودیت باید در تحلیل مالی لحاظ شود.
- Scheduler رویدادهای جزئی قدیمی‌تر از دوره Retention را حذف می‌کند؛ خلاصه‌های روزانه باقی می‌مانند.

Gateway همچنان رویدادهای `ai.request.completed` و `ai.request.failed` را بدون محتوای شخصی ثبت می‌کند. متریک‌های عملیاتی و دفترکل مالی در دو مسیر جدا نگه داشته شده‌اند.

## چیزهایی که عمداً فعلاً اضافه نشده‌اند

- Multi-Agent و خودمختاری نامحدود؛
- Provider routing پویا بر اساس نوع درخواست و ترجیح حریم خصوصی کاربر؛
- Redis برای burst rate limit و concurrency توزیع‌شده؛
- برنامه‌های اشتراک، قیمت‌گذاری و صورتحساب تجاری؛
- Vector Database اجباری؛
- Streaming یکپارچه همه Adapterها.

این‌ها فقط زمانی اضافه می‌شوند که سنجه و نیاز محصولی مشخص داشته باشند.

## تست‌های مرتبط

- `tests/unit/ai-gateway.test.ts`: سقف توکن، محدودیت ورودی، خطای امن، هم‌زمانی و صف؛
- `tests/unit/*-provider.test.ts`: نگاشت درخواست/پاسخ و خطاهای Adapter؛
- `tests/integration/ai.test.ts`: Chat، Tool Calling و عملیات دارای تأیید؛
- `tests/integration/agent-runs.test.ts`: صف ماندگار، اجرای Agent، توقف و تأیید عملیات.

## قبل از Production

1. اجرای کامل `npm run typecheck` و `npm test` روی محیط نصب‌شده؛
2. تست هر Provider با کلید و Model واقعی، بدون افشای Secret؛
3. Load Test برای Chat، Structured Planning و Agent Worker و اندازه‌گیری p95/p99؛
4. افزودن Redis-backed burst rate limit و concurrency قبل از چند Replica API؛
5. تنظیم قیمت واقعی Provider/Model، بررسی هزینه رخدادهای Timeout و تعریف سقف مصرف Planهای تجاری؛
6. مستندسازی رضایت کاربر و پردازش داده در Provider منتخب؛
7. تست Retry/Idempotency برای عملیات پس‌زمینه و بازیابی صف پس از Restart.
