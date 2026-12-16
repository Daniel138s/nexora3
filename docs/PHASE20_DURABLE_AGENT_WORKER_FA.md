# فاز ۲۰ — صف پایدار و Worker برای Agent Center

## هدف

در نسخه‌های قبلی، مأموریت در PostgreSQL ذخیره می‌شد اما اجرای آن با یک Promise در همان process سرور آغاز می‌شد. در این فاز، PostgreSQL منبع حقیقت صف است و یک worker مستقل از چرخه درخواست HTTP مأموریت‌های `queued` را برمی‌دارد.

## تغییرات

- حذف اجرای fire-and-forget از مسیر ساخت مأموریت و مسیر ادامه پس از تأیید.
- اضافه شدن `agent-worker` که مأموریت‌های صف‌شده را به ترتیب قدیمی‌تر بررسی می‌کند.
- claim اتمیک با انتقال `queued` به `running`؛ چند API instance نمی‌توانند یک مأموریت را هم‌زمان claim کنند.
- تنظیم تعداد پردازش هم‌زمان و فاصله polling از طریق `AGENT_WORKER_CONCURRENCY` و `AGENT_WORKER_POLL_MS`.
- بازیابی وضعیت اجراهای قدیمی‌تر از ۱۰ دقیقه که پس از crash در `running` مانده‌اند.
- اجراهای قطع‌شده به‌صورت خودکار replay نمی‌شوند؛ چون ممکن است قبل از crash یک side effect انجام شده باشد. آن‌ها با پیام قابل‌فهم `failed` می‌شوند و actionهای pending رد می‌شوند تا از اجرای تکراری جلوگیری شود.
- خاموش‌سازی کنترل‌شده worker هنگام shutdown سرور؛ worker کار جدید نمی‌گیرد و منتظر کارهای درحال اجرا می‌ماند.

## تنظیمات

```env
AGENT_WORKER_POLL_MS=1000
AGENT_WORKER_CONCURRENCY=1
```

برای اجرای لوکال با Qwen3 4B، مقدار concurrency برابر ۱ پیشنهاد می‌شود تا فشار حافظه و GPU کنترل شود. افزایش آن فقط پس از اندازه‌گیری RAM/VRAM و latency انجام شود.

## راه‌اندازی

این فاز migration دیتابیس ندارد.

```powershell
cd nexora\apps\api
npx prisma generate
npm run typecheck
npm test
npm run dev
```

در لاگ باید پیام `Agent Center durable worker started` دیده شود. پس از ساخت مأموریت، API آن را با وضعیت `queued` ذخیره می‌کند و worker آن را برمی‌دارد.

## محدودیت‌های باقی‌مانده

- صف در PostgreSQL است و برای workload متوسط مناسب است؛ برای مقیاس چندین worker/سرویس جداگانه، قفل و lease با heartbeat یا صف اختصاصی مانند Redis/BullMQ باید ارزیابی شود.
- اجرای `running` پس از restart عمداً replay نمی‌شود. برای resume دقیق و ایمن، باید checkpoint مرحله‌ای و idempotency key برای هر side effect طراحی شود.
- تست end-to-end با PostgreSQL و Provider اصلی GapGPT باید در محیط ویندوز مقصد اجرا شود.


## ارتقای Agent 2.0

- مأموریت‌های چندمرحله‌ای می‌توانند یک Execution Plan ساختاریافته با وابستگی‌های اعتبارسنجی‌شده ثبت کنند؛ این Plan فقط در Timeline ذخیره می‌شود و به‌تنهایی هیچ داده Workspace را تغییر نمی‌دهد.
- Agent می‌تواند با ابزار مجازی `request_user_input` برای یک سؤال ضروری متوقف شود. پاسخ از مسیر `POST /ai/runs/:id/reply` به همان Tool Call متصل می‌شود و همان مأموریت از صف پایدار ادامه پیدا می‌کند.
- وضعیت `waiting_input` به enum مأموریت اضافه شده و با Migration `20261205093000_agent_waiting_input_status` اعمال می‌شود.
- هر دور حداکثر یک Write Action پیشنهاد می‌کند؛ عملیات وابسته تا دریافت نتیجه تأیید/رد قبلی به صف Action اضافه نمی‌شوند.
- بعد از هر دور یک Checkpoint قابل مشاهده در Timeline ثبت می‌شود.
- سقف اجرا از حالت ثابت ۶ دور به تنظیمات `AI_AGENT_MAX_TOOL_ROUNDS` (پیش‌فرض ۱۲) و `AI_AGENT_MAX_TOTAL_TOOL_CALLS` (پیش‌فرض ۴۰) منتقل شده است؛ حداکثر سؤال ضروری در هر مأموریت نیز با `AI_AGENT_MAX_CLARIFICATIONS` (پیش‌فرض ۳) محدود می‌شود.
- Frontend اکنون Execution Plan را نمایش می‌دهد، سؤال Agent را در همان صفحه می‌گیرد و امکان ارسال پاسخ و ادامه مأموریت را دارد.

این ارتقا به اجرای Worker مستقل نیاز دارد؛ API به‌تنهایی مأموریت صف‌شده را پردازش نمی‌کند.
