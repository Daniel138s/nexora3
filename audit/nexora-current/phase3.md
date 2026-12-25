# فاز ۳ — اصلاح محدود (عدم اصلاح) و اثبات + خطاهای کنترل‌شده

> **گزارش عامل** طبق `Nexora-Step-by-Step-FA.md` گام ۳ و نتیجه فاز ۲ (`http500.md`). محیط همان ایزوله فاز ۲: PGlite تستی، Provider کنترل‌شده محلی، کاربر مصنوعی. هیچ کد محصولی یا تستی تغییر نکرد؛ فقط فیک‌های Provider در `/tmp/repro` و اسکریپت‌های اجرا ساخته شدند. خطاهای تزریق‌شده این فاز **علت حادثه کاربر نیستند** و جدا از آن گزارش می‌شوند.

## ۳.۱ اصلاح — انجام نشد (و نباید می‌شد)

فاز ۲ هیچ RED معتبری تولید نکرد («گزارش محیط کاربر تأیید نشده»). طبق بند ۳.۱ سند، بدون RED اصلاحی مجاز نیست؛ بنابراین:

- هیچ تغییر محصولی، هیچ پاسخ ثابت سلام، هیچ شرط فارسی، هیچ bypass یا بلعیدن خطا و هیچ تبدیل 500 به 200 انجام نشد.
- تنها راه اصلاح ایمنِ مرتبط با محیط که از قبل مستند است، رفع انسداد Prisma engines در فاز ۱ است (تنظیمات محیط اجرا، نه کد محصول) و ربطی به حادثه چت ندارد.

## یافته معماری مهم برای تفسیر این فاز (upstream عملاً streaming نیست)

در مسیر چتِ دارای ابزار، فراخوانی اصلی Provider **non-streaming** است و متن کامل گرفته و سپس سمت سرور به‌صورت SSE پخش می‌شود:

- `apps/api/src/modules/ai/chat/chat.core.ts:1472` — فقط وقتی `tools.length === 0` باشد `streamDelta` از Provider گرفته می‌شود.
- ‏`chat.core.ts:1626` — اگر چیزی stream نشده باشد، `result.text` کامل به‌صورت یک delta پایین‌دستی فرستاده می‌شود.
- شاهد رفتاری: در لاگ فیک سالم همه ۳۵ فراخوانی اصلی ‏`stream:false` بودند.

پیامد: برای نوبت سلام (کاتالوگ ابزار کامل)، «قطع وسط stream از طرف Provider» به معنای قطع اتصال در حین فراخوانی non-stream است، نه قطع SSE بالادستی. دو تلاش اول با فیک‌های SSE-cut (پورت‌های 4556/4557) دقیقاً به همین دلیل نتوانستند چیزی قطع کنند — Gateway ‏`stream:false` صدا زد و فیک پاسخ JSON کامل داد («partial»/«unreachable-in-cut0» ذخیره شد). آن دو اجرا به‌عنوان شاهد این نکته معماری ثبت‌اند (`fake-cut.log`، `fake-cut0.log`) و **به‌عنوان نتیجه قطع-stream شمرده نمی‌شوند**. قطع واقعی پایین‌دستی (سرور→مرورگر بعد از delta) به‌علاوه به‌خاطر تک‌delta بودن عملاً پنجره‌ای ندارد؛ مسیر abort کلاینت در کد هست (`ai.controller.ts:105-112`) ولی در این فاز اجرا نشد = **NOT RUN**.

## ۳.۲ تکرار ماتریس فاز ۲ با معیارهای ماده ۳.۲ — PASS (سطح API)

اجرای مجدد با Provider سالم کنترل‌شده و assert صریح (`node /tmp/repro/phase3-verify-good.mjs`، exit ‏0، لاگ `logs/phase3-verify-good.log`):

| معیار سند | نتیجه |
|---|---|
| پاسخ قابل‌مشاهده برای گفتگوی جدید | ✅ delta ‏۷۲ کاراکتری دریافت شد (متن fixture؛ کیفیت مدل واقعی از آن استنتاج نمی‌شود) |
| پایان صحیح stream | ✅ رویدادهای `delta → done`، بدون `error` |
| ذخیره مطابق قرارداد بدون پیام تکراری | ✅ بعد از سلام دقیقاً ‏`[user, assistant]`؛ بعد از پیگیری ‏`[user, assistant, user, assistant]` |
| خروج از pending | ⚠️ سطح سرور: پیام بعدی بلافاصله کامل شد (✅)؛ اسپینر UI/مرورگر **NOT RUN** (همان انسداد مرورگر فاز ۲) |
| امکان پیام بعدی | ✅ پیگیری در همان گفتگو 200 با `done` |
| عدم عملیات تغییردهنده برای سلام | ✅ ‏`pendingActions` در payload ‏`done` صفر و `GET /ai/actions?status=pending` شمارش ‏۰ |

## ۳.۳ خطاهای کنترل‌شده (جدا از حادثه اصلی)

روش مشترک هر سناریو: کاربر مصنوعی تازه، دو گفتگوی جدا برای non-stream و stream، سلام دقیق سند؛ بعد از تلاش، خواندن پیام‌های ذخیره‌شده؛ سپس برگرداندن Provider سالم و retry همان پیام در **همان گفتگوی stream** و بررسی نهایی پیام‌ها. در هر سه سناریو retry موفق بود و پیام کاربرِ تلاش ناموفق تکثیر نشد (سرور تلاش مجدد همان نوبت را به یک assistant واحد ختم کرد).

### الف) Provider در دسترس نیست (connection refused به `127.0.0.1:4599`)

`logs/phase3-unreachable-attempt.log` + `logs/phase3-unreachable-retry.log`

| مسیر | نتیجه تلاش | پیام‌های ذخیره‌شده | Retry با Provider سالم |
|---|---|---|---|
| `POST /ai/chat` | **502** ‏`AI_UNAVAILABLE` — «GapGPT is currently unreachable» + requestId ‏`90cb9ce8…` | ‏`[user]` | — |
| `POST /ai/chat/stream` | **503 پیش‌از هدر** ‏`AI_PROVIDER_CIRCUIT_OPEN` — «All configured AI providers are temporarily unavailable…» + requestId ‏`2cf5f17e…` (circuit breaker در همان پروسس بعد از شکست قبلی باز شده بود) | ‏`[user]` | **200 `delta→done` کامل**؛ نهایی ‏`[user, assistant]` بدون تکثیر |

### ب) Provider وسط فراخوانی اتصال را قطع می‌کند (فیک drop، `socket.destroy()` قبل از هر پاسخ)

`logs/phase3-providerdrop-attempt.log` + `logs/phase3-providerdrop-retry.log`

| مسیر | نتیجه تلاش | پیام‌های ذخیره‌شده | Retry |
|---|---|---|---|
| non-stream | **502** ‏`AI_UNAVAILABLE` + requestId ‏`8d65ab4f…` | ‏`[user]` | — |
| stream | **502 پیش‌از هدر** ‏`AI_UNAVAILABLE` + requestId ‏`e309bed5…` (چون هنوز deltaای ارسال نشده بود، خطا JSON معمولی برگشت نه رویداد SSE) | ‏`[user]` | **200 کامل**؛ نهایی ‏`[user, assistant]` |

### ج) Provider با HTTP 500 برمی‌گردد (فیک error500)

`logs/phase3-provider500-attempt.log` + `logs/phase3-provider500-retry.log`

| مسیر | نتیجه تلاش | پیام‌های ذخیره‌شده | Retry |
|---|---|---|---|
| non-stream | **503** ‏`AI_BUSY` — «GapGPT is busy or rate-limited. Please try again shortly.» + requestId ‏`87bd0e35…` | ‏`[user]` | — |
| stream | **503 پیش‌از هدر** ‏`AI_BUSY` + requestId ‏`3f351d15…` | ‏`[user]` | **200 کامل**؛ نهایی ‏`[user, assistant]` |

نکته حادثه‌ای مهم (شاهد، نه اثبات علت): حتی وقتی Provider عمداً 500 می‌دهد، API آن را به **503 ‏`AI_BUSY`** ترجمه می‌کند و وقتی اتصال قطع/رد می‌شود **502 ‏`AI_UNAVAILABLE`** می‌دهد — در هیچ مسیر کنترل‌شده‌ای 500 خام از API بیرون نیامد. پس 500 مشاهده‌شده توسط کاربر به‌احتمال کمتر از بدنه Provider می‌آید و بیشتر باید در پروکسی/دیپلوی/محیط او جستجو شود؛ این فقط محدودسازی فرضیه است، علت اثبات‌شده نیست.

### حکم معیارهای ۳.۳

| معیار | حکم |
|---|---|
| پیام خطای قابل‌فهم | ✅ در هر سه سناریو: کد + پیام انگلیسی خوانا + requestId در payload (نمایش فارسی UI در مرورگر NOT RUN — همان انسداد فاز ۲) |
| امکان retry | ✅ هر سه retry پس از سالم‌شدن Provider با 200 و stream کامل موفق بودند |
| عدم تکثیر پیام/عملیات | ✅ تلاش ناموفق فقط `[user]` گذاشت؛ retry به دقیقاً یک `[user, assistant]` رسید. عملیات تغییردهنده‌ای در این سناریوها اجرا نشد (شکست قبل/حین فراخوانی اصلی بود) |
| قطع stream به معنای دقیق (بالادستی SSE) | **NOT RUN** — در مسیر سلام اصلاً upstream streaming وجود ندارد (بخش معماری بالا)؛ معادل واقعی آن (قطع اتصال وسط فراخوانی) در سناریو ب سنجیده شد |

## رکورد اجراها

| اجرا | cwd | exit | لاگ |
|---|---|---|---|
| `node /tmp/repro/phase3-verify-good.mjs` (۳.۲) | ریشه ریپو | 0 | `logs/phase3-verify-good.log` |
| `node /tmp/repro/phase3-attempt.mjs unreachable` | ریشه ریپو | 0 | `logs/phase3-unreachable-attempt.log` |
| `node /tmp/repro/phase3-retry.mjs unreachable-retry` | ریشه ریپو | 0 | `logs/phase3-unreachable-retry.log` |
| `node /tmp/repro/phase3-attempt.mjs providerdrop` | ریشه ریپو | 0 | `logs/phase3-providerdrop-attempt.log` |
| `node /tmp/repro/phase3-retry.mjs providerdrop-retry` | ریشه ریپو | 0 | `logs/phase3-providerdrop-retry.log` |
| `node /tmp/repro/phase3-attempt.mjs provider500` | ریشه ریپو | 0 | `logs/phase3-provider500-attempt.log` |
| `node /tmp/repro/phase3-retry.mjs provider500-retry` | ریشه ریپو | 0 | `logs/phase3-provider500-retry.log` |

همه پروسس‌های API و فیک‌های این فاز پس از اجرا متوقف شدند. وضعیت فاز ۳: **بند ۳.۱ PASS (بدون اصلاح، موجه)**، **بند ۳.۲ PASS در سطح API (مرورگر NOT RUN)**، **بند ۳.۳ PASS برای سه کلاس خطای کنترل‌شده با قید معماری بالا**.
