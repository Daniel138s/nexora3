# Phase 54 — Adaptive Model Routing & Token Efficiency

## هدف

انتخاب پروفایل مدل و بودجه درخواست متناسب با سختی کار، کاهش Context نامرتبط،
استفاده از Prompt فشرده فقط در مسیرهای کم‌ریسک و هم‌راستا کردن Benchmark با
مسیر واقعی Production؛ بدون تغییر مدل پیش‌فرض و بدون افت کیفیت مسیرهای پیچیده.

## تغییرات

- پروفایل‌های `fast`، `balanced` و `reasoning` به Router مکالمه اضافه شدند.
- انتخاب پروفایل با سیگنال‌های قطعی Intent، تعداد Tool، تعداد Domain، طول درخواست،
  Continuity و پیچیدگی انجام می‌شود.
- سقف خروجی متناسب با پروفایل تنظیم می‌شود: fast حداکثر 512، balanced حداکثر 896
  و reasoning تا سقف تنظیم‌شده عمومی؛ سقف نهایی همیشه محدود به تنظیم اصلی است.
- انتخاب History تطبیقی است: fast حداکثر 2 پیام، balanced حداکثر 4 پیام؛ زنجیره
  Clarification، اصلاح، پاسخ کوتاه و reasoning کامل حفظ می‌شود.
- Prompt فشرده فقط برای اولین درخواست ساده ساخت Task/Routine/Calendar و Lookup عضو
  تیم فعال است. درخواست‌های چندمرحله‌ای، Pending، Update/Delete، Contextدار و Planning
  همچنان Prompt کامل می‌گیرند.
- مدل Override اختیاری برای Primary Provider اضافه شد. اگر متغیرها تنظیم نشوند،
  پروفایل‌ها همان زنجیره پایه فعلی را به‌اشتراک می‌گذارند.
- مدل‌های Fallback بدون تغییر می‌مانند. Token Budget مربوط به Groq بین نمونه‌های
  مدل/پروفایل مشترک است تا چند پروفایل محدودیت TPM حساب را دور نزنند.
- Benchmark از همان پروفایل، بودجه، Prompt و History Selector استفاده می‌کند.
- ساخت Task ساده و Routine تکرارشونده‌ای که Production از قبل به‌صورت قطعی و بدون
  Provider آماده می‌کند، اکنون در Benchmark هم deterministic guard محسوب می‌شوند؛
  بنابراین برای این سناریوها درخواست Provider بی‌دلیل ارسال نمی‌شود.
- محاسبه Usage در Benchmark برای Union موفق/ناموفق Type-safe شد.

## متغیرهای اختیاری مدل

این متغیرها را فقط وقتی تنظیم کن که Model ID در حساب Provider تو فعال و تعرفه آن
مشخص باشد. در غیر این صورت اصلاً در `.env` قرار نده:

```env
AI_CHAT_FAST_MODEL=<verified-fast-model-id>
AI_CHAT_BALANCED_MODEL=<verified-balanced-model-id>
AI_CHAT_REASONING_MODEL=<verified-reasoning-model-id>
```

هر سه مقدار فقط مدل Primary Provider را Override می‌کنند. مدل‌های Fallback همچنان
از تنظیم فعلی خودشان استفاده می‌کنند. برای هر مدل باید قیمت دقیق در
`AI_MODEL_PRICING_JSON` تعریف شود؛ در غیر این صورت `costUsd` باید `null` بماند.

## رفتار پیش‌فرض و ایمنی

- هیچ مدل جدیدی به‌صورت خودکار فعال نشده است.
- اگر Model Overrideها خالی باشند، مدل Primary فعلی حفظ می‌شود.
- Write Toolها همچنان فقط Pending Action می‌سازند و نیازمند Approval هستند.
- Prompt فشرده به مسیر Update/Delete و مکالمه ادامه‌دار تعمیم داده نشده است.
- هیچ Migration دیتابیس یا وابستگی npm جدیدی اضافه نشده است.
- هیچ تغییر Frontend در این مرحله انجام نشده است.

## تست‌های اضافه‌شده

- انتخاب پروفایل برای درخواست ساده، عملیات، Planning و Multi-domain.
- سقف Output Token برای هر پروفایل.
- محدودیت Prompt فشرده به مسیرهای مجاز.
- حفظ History در Follow-up و کاهش History درخواست مستقل.
- Guard ساخت Task، Routine و تخصیص عضو.
- انتقال پروفایل انتخاب‌شده به AiGateway.
- هم‌راستایی Benchmark با Guardهای قطعی Production.

## اجرای محلی

از ریشه پروژه:

```powershell
npm --prefix apps/api ci
npm --prefix apps/api run typecheck
npm --prefix apps/api test -- tests/unit/chat-model-routing.test.ts tests/unit/chat-action-guards.test.ts tests/unit/ai-conversation-quality-benchmark.test.ts tests/unit/chat-context-router.test.ts tests/unit/ai-gateway.test.ts
npm --prefix apps/api test
npm --prefix apps/api run build
npm --prefix apps/web run build
```

Benchmark بدون Provider:

```powershell
npm --prefix apps/api run ai:benchmark:conversation
```

Benchmark زنده Smoke:

```powershell
npm --prefix apps/api run ai:benchmark:conversation -- --live --suite=smoke
```

Live Benchmark ممکن است هزینه Provider داشته باشد. ابزارهای Write اجرا نمی‌شوند،
Read Resultها مصنوعی‌اند، دیتابیس تغییر نمی‌کند و Usage Ledger پایدار/سهمیه کاربر
استفاده نمی‌شود.

## معیار پذیرش

- Typecheck و Full Test سبز.
- Benchmark Preflight بدون شکست.
- سناریوهای deterministic با صفر Provider Attempt اجرا شوند.
- مدل انتخابی در Log و خروجی Benchmark قابل مشاهده باشد.
- هیچ Follow-up یا Pending Action با History کوتاه‌شده Context خود را از دست ندهد.
- پس از تنظیم مدل ارزان‌تر، کیفیت آن با همان Benchmark و ارزیابی انسانی با نسخه
  قبلی مقایسه شود؛ تا قبل از این مقایسه مدل ارزان‌تر را فعال نکن.
