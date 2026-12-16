# دفترکل مصرف هوش مصنوعی NEXORA

## مدل اندازه‌گیری در v18.29

- هر `AiUsageEvent` یک فراخوانی واقعی به یک Provider را ثبت می‌کند.
- `requestId` شناسه یکتای همان تلاش Provider است.
- `gatewayRequestId` تلاش‌های Primary و Fallback یک فراخوانی Gateway را به هم وصل می‌کند.
- `conversationTurnId` فراخوانی‌های Structured Understanding، پاسخ مکالمه و دورهای اصلاح ابزار را که از یک پیام کاربر ایجاد شده‌اند، گروه‌بندی می‌کند.
- `attemptNumber` ترتیب تلاش‌های واقعی Provider را در یک Gateway request نشان می‌دهد.

سهمیه روزانه برای هر تلاش واقعی Provider رزرو می‌شود. Providerهایی که به دلیل Circuit Breaker اصلاً فراخوانی نمی‌شوند، سهمیه مصرف نمی‌کنند. در صورت Failover، هر تلاش اجراشده یک واحد مستقل مصرف می‌کند و یک رویداد مستقل دارد.

هیچ Prompt، Completion، محتوای حافظه یا آرگومان ابزار در جدول‌های مصرف ذخیره نمی‌شود.

## Token usage

ستون‌های `providerInputTokens` و `providerOutputTokens` فقط شمارنده‌های گزارش‌شده توسط Provider را نگه می‌دارند. ستون‌های `estimatedInputTokens` و `estimatedOutputTokens` فقط تخمین‌هایی را نگه می‌دارند که برای شمارنده‌های ناموجود استفاده شده‌اند. `usageSource` یکی از این مقادیر است:

- `provider`: هر دو شمارنده واقعی Provider موجودند.
- `mixed`: یکی از شمارنده‌ها واقعی و دیگری تخمینی است.
- `estimated`: هیچ شمارنده واقعی در پاسخ Provider موجود نیست.
- `unknown`: تلاش Provider ناموفق بوده و Usage قابل‌اعتماد برنگشته است.

`inputTokens` و `outputTokens` جمع best-effort هستند و برای aggregate مصرف استفاده می‌شوند؛ برای تحلیل دقیق باید فیلدهای provider و estimated جداگانه بررسی شوند. تخمین فعلی کاراکترمحور است، Tokenizer نیست و برای فارسی، JSON و schema ابزارها دقت تضمین‌شده ندارد.

`reservedOutputBudgetTokens` سقف رزرو خروجی است و به معنی توکن خروجی مصرف‌شده نیست.

## قیمت‌گذاری مستقل Provider/Model

قیمت‌ها بر حسب USD برای یک میلیون توکن تعریف می‌شوند. تنظیم پیشنهادی در `apps/api/.env`:

```dotenv
AI_MODEL_PRICING_JSON='{"gapgpt:gpt-5.6-terra":{"inputUsdPerMillionTokens":0.2,"outputUsdPerMillionTokens":0.8},"groq:openai/gpt-oss-120b":{"inputUsdPerMillionTokens":0.05,"outputUsdPerMillionTokens":0.1}}'
```

کلید دقیق `provider:model` بر کلید عمومی `provider:*` اولویت دارد. قیمت‌های قدیمی `AI_INPUT_PRICE_PER_MILLION_USD` و `AI_OUTPUT_PRICE_PER_MILLION_USD` فقط برای Provider و Model اصلی فعال می‌مانند و هرگز به Fallbackها یا مدل تغییرکرده اعمال نمی‌شوند. این دو متغیر برای سازگاری عقب‌رو نگه داشته شده‌اند؛ برای نصب‌های جدید، Catalog را ترجیح بدهید.

قیمت‌های نمونه بالا صرفاً قالب مستندات هستند و نباید بدون تطبیق با نرخ واقعی حساب Provider استفاده شوند. اگر هیچ نرخ معتبری تنظیم نشده باشد، `pricingSource=unpriced` و هزینه صفر ثبت می‌شود؛ صفر به معنی رایگان بودن مدل نیست.

هر رویداد، نرخ اعمال‌شده در زمان مصرف را در `inputPricePerMillionUsd` و `outputPricePerMillionUsd` ذخیره می‌کند تا تغییرات آینده Catalog محاسبه تاریخی را تغییر ندهد. `pricingSource` مقدار `model_catalog`، `legacy_primary` یا `unpriced` دارد.

## Failover و quota

Gateway پیش از هر Provider invocation واقعی یک رزرو مستقل انجام می‌دهد. هر تلاش موفق یا ناموفق یک `AiUsageEvent` مستقل دارد. تلاش‌های ردشده توسط Circuit Breaker رویداد Provider ندارند، چون درخواست شبکه‌ای انجام نشده است. در صورت تمام شدن سهمیه پیش از Fallback بعدی، آن Fallback اجرا نمی‌شود.

در شکست‌هایی که Provider Usage برنمی‌گرداند، هزینه ورودی فقط با تخمین ثبت می‌شود و ممکن است کمتر از صورتحساب واقعی باشد. برای تطبیق مالی، Usage و invoice خود Provider همچنان مرجع نهایی‌اند.

## Baseline

از ریشه پروژه در PowerShell:

```powershell
npm --prefix apps/api run ai:baseline -- --days 30
```

Baseline مدل فعال و Fallbackهای واقعی را از Provider chain می‌خواند، نه از متغیر عمومی `AI_MODEL`. گزارش شامل این موارد است:

- Provider و Model واقعی هر تلاش
- Gateway requestها و Conversation turnهای هم‌بسته
- تعداد تلاش‌های موفق و ناموفق و علت خطا
- توکن Provider، تخمین توکن و جمع best-effort به‌صورت جداگانه
- تعداد رویدادهای قیمت‌گذاری‌شده و بدون قیمت
- هزینه ثبت‌شده، مدت پاسخ، P50/P95 و انتظار صف
- تفکیک Feature، Operation، Provider، Model، Usage Source و Pricing Source

این اسکریپت فقط داده‌های موجود را می‌خواند؛ هیچ درخواست AI جدیدی اجرا نمی‌کند.

## Retention

`AiUsageEvent` با `AI_USAGE_EVENT_RETENTION_DAYS` (پیش‌فرض ۹۰ روز) به‌صورت batch حذف می‌شود. جمع‌های روزانه `AiUsageDaily` برای گزارش تاریخی حفظ می‌شوند.
