# فاز ۲ — بازتولید HTTP 500 پیام سلام

> **گزارش عامل** طبق `Nexora-Step-by-Step-FA.md` گام ۲. محیط ایزوله: دیتابیس تست PGlite‏ `127.0.0.1:5433/nexora_test`، Provider کنترل‌شده = فیک GapGPT محلی (HTTPS ‏`127.0.0.1:4555`)، کاربر مصنوعی. هیچ سرویس/مدل زنده‌ای صدا زده نشد؛ route/controller موک نشدند. هیچ کد محصولی تغییر نکرد.

## حکم

# «گزارش محیط کاربر تأیید نشده»

در محیط ایزوله ما، هر سه پیام موردنظر سند («سلام کار میکنی و چی هستی؟»، «سلام کار ممی‌کنی و چی هستی»، پیام پیگیری) روی هر دو مسیر stream و non-stream، در گفتگوی جدید و موجود، مستقیم از API و از مسیر پروکسی Next — **همه با HTTP 200 و stream کامل** برگشتند. بنابراین طبق بند ۲.۴ سند، تست رگرسیون و اصلاحی در این فاز ساخته نمی‌شود (RED معتبری وجود ندارد) و خطای تزریقی هم به‌عنوان علت حادثه جا زده نمی‌شود.

## ۲.۱ مسیر واقعی درخواست (از کد، با فایل:خط)

| # | گام | شاهد |
|---|---|---|
| 1 | UI: ثبت پیام، ساخت گفتگو اگر نباشد، سپس mutate چت | `apps/web/src/components/product/assistant-page.tsx` — گارد ارسال `:482`، نگهبان همگام double-submit و `AbortController` ‏`:485`، ساخت گفتگو با `createConversation.mutateAsync(value.slice(0,70))` ‏`:494`، ارسال با `chat.mutateAsync({conversationId, message, signal, onDelta})` ‏`:501`؛ `onDelta` به `setStreamedAnswer` وصل است. تلاش مجدد خودکار یک‌باره برای 500 پروکسی گذرا (بدون requestId) ‏`:519-529` |
| 2 | Mutation چت | `apps/web/src/features/ai/queries.ts:97-99` — `useChat` ← `api.stream("/ai/chat/stream", input, onDelta, signal)` |
| 3 | کلاینت HTTP + پارس SSE | `apps/web/src/lib/api/client.ts:231` ‏`stream()` — POST هم‌origin؛ اگر پاسخ JSON ساده باشد fallback ‏`readBody` ‏(`:234`)؛ رویداد `delta` ← `onDelta`، ‏`done` ← نتیجه، `error` ← ‏`ApiError` با `requestId` ‏(`:257`)؛ نبود `done` ← خطای `STREAM_INTERRUPTED` ‏(`:261`) |
| 4 | پروکسی Next | `apps/web/next.config.ts:8,17-19` — مرورگر فقط همان origin؛ rewrite ‏`/api/v1/:path*` → `${API_ORIGIN}/api/v1/:path*` (پیش‌فرض `http://localhost:4000`) |
| 5 | مونت Express | `apps/api/src/app.ts:51` ‏`app.use("/api/v1", apiRouter)`؛ `apps/api/src/routes/index.ts:75` ‏`use("/ai", authenticate, apiRateLimiter, apiWriteRateLimiter, aiRoutes)` |
| 6 | روتر AI | `apps/api/src/modules/ai/ai.routes.ts:16` ‏`resolveWorkspaceContext`؛ ‏`:23` ‏`POST /conversations`؛ ‏`:26` ‏`POST /chat`؛ ‏`:27` ‏`POST /chat/stream` (هر دو با `aiRateLimiter` که فقط وقتی `ENFORCE_PLAN_LIMITS=true` فعال است — `env.ts:63` پیش‌فرض false) |
| 7 | کنترلر | `apps/api/src/modules/ai/ai.controller.ts` — ‏`chat` ‏`:84` (non-stream)؛ ‏`chatStream` ‏`:99` — هدر SSE در اولین ارسال با `res.status(200)` ‏`:114` و `flushHeaders()` ‏`:120`؛ رویداد `done` ‏`:130`؛ خطای قبل از شروع stream به error handler برمی‌گردد ‏`:139`؛ خطای بعد از شروع به‌صورت رویداد `error` با `requestId` ‏`:141`؛ `createConversation` ‏`:149` |
| 8 | سرویس چت | `apps/api/src/modules/ai/chat/index.ts:4` خروجی `chat` از `task.handlers.ts`؛ هسته در `chat.core.ts:656` ‏`chat(...)` و ساخت گفتگو `chat.core.ts:319` ‏`createConversation`؛ ذخیره‌سازی از طریق `conversation.repository.ts` در همان پوشه (رفتار ذخیره در ماتریس پایین با شاهد API بررسی شد) |
| 9 | مرز Provider (کنترل‌شده در این اجرا) | `apps/api/src/modules/ai/gateway.ts` ← `providers/gapgpt.provider.ts:64` ‏endpoint = ‏`${baseUrl}/chat/completions`، فراخوانی fetch در `:178/:317`. در این اجرا: `AI_PROVIDER=gapgpt` با `GAPGPT_BASE_URL=https://127.0.0.1:4555/v1` (فیک محلی؛ قاعده HTTPS در `env.ts:120,269`) و کلید ساختگی محلی. پاسخ‌های فیک معتبر JSON/SSE بودند و route/controller موک نشدند |

## ۲.۲ مرورگر واقعی — BLOCKED محیطی (با شاهد)

- هیچ binary مرورگری روی سیستم نیست: جستجوی `chromium/chrome/firefox/headless_shell` در `/usr` و `/opt` و `/home` و کش‌های Playwright = خالی؛ ماژول Python Playwright هم نصب نیست.
- دانلود مرورگر ممکن نیست: `curl` به `cdn.playwright.dev` و `storage.googleapis.com` هر دو ‏`curl (35) OpenSSL SSL_ERROR_SYSCALL` (همان egress policy فاز ۱).
- پس **Browser E2E = NOT RUN / BLOCKED** و به‌جایش این شواهد گرفته شد: (الف) ماتریس API با قرارداد واقعی (بند ۲.۳)، (ب) مسیر شبکه مرورگر از همان origin یعنی پروکسی Next روی `:3000` (بند ۲.۳، کیس P). رندر DOM در مرورگر واقعی هنوز اثبات نشده؛ jsdom تست‌های وب (فاز ۴) جایگزین آن نیست و جدا گزارش می‌شود.

## ۲.۳ ماتریس اجرا (API واقعی، Provider کنترل‌شده)

اجرا: `node /tmp/repro/phase2-greeting-matrix.mjs` (cwd ریشه ریپو، Node ‏`v22.22.3`، exit ‏0) → `logs/phase2-matrix.log`. کاربر مصنوعی تازه ثبت شد (`POST /auth/register` ‏201). لاگ مرز Provider: خطوط جدید `fake-goal.log` از 524 به 534 (۵ نوبت چت × فراخوانی فهم + چت).

| کیس | مسیر | Status / Content-Type | رویدادها | requestId (هدر پاسخ) |
|---|---|---|---|---|
| A1 ساخت گفتگو (جریان UI چت جدید) | `POST /ai/conversations` | 201 | — | — |
| A2 «سلام کار میکنی و چی هستی؟» گفتگوی جدید (stream) | `POST /ai/chat/stream` | 200 ‏`text/event-stream` | `delta → done` کامل، ۷۲ کاراکتر متن | `f9c59abc-5aa8-452d-8093-e89c0e38ac50` |
| A3 خواندن پیام‌های A2 (ذخیره) | `GET /ai/conversations/:id/messages` | 200 — دقیقاً ۲ پیام ‏`[user, assistant]`، بدون تکرار | — | — |
| A4 پیام پیگیری در همان گفتگو («و امروز چه کمکی می‌تونی بکنی؟») | stream | 200 ‏SSE کامل ‏`delta → done` | کامل | `66d63b72-c2b8-4a15-8dce-e77f39a492cb` |
| B2 همان سلام روی مسیر non-stream | `POST /ai/chat` | 200 ‏`application/json`، خطا=null | — | `10b131b7-ce3f-4561-8909-8354c743767f` |
| C2 «سلام کار ممی‌کنی و چی هستی» (غلط املایی سند) گفتگوی جدید | stream | 200 ‏SSE کامل | کامل | `0b691e79-fd26-47b7-9cd8-8e33d2c2801c` |
| G1 سلام بدون `conversationId` (ساخت خودکار سمت سرور) | stream | 200 ‏SSE کامل، گفتگوی جدید ساخته شد | کامل | `638f3b39-21d7-44b1-a96c-cfe90c74aab8` |
| P مسیر پروکسی مرورگر: همان جریان از `http://127.0.0.1:3000/api/v1/...` (rewrite Next) | register+create+stream | 201/201/**200 ‏SSE کامل** ‏`delta → done` | کامل | `e9390ab9-f08a-40d6-9be3-4548daab89ac` |

اجرا: `node /tmp/repro/phase2-proxy-check.mjs` → `logs/phase2-proxy.log` (exit ‏0؛ خطوط جدید fake-goal: ‏536 یعنی نوبت پروکسی هم دو فراخوانی Provider داشت).

تفکیک خطا/پروکسی طبق سند:
- هیچ کیسی 500 نداد؛ پس «پروکسی» و «API» هر دو در این محیط سالم‌اند (کیس P از پروکسی Next رد شد، بقیه مستقیم API).
- هیچ خطای قبل‌از-هدر یا وسط-stream رخ نداد؛ HTTP 200 با stream ناقص هم مشاهده نشد (همه دارای `done` پایانی بودند).
- لاگ پروسس API در پنجره اجرا خطای 500 نشان نداد (فقط هشدارهای deprecation مربوط به pg/TLS)؛ همبستگی با requestIdهای بالا از هدر پاسخ‌ها انجام شد.

پوشش قبلی مرتبط (شاهد تکمیلی، اجرای جدید نیست): `apps/api/tests/integration/ai.test.ts` کیس‌های سلام دارد (خطوط ۴۹۰–۴۹۱، ۵۳۴، ۲۴۳۸–۲۴۶۳، ۲۹۸۴–۲۹۹۸) و در فاز ۱ ‏۹۹/۹۹ پاس شد.

## ۲.۴ نتیجه و قدم مالک

- بازتولید نشد ⇒ **«گزارش محیط کاربر تأیید نشده»**؛ اصلاح و تست رگرسیون جدید ساخته نمی‌شود (فاز ۳ فقط اگر RED واقعی داشته باشیم معنا دارد؛ تست‌های کنترل‌شده خطای stream/Provider در فاز ۳ جدا انجام می‌شوند).
- محتمل‌ترین تفاوت‌های محیط کاربر که اینجا وجود ندارند (فرضیه، نه علت اثبات‌شده): Provider واقعی و پاسخ/تایم‌اوت آن، پروکسی/سرور production جلوی Next (نه rewrite داخلی)، نسخه یا env دیپلوی، محدودیت pool/اتصال دیتابیس production. UI فعلی در 500 گذرای پروکسی یک بار خودکار retry می‌کند (`assistant-page.tsx:519`) و در خطاهای دارای requestId همان را در پیام خطا نشان می‌دهد.
- **کوچک‌ترین شاهد لازم از محیط کاربر** (بدون هیچ رازی): method/path/status دیده‌شده، متن خطای UI شامل requestId اگر بود، زمان تقریبی رخداد، و برش لاگ سرور همان لحظه. با همان requestId می‌توان علت واقعی را از لاگ production ردگیری کرد.

| رکورد اجرا | cwd | دستور | exit | لاگ |
|---|---|---|---|---|
| ماتریس API | ریشه ریپو | `node /tmp/repro/phase2-greeting-matrix.mjs` | 0 | `logs/phase2-matrix.log` |
| مسیر پروکسی | ریشه ریپو | `node /tmp/repro/phase2-proxy-check.mjs` | 0 | `logs/phase2-proxy.log` |
| سلامت API | — | `curl http://127.0.0.1:4000/api/v1/health/ready` | 0 (HTTP 200) | در متن بالا |
| انسداد مرورگر | — | `curl -I https://cdn.playwright.dev/` و `storage.googleapis.com` | 35 | در متن بالا |

هیچ فایل محصولی تغییر نکرد؛ سرورهای لوکال تست بعد از اجرا متوقف شدند (به‌جز PGlite از پیش موجود). وضعیت فاز ۲: **بازتولید NOT REPRODUCED؛ Browser E2E ‏BLOCKED محیطی**.
