# NEXORA v18.29 — AI Observability & Intelligence Foundation

## هدف

این نسخه شکاف‌های مشاهده‌پذیری و حسابداری AI را بدون تغییر طراحی فرانت‌اند یا مسیرهای اصلی تصمیم‌گیری و اجرای ابزارها می‌بندد. هدف این است که Baseline بعدی بتواند هزینه و کیفیت را با داده‌های قابل‌ردیابی مقایسه کند.

## تغییرات اصلی

### 1. ثبت مستقل هر Provider Attempt
- هر فراخوانی واقعی Provider یک `AiUsageEvent` مستقل دارد.
- `gatewayRequestId` تلاش‌های Primary/Fallback یک فراخوانی Gateway را گروه‌بندی می‌کند.
- `attemptNumber` ترتیب تلاش‌های اجراشده را ثبت می‌کند.
- خطای Provider ناموفق قبل از رفتن به Fallback ثبت می‌شود؛ موفقیت Fallback نیز رویداد مستقل دارد.
- سهمیه برای هر Provider invocation واقعی رزرو می‌شود؛ Providerهای skip شده به‌علت Circuit Breaker سهمیه مصرف نمی‌کنند.

### 2. هم‌بستگی Conversation Turn
- برای هر اجرای یک پیام Chat، شناسه `conversationTurnId` ساخته می‌شود.
- Structured Understanding، پاسخ مکالمه و دورهای ابزار/اصلاح همان turn شناسه مشترک می‌گیرند.
- هیچ متن مکالمه یا محتوای شخصی برای این کار ذخیره نمی‌شود.

### 3. تفکیک Token Usage
- شمارنده‌های واقعی Provider از تخمین‌ها جدا شدند.
- `usageSource` اکنون `provider`، `mixed`، `estimated` یا `unknown` است.
- سقف رزرو خروجی در `reservedOutputBudgetTokens` ذخیره می‌شود و دیگر با خروجی واقعی/تخمینی اشتباه نمی‌شود.
- شکست Provider با Usage نامشخص به‌صورت رویداد `unknown` با تخمین ورودی مشخص ثبت می‌شود.

### 4. قیمت‌گذاری مدل‌محور
- `AI_MODEL_PRICING_JSON` از کلیدهای `provider:model` و `provider:*` پشتیبانی می‌کند.
- قیمت دقیق مدل بر wildcard همان Provider اولویت دارد.
- متغیرهای قدیمی `AI_INPUT_PRICE_PER_MILLION_USD` و `AI_OUTPUT_PRICE_PER_MILLION_USD` فقط برای Provider و Model اصلی فعال‌اند و به Fallback یا مدل تغییرکرده تعمیم داده نمی‌شوند.
- نرخ اعمال‌شده و منبع آن در هر رویداد snapshot می‌شوند.
- هیچ نرخ واقعی یا فرضی برای GapGPT/Providerها در پروژه hardcode نشده است؛ نصب‌کننده باید نرخ معتبر حساب خود را وارد کند.

### 5. اصلاح گزارش Baseline
- Provider و Model اصلی از Provider chain واقعی خوانده می‌شوند؛ بنابراین تنظیم GapGPT دیگر به اشتباه `AI_MODEL` عمومی را به‌عنوان مدل اصلی نشان نمی‌دهد.
- گزارش شامل Gateway request، Conversation turn، پوشش correlation، توکن واقعی/تخمینی، نرخ‌گذاری، Error Code و کد وضعیت خطای Gateway است.

### 6. اصلاح دو تست شکست‌خورده
- هویت مشترک NEXORA به `CHAT_SYSTEM` و `CHAT_SYSTEM_LITE` اضافه شد.
- assertion قدیمی نسخه `18.12` به `18.29` به‌روزرسانی شد.

## Migration

یک migration جدید اضافه شده است:

`20261213115500_ai_usage_attempt_observability`

این migration داده‌های تاریخی را حفظ می‌کند، `gatewayRequestId` قدیمی را از `requestId` پر می‌کند، سقف خروجی قدیمی را به ستون مستقل منتقل می‌کند و اطلاعات Provider دقیق موجود را جدا می‌سازد. ردیف‌های قدیمی Conversation Turn ID ندارند و در گزارش به‌عنوان legacy uncorrelated باقی می‌مانند.

## فرانت‌اند

هیچ فایل فرانت‌اند تغییر نکرده است. قراردادهای API کاربر و تجربه UI دست‌نخورده باقی مانده‌اند.

## تست و اعتبارسنجی

تست‌های جدید/به‌روزشده برای موارد زیر اضافه شده‌اند:
- ثبت شکست Provider اصلی و موفقیت Fallback به‌عنوان دو تلاش مستقل
- رزرو مستقل هر Provider invocation
- انتقال Conversation Turn ID به Gateway
- اولویت قیمت exact مدل بر wildcard
- عدم اعمال قیمت Provider اصلی به Fallback
- اعتبارسنجی JSON catalog قیمت
- هویت مشترک Prompt و نسخه جاری

وضعیت اجرای Full Vitest، semantic typecheck، migration روی PostgreSQL و production build باید در محیط توسعه با Node حداقل 22.22.2 تأیید شود. محیط بسته‌بندی فعلی Node 22.16 دارد و dependencies پروژه در آن نصب نیستند؛ بنابراین این مراحل در اینجا به‌عنوان Passed اعلام نمی‌شوند.

## دستورات نصب و بررسی

از ریشه پروژه:

```powershell
npm --prefix apps/api ci
npm --prefix apps/api run db:deploy
npm --prefix apps/api run typecheck
npm --prefix apps/api test -- tests/unit/ai-prompts.test.ts tests/unit/ai-gateway.test.ts tests/unit/ai-model-pricing.test.ts tests/unit/env.test.ts
npm --prefix apps/api test
npm --prefix apps/api run build
npm --prefix apps/api run ai:baseline -- --days 30
```

قبل از اجرای Baseline برای محاسبه هزینه دلاری، نرخ واقعی Provider/Model را در `AI_MODEL_PRICING_JSON` تنظیم کنید. اگر نرخ ندارید، گزارش هزینه را unpriced نگه دارید.
