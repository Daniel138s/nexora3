# ممیزی اولیهٔ توکن NEXORA

**تاریخ ممیزی:** 2026-12-16  
**دامنه:** مسیر چت و Agent Center، اندازه‌گیری مصرف، تاریخچه، Prompt، نتایج ابزار و Understanding  
**وضعیت:** ممیزی ایستا انجام شد؛ دو بهینه‌سازی کم‌ریسک برای promptهای read-only و نتایج قدیمی ابزار چت پیاده‌سازی شده‌اند. baseline عددی واقعی هنوز قابل استخراج نیست.

## خلاصهٔ اجرایی

NEXORA از قبل کنترل‌های معناداری برای هزینه دارد؛ بازنویسی آن‌ها بدون اندازه‌گیری لازم نیست. همچنین زیرساخت مصرف، شمارندهٔ واقعی provider را از تخمین جدا می‌کند. در این دور دو بهینه‌سازی محافظه‌کارانه اضافه شد: prompt فشردهٔ read-only برای حداکثر سه ابزار امن و مرتبط با دامنه، و فشرده‌سازی ساختاریافتهٔ نتایج read قدیمی در chat roundها. ادامهٔ کار به baseline واقعی، فشرده‌سازی state-aware تاریخچه و attribution دقیق‌تر نیاز دارد.

هیچ‌یک از هدف‌های ۴۰–۶۰٪ یا کاهش هزینه در این سند به‌عنوان نتیجه اعلام نمی‌شود. این‌ها target هستند؛ هنوز baseline واقعی برای مقایسه استخراج نشده است.

## آنچه از قبل وجود دارد

| لایه | کد | وضعیت مشاهده‌شده |
|---|---|---|
| انتخاب ابزار | `apps/api/src/modules/ai/chat-context-router.ts` | ابزارها بر اساس intent و دامنهٔ درخواست انتخاب می‌شوند؛ تعریف ابزارهای نامرتبط معمولاً اصلاً وارد درخواست مدل نمی‌شود. |
| Schema ابزار | `apps/api/src/modules/ai/ai.tools.ts` | `toolDefinitions(names)` فقط Schema ابزارهای انتخاب‌شده را می‌سازد و نتیجه را cache می‌کند. |
| Prompt | `apps/api/src/modules/ai/prompts.ts`, `chat-model-routing.ts` | نسخه‌های core/lite و promptهای فشردهٔ read/action وجود دارند. اکنون مجموعهٔ حداکثر سه ابزار read-only نیز می‌تواند prompt فشرده بگیرد؛ راهنمای goal/calendar/task فقط بر اساس ابزارهای همان درخواست compose می‌شود. شرط نبود continuity، prefetch، memory و contextهای حساس حفظ شده است. |
| History | `apps/api/src/modules/ai/conversation.ts` | سقف ۸ پیام، کوتاه‌سازی پیام‌های قدیمی و سقف ۴۵۰۰ کاراکتر وجود دارد. انتخاب عادی معمولاً ۳ یا ۵ پیام نگه می‌دارد؛ reasoning و continuity تاریخچهٔ bounded بیشتری نگه می‌دارند. |
| بودجهٔ context | `apps/api/src/modules/ai/chat-context-budget.ts` | سقف کاراکتری history/prefetch و attribution تقریبی برای system، history، ابزارها و نتایج ابزار ثبت می‌شود. بودجه soft است و پیام فعلی، شواهد و Schema ضروری را حذف نمی‌کند. |
| Prefetch | `apps/api/src/modules/ai/chat-prefetch.ts` | نتایج متناسب با ابزار compact و محدود می‌شوند؛ موارد از قبل prefetchشده از فهرست ابزارهای باقی‌مانده حذف می‌شوند تا دوباره خوانده نشوند. |
| Understanding | `apps/api/src/modules/ai/conversation-understanding.ts`, `chat.core.ts` | فراخوانی structured جداگانه است و فقط وقتی `shouldUseConversationUnderstanding` آن را لازم بداند اجرا می‌شود. ورودی و تاریخچه محدودند، و مسیرهای قطعی/پاسخ‌های حل‌شده در چند حالت از این فراخوانی عبور نمی‌کنند. |
| مصرف provider | `apps/api/src/modules/ai/gateway.ts`, `usage-ledger.ts`, `prisma/schema.prisma` (`AiUsageEvent`) | هر provider attempt رکورد جدا دارد: exact provider input/output در صورت ارائه، estimates جدا، operation، feature، model/provider، هزینه، latency، request ID و `conversationTurnId`. Prompt/completion و محتوای کاربر در ledger ذخیره نمی‌شوند. |
| گزارش baseline | `apps/api/scripts/ai-cost-baseline.ts` | گزارش فقط‌خواندنیِ بازه‌ای؛ گروه‌بندی invocationها را بر حسب feature/operation/profile/provider/model نگه می‌دارد و علاوه بر آن p50/p95 توکن‌های exact در سطح turn، تعداد invocationهای structured/conversation و جمع exact توکن هر operation را گزارش می‌کند. |
| Tool history | `apps/api/src/modules/ai/chat-tool-history.ts` (`compactEarlierChatToolResults`)، `chat-prefetch.ts` (projectionها) و `conversation.ts` (`compactAgentHistory`) | نتایج قدیمیِ readهای task/member/calendar و team analytics در چت، فقط با projectionهایی که تعداد رکوردها یا aggregate معادل، شناسه‌ها، permissionهای task و نشانگرهای truncation را حفظ می‌کنند کوتاه می‌شوند؛ جدیدترین نتیجه، خطاها، write/approvalها و ابزارهای دیگر دست‌نخورده‌اند. Agent همچنان از compaction مستقل خود استفاده می‌کند. |

## یافته‌های اندازه‌گیری

1. **Exact token count در سطح هر فراخوانی موجود است، نه در سطح هر بخش Prompt.** `AiUsageEvent.providerInputTokens/providerOutputTokens` منبع اصلی شمارش دقیق است؛ `estimateTokensFromChars` فقط fallback و attribution است.
2. **Attribution فعلی تخمینی است.** `buildPromptAttribution` اندازهٔ بخش‌ها را بر حسب کاراکتر ثبت و با نسبت ثابت `chars / 3` به token تبدیل می‌کند. این نسبت tokenizer واقعی نیست و برای فارسی، JSON و Schema ابزارها دقت یکسانی ندارد.
3. **Chat turn تا حد خوبی قابل تجمیع است، اما مرحلهٔ دقیق هنوز برچسب پایدار ندارد.** `conversationTurnId` تمام invocationهای یک نوبت را مرتبط می‌کند و `operation` بین `structured` و `conversation` فرق می‌گذارد. با این حال `attemptNumber` شمارهٔ تلاش provider/fallback است، نه شمارهٔ round چت؛ فیلد durable مستقلی برای NLU، round چت یا مرحلهٔ tool-repair وجود ندارد.
4. **roundهای چت در log گردش کار تفکیک می‌شوند.** `chat.core.ts` برای هر round مقدار provider-reported input/output و برآورد بخش‌های Prompt را log می‌کند. اعداد تفکیک‌شدهٔ بخش‌ها تخمینی‌اند؛ شمارندهٔ provider فقط کل input/output همان invocation را می‌دهد.
5. **نتایج ابزار در چت می‌توانند در round بعدی دوباره ارسال شوند.** اکنون نتیجه‌های قدیمیِ ابزارهای read شناخته‌شده با projection ساختاریافته فشرده می‌شوند؛ آخرین نتیجه، خطاها، write/approvalها و ابزارهای ناشناخته حفظ می‌شوند. این کد تعداد نتایج و کاراکترهای حذف‌شده را برای هر turn log می‌کند. سقف نتیجهٔ هر tool همچنان ۴۵۰۰ کاراکتر است و کاهش واقعی provider-token هنوز باید از baseline/benchmark خوانده شود؛ projectionها نباید جای شواهد یا شناسه‌های تأییدشده را بگیرند.
6. **History ادامه‌دار نامحدود نیست.** اگر `fitChatHistoryWithinBudget` به‌دلیل continuity از حذف بیشتر صرف‌نظر کند، تاریخچهٔ ورودی پیش‌تر به ۸ پیام و حدود ۴۵۰۰ کاراکتر محدود شده است. این یک trade-off آگاهانه برای حفظ clarification/correction است، نه نبود هرگونه سقف.
7. **Understanding از قبل انتخابی است.** درخواست‌های روشن و صریح می‌توانند از fast path عبور کنند؛ ambiguity، اصلاح‌ها، اشاره به زمینه، slotهای ناقص و برخی نشانه‌های زمانی همچنان ممکن است فراخوانی مستقل را لازم کنند. کاهش بیشتر باید با معیار کیفیت فارسی و ایمنی write آزموده شود، نه با حذف کلی NLU.
8. **Output token budgeting با مصرف واقعی یکی نیست.** `reservedOutputBudgetTokens` سهمیهٔ رزروشده است؛ مصرف واقعی باید از `providerOutputTokens` خوانده شود.

## محدودیت baseline واقعی در این checkout

اسکریپت `ai-cost-baseline.ts` برای استخراج اعداد به PostgreSQL و Prisma Client تولیدشده نیاز دارد. در محیط این checkout، `DATABASE_URL` تنظیم نیست، فایل `apps/api/.env` وجود ندارد، و تلاش قبلی برای دریافت Prisma `schema-engine` با خطای TLS متوقف شد. بنابراین در این ممیزی **هیچ عدد واقعی از کاربران یا provider جعل نشده** و هنوز نمی‌توان گفت بزرگ‌ترین هزینه در production کدام بخش است.

برای گرفتن baseline در محیط امنِ متصل به DB:

```bash
cd apps/api
npm run ai:baseline -- --days 30
```

این گزارش از رویدادهای ثبت‌شده می‌خواند و خودش provider را صدا نمی‌زند یا دادهٔ کاربر را تغییر نمی‌دهد. برای تفکیک دقیق‌تر، لازم است هم‌زمان چند نوبت representative از فارسی/انگلیسی، درخواست تک‌مرحله‌ای، clarification، و چندمرحله‌ای ابزار اجرا شوند؛ سپس رویدادهای همان `conversationTurnId`ها با operation، model، usageSource و هزینه مقایسه شوند.

## ترتیب ادامهٔ کار

1. ابتدا baseline ۳۰روزه و چند turn کنترل‌شده را از محیط دارای DB امن استخراج کنیم؛ exact coverage، مقدار NLU/structured، invocationهای conversation، هزینه و p50/p95 را گزارش کنیم.
2. اجرای unit/integration و bilingual conversation benchmark برای دو تغییر فعلی را کامل کنیم؛ tool order, IDs, approval, fa/en accuracy باید بدون افت معنادار بمانند.
3. state-aware history compression را طراحی کنیم: originalRequest/آخرین اصلاح/پاسخ clarification/verified IDs حفظ شوند؛ حالت‌های continuity بدون state فشرده نشوند.
4. اگر داده نشان داد هزینهٔ فهم مستقل بالاست، فقط مسیری را از NLU خارج کنیم که deterministic intent، title/time slots و نبود typo/hypothetical را با تست اثبات کند. NLU برای ambiguity/اصلاح‌ها حذف نشود؛ اکنون این فراخوانی از قبل conditional است.
5. بعداً caching provider prompt و tokenizer-specific segment attribution را جداگانه ارزیابی کنیم؛ exact بودن فقط برای شمارندهٔ provider ادعا شود.
6. هر تغییر با مقایسهٔ baseline و نسخهٔ بعدی در موارد یکسان ارزیابی شود؛ هدف‌های ۴۰–۶۰٪ کاهش input و ۵۰٪ کاهش تکرار تا پیش از این مقایسه فقط هدف‌اند، نه ادعای عملکرد.
