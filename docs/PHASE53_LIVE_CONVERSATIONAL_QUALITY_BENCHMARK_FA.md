# فاز ۵۳ — ارزیابی زنده کیفیت مکالمه و انتخاب ابزار

## هدف

فازهای قبلی، Router، Semantic Intent و مسیرهای Integration را با منطق قطعی و Provider آزمایشی بررسی می‌کردند. این فاز یک شکاف باقی‌مانده را پوشش می‌دهد: ارزیابی خود Provider واقعی با Prompt اصلی NEXORA و Schemaهای واقعی ابزارها.

هدف این فاز تغییر مدل یا کاهش Prompt نیست؛ ابتدا باید کیفیت واقعی مدل فعلی، ترتیب ابزارها، آرگومان‌ها، رفتار در درخواست‌های ناقص و هزینه هر فراخوانی اندازه‌گیری شود.

## قابلیت‌های اضافه‌شده

### ۱) Live Provider Benchmark

اسکریپت `apps/api/scripts/ai-conversation-quality-benchmark.ts` از موارد زیر استفاده می‌کند:

- زنجیره Provider واقعی تنظیم‌شده در `.env`، شامل Fallbackهای فعال.
- `AiGateway` واقعی برای مدیریت تلاش Provider، محدودیت خروجی و ثبت متریک‌های موقت.
- `CHAT_SYSTEM` واقعی NEXORA.
- Tool Schemaهای واقعی از Registry.
- Router و Required Tool فعلی برای انتخاب ابزارهای مجاز و ترتیب Lookup/Mutation.

بنابراین تست فقط یک Prompt مستقل یا Mock نیست؛ مسیر انتخاب ابزار و فراخوانی Provider را با قراردادهای فعلی برنامه ارزیابی می‌کند.

### ۲) سناریوهای فارسی و انگلیسی

مجموعه اولیه شامل ۱۰ سناریوی Live در دو سطح Smoke و Full است:

- ساخت تسک با عبارت محاوره‌ای فارسی و عنوان مشخص.
- پرسش آموزشی که نباید ابزار نوشتن دریافت کند.
- درخواست ساخت تسک بدون عنوان که باید سؤال روشن‌کننده بپرسد.
- ساخت تسک و تخصیص به عضو تیم به فارسی و انگلیسی، با الزام Lookup اعضا پیش از ساخت.
- ساخت Task با بازه دقیق و بررسی برابری `startAt`/`dueAt` با `calendarBlock.startsAt`/`endsAt`.
- ساخت Routine تکرارشونده مطالعه.
- حذف تسک پس از Lookup دقیق.
- تکمیل تسک پس از Lookup بین‌فضایی.
- جابه‌جایی Calendar Block پس از Lookup بلوک داخلی.

### ۳) سنجش مکالمه چندمرحله‌ای

چهار سناریوی آفلاین، پیوستگی مکالمه را بدون هزینه Provider بررسی می‌کنند:

- «بیا حذفش کن» پس از آماده‌شدن ساخت تسک برای تأیید.
- پاسخ کوتاه «۱۹ تا ۲۱» پس از سؤال زمان جدید.
- پاسخ عنوان تسک پس از سؤال تکمیلی.
- جلوگیری از انتقال Context قدیمی بعد از شروع موضوع جدید.

### ۴) متریک‌های خروجی

گزارش Benchmark شامل این موارد است:

- Intent و Tool Allowlist محاسبه‌شده توسط Router.
- ترتیب Tool Callهای واقعی Provider.
- تطبیق آرگومان‌های مهم مانند `title`، `taskId`، `assigneeId` و `blockId`.
- تعداد Provider Attemptها، از جمله Failover.
- توکن ورودی/خروجی و تفکیک Usage واقعی از تخمینی.
- زمان پاسخ و P50/P95.
- هزینه مدل به تفکیک Provider/Model و Attempt.
- `costUsd` فقط وقتی ارائه می‌شود که قیمت تنظیم شده و Usage همه Attemptها دقیق باشد؛ در غیر این صورت `estimatedCostUsd` یا `null` گزارش می‌شود.
- خطاهای هر سناریو به‌صورت مجزا.

## ایمنی و کنترل هزینه

- اجرای پیش‌فرض فقط Preflight آفلاین است و هیچ Provider Call انجام نمی‌دهد.
- اجرای زنده نیازمند فلگ صریح `--live` است.
- ابزارهای Read فقط با نتیجه مصنوعی و ثابت‌شده در Fixture شبیه‌سازی می‌شوند.
- ابزارهای Write صرفاً مشاهده و ارزیابی می‌شوند؛ `Tool.execute` هرگز فراخوانی نمی‌شود.
- هیچ Task، Calendar Block، Routine یا رکورد دیگری در دیتابیس ساخته/ویرایش/حذف نمی‌شود.
- Benchmark از No-op Usage Ledger استفاده می‌کند؛ بنابراین Usage Event ذخیره نمی‌شود و سهمیه روزانه کاربر نیز اعمال نمی‌شود.
- برای جلوگیری از هزینه ناخواسته، سقف Provider Attempt برابر ۱۶ برای Smoke و ۳۲ برای Full است.
- با وجود عدم اجرای عملیات و عدم ذخیره دیتابیس، فراخوانی زنده Provider ممکن است هزینه داشته باشد.
- اگر قیمت Provider/Model تنظیم نشده باشد، `costUsd` برابر `null` گزارش می‌شود؛ صفر دلار به‌عنوان هزینه واقعی نمایش داده نمی‌شود.

## دستورات

از ریشه پروژه:

```powershell
npm --prefix apps/api run ai:benchmark:conversation
```

این دستور فقط Preflight را اجرا می‌کند و هزینه Provider ندارد.

اجرای زنده مجموعه کوچک:

```powershell
npm --prefix apps/api run ai:benchmark:conversation -- --live --suite=smoke
```

اجرای زنده مجموعه کامل:

```powershell
npm --prefix apps/api run ai:benchmark:conversation -- --live --suite=full
```

## تفسیر نتایج

- `quality.passRatePct` کیفیت انتخاب ابزار و آرگومان‌ها را روی همین مجموعه محدود گزارش می‌کند؛ این عدد امتیاز عمومی هوش مصنوعی یا تضمین Production نیست.
- `usage.exactUsageCoveragePct` سهم Attemptهای موفق با هر دو شمارنده واقعی Provider است.
- اگر `usage.costUsd` برابر `null` باشد، `pricingQuality` و `unpricedAttempts` را بررسی کنید؛ نرخ دقیق Provider/Model را در `AI_MODEL_PRICING_JSON` تنظیم کنید. اگر Usage توکنی تخمینی باشد، هزینه فقط در `estimatedCostUsd` گزارش می‌شود.
- شکست در `list_workspace_members` یا `list_tasks` نشان می‌دهد مدل در Lookup/Tool Calling مشکل دارد؛ شکست در `assigneeId` یا `taskId` نشان‌دهنده مشکل Grounding آرگومان است.
- قبل و بعد از هر تغییر Prompt/Model، همین Suite، همین نسخه مدل و همین تنظیمات را اجرا و خروجی‌ها را مقایسه کنید.

## اعتبارسنجی

- Fixtureهای Benchmark و تست‌های آفلاین به مجموعه Vitest اضافه شده‌اند.
- تست Provider واقعی در این فاز خودکار اجرا نمی‌شود و فقط با `--live` فعال می‌شود.
- Full Typecheck، Full Vitest و Production Build باید روی محیط محلی با Node.js حداقل `22.22.2` و PostgreSQL تست اجرا شوند.
- این فاز Migration جدید و وابستگی npm جدید ندارد.
- هیچ فایل Frontend تغییر نکرده است.
