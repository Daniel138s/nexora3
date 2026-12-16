# NEXORA v18.61.0 — Agent Center Adaptive Model Routing

## هدف

اعمال Model Routing روی Agent Center؛ چون در نسخه قبلی Agent Center همیشه از پروفایل `balanced` استفاده می‌کرد، حتی برای درخواست‌های ساده Read-only. این مرحله پروفایل را بر اساس ریسک و پیچیدگی مأموریت انتخاب می‌کند، بدون اینکه مدل ارزان‌تر یا ناشناخته را خودکار فعال کند.

## تغییرات

- اضافه شدن `agent-model-routing.ts` با سه پروفایل `fast`، `balanced` و `reasoning`.
- پروفایل `fast` فقط برای مأموریت کوتاه، مستقل، تک‌دامنه، Read-only و با Confidence بالا انتخاب می‌شود.
- تمام عملیات تغییردهنده حداقل `balanced` می‌مانند.
- Planning، عملیات Mixed، چنددامنه‌ای، چندعملیاتی، مبهم یا پیچیده به `reasoning` می‌روند.
- مأموریت‌های طولانی بر اساس تعداد Round و Tool Call به‌تدریج ارتقا پیدا می‌کنند.
- بودجه خروجی Agent برای fast برابر حداکثر 512 و برای balanced حداکثر 768 توکن است؛ reasoning از سقف تنظیم‌شده عمومی استفاده می‌کند.
- انتخاب پروفایل و علت آن در Log هر Round ثبت می‌شود.
- پروفایل‌های Agent از تنظیمات مدل Chat مستقل شدند تا تغییر مدل Agent روی کیفیت Chat اثر نگذارد.
- متغیرهای `AI_AGENT_FAST_MODEL`، `AI_AGENT_BALANCED_MODEL` و `AI_AGENT_REASONING_MODEL` اضافه شدند.
- Overrideهای مدل Agent تا زمان فعال‌کردن صریح `AI_AGENT_MODEL_PROFILES_VERIFIED=true` غیرفعال می‌مانند. مقدار پیش‌فرض این گزینه `false` است.
- گزارش قیمت‌گذاری و Cost Baseline مدل‌های Chat و Agent را جداگانه نمایش می‌دهد.
- پروفایل انتخاب‌شده برای هر تلاش Provider در `AiUsageEvent.routingProfile` ذخیره می‌شود تا هزینه هر پروفایل حتی در زمان استفاده از Model ID مشترک قابل تفکیک باشد.
- Migration جدید فقط یک ستون Nullable و یک Index تحلیلی به `AiUsageEvent` اضافه می‌کند؛ داده‌های قدیمی با مقدار null باقی می‌مانند.
- `costConfigured` فقط وقتی true می‌شود که قیمت تمام پروفایل‌های فعال Chat و Agent مشخص باشد.

## نکته مهم کیفیت و هزینه

در این نسخه هیچ Model ID جدیدی به‌صورت پیش‌فرض فعال نشده است. اگر متغیرهای `AI_AGENT_*_MODEL` خالی باشند یا `AI_AGENT_MODEL_PROFILES_VERIFIED=false` باشد، تمام پروفایل‌های Agent همچنان از `GAPGPT_MODEL` استفاده می‌کنند. بنابراین این مرحله به‌تنهایی ادعای کاهش قیمت Provider ندارد؛ صرفاً مسیر امن انتخاب پروفایل، سقف خروجی و فعال‌سازی کنترل‌شده مدل‌های ارزان‌تر را آماده می‌کند.

`AI_AGENT_MODEL_PROFILES_VERIFIED` را فقط پس از اجرای Benchmark زنده، بررسی Tool Calling، ارزیابی فارسی و انگلیسی، مقایسه نرخ موفقیت و ثبت تعرفه دقیق فعال کنید.

## نصب و Migration

Node.js را مطابق `.nvmrc` روی نسخه `22.22.2` قرار دهید. از ریشه پروژه:

```powershell
npm --prefix apps/api ci
npm --prefix apps/api run db:generate
npm --prefix apps/api run db:deploy
```

قبل از اجرای API و Worker این Migration باید روی دیتابیس توسعه اعمال شده باشد.

## تست‌ها

```powershell
npm --prefix apps/api test -- tests/unit/agent-model-routing.test.ts tests/unit/ai-provider-profile.test.ts tests/unit/env.test.ts src/modules/ai/gateway.test.ts
npm --prefix apps/api run typecheck
npm --prefix apps/api run ai:pricing:check
npm --prefix apps/api run ai:baseline -- --days 30
```

تست‌های بالا و بررسی قیمت‌گذاری نیازمند کلید Provider نیستند؛ `ai:baseline` به دیتابیس توسعه متصل می‌شود و فقط گزارش می‌خواند.

## تنظیمات جدید

در `.env`:

```env
AI_AGENT_FAST_MODEL=
AI_AGENT_BALANCED_MODEL=
AI_AGENT_REASONING_MODEL=
AI_AGENT_MODEL_PROFILES_VERIFIED=false
```

فعلاً این مقادیر را خالی و گزینه Verification را false نگه دارید.
