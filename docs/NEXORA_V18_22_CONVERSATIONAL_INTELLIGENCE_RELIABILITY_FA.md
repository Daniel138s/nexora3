# NEXORA v18.22 — تکمیل معماری Conversational Intelligence

## جایگاه این مرحله

v18.21 هسته اولیه فهم مکالمه را اضافه کرد. v18.22 قابلیت اعتماد این هسته را در ادامه مکالمه، حفظ slotها و جلوگیری از عملیات ناخواسته تقویت می‌کند.

این مرحله هنوز جایگزینی کامل تمام Routerهای phrase-based نیست؛ بلکه یک لایه معنایی مدل‌محور را به‌صورت کنترل‌شده به مسیر موجود متصل می‌کند و خطاهای state و precedence را می‌بندد.

## معماری عملیاتی

```mermaid
flowchart TD
    A[پیام جدید] --> B[Normalize + Build Dialogue Frame]
    B --> C[Load Persisted Dialogue State]
    C --> D{Fast path واقعاً کامل است؟}
    D -- بله --> E[Deterministic parsing]
    D -- خیر --> F[Structured Conversation Understanding]
    F --> G[Evidence validation]
    E --> H[Slot reconciliation]
    G --> H
    H --> I[Central Conversation Router]
    I --> J{Write صریح و grounded است؟}
    J -- خیر --> K[پاسخ طبیعی یا clarification]
    J -- بله --> L[انتخاب ابزارهای محدود]
    L --> M[Backend validation + approval]
    M --> N[Execution + read-back]
    N --> O[پاسخ بر اساس نتیجه واقعی]
```

## 1. Adaptive Understanding Policy

`shouldUseConversationUnderstanding` اکنون یک سیاست adaptive است:

- greeting: بدون NLU ساختاریافته
- مکالمه عادی بدون سیگنال workspace/planning: بدون NLU ساختاریافته
- درخواست روشن و با اطمینان بالا که parser قطعی اطلاعات لازم را دارد: fast path
- عبارت ناقص یا بدون فعل با نشانه‌های زمان/دامنه: NLU
- غلط تایپی در فعل اجرایی: NLU
- correction و ادامه مکالمه فعال: NLU
- پاسخ day-part: fast path فقط وقتی عنوان، تاریخ و بازه اولیه در state موجود باشند؛ در غیر این صورت NLU برای بازیابی Context

این سیاست از یک طرف از Regex-only routing فاصله می‌گیرد و از طرف دیگر برای هر پیام عادی هزینه فراخوانی مدل ایجاد نمی‌کند.

## 2. Slot Persistence و Precedence

`completeChat` خروجی معتبر Conversation Understanding را از مسیر اجرا به لایه نهایی state منتقل می‌کند.

`deriveDialogueState`:
1. ابتدا slotهای قبلی را در صورت ادامه معتبر نگه می‌دارد.
2. slotهای قابل استخراج قطعی را به‌روزرسانی می‌کند.
3. slotهای مدل را فقط با evidence واقعی user message می‌پذیرد.
4. evidence پیام جاری می‌تواند مقدار قبلی همان slot را اصلاح کند.
5. evidence پیام قدیمی فقط می‌تواند slot خالی را پر کند.
6. شناسه‌های واقعی فقط از نتیجه action تأییدشده یا Backend وارد entities می‌شوند.

این ترتیب مانع می‌شود پاسخ کوتاه «بعدازظهر» عنوان تسک را پاک کند یا یک عنوان قدیمی اصلاح جدید را بازنویسی کند.

## 3. Evidence Integrity

Parser خروجی مدل، evidence را در یک پیام واحد از نقش user جست‌وجو می‌کند؛ نه در رشته‌ای که از اتصال چند پیام ساخته شده است.

نمونه:
- پیام اول: «از ساعت ۶ تا ۸»
- پیام دوم: «بعدازظهر»

دو evidence جدا پذیرفته می‌شوند؛ اما evidence ساختگی «۶ تا ۸ بعدازظهر» به‌عنوان span واحد پذیرفته نمی‌شود.

تبدیل به ۱۸:۰۰ تا ۲۰:۰۰ باید از ترکیب slotهای معتبر و منطق قطعی زمان انجام شود.

## 4. Correction Semantics

در correction:
- آخرین پیام کاربر منبع اصلی مقدار جدید است.
- اگر evidence مقدار جدید در پیام جاری وجود نداشته باشد، مقدار قبلی به‌عنوان مقدار اصلاح‌شده انتخاب نمی‌شود.
- سایر slotهای قبلی حفظ می‌شوند.
- اگر اصلاح قابل‌اعتماد استخراج نشود، یک سؤال روشن‌کننده پرسیده می‌شود.

## 5. Central Router و Write Safety

`conversation-router.ts` یک نقطه تصمیم واحد برای route، semantic frame و tool candidateها فراهم می‌کند. این ماژول candidateهای deterministic و مدل‌محور را ادغام می‌کند تا `chat.service` مجبور نباشد چند نتیجه متناقض را جداگانه ترکیب کند.

فهم معنایی و مجوز اجرا دو مسئله مستقل هستند.

- مدل می‌تواند intent را تشخیص دهد.
- Backend باید explicitness، confidence، evidence و permission را کنترل کند.
- اگر مدل عملیات write را inferred، ambiguous، hypothetical یا read-only اعلام کند، حتی اگر Router قطعی ابزار write پیشنهاد کرده باشد، ابزارهای write برای آن turn بسته می‌شوند.
- پیشنهادهای برنامه‌ریزی مانند `propose_schedule` و `propose_reschedule` از عملیات تغییر واقعی جدا هستند و به‌عنوان proposal قابل استفاده می‌مانند.
- Approval، ownership، workspace access، Zod validation، transaction و idempotency همچنان در Backend باقی می‌مانند.

## 6. Token Cost

- NLU برای greeting و مکالمه عادی اجرا نمی‌شود.
- درخواست‌های واضح و کامل در fast path می‌مانند.
- فقط پیام‌های غیر canonical، اصلاحی، ناقص یا دارای Context حل‌نشده به NLU می‌روند.
- تاریخچه NLU محدود است.
- خروجی structured محدود به ۴۲۰ توکن است.
- ابزارهای نامرتبط به مدل ارسال نمی‌شوند.

در مرحله بعد باید `cost per successful action` و `understanding escalation rate` از usage واقعی استخراج شوند؛ در این نسخه ادعای کاهش عددی هزینه مطرح نمی‌شود.

## 7. پوشش فعلی و شکاف‌های باقی‌مانده

### پوشش فعلی
- فارسی و انگلیسی محاوره‌ای در NLU
- پاسخ کوتاه و correction
- title/date/time slots
- evidence grounding
- route/domain/action/operation
- ابزارهای محدود و approval-gated
- state persistence در clarification chain

### شکاف‌های بعدی
1. benchmark واقعی ۳۰۰ تا ۵۰۰ سناریویی با ارزیابی LLM و human review
2. shadow evaluation برای مقایسه deterministic router و NLU
3. canonical slot store با provenance کامل و تاریخچه اصلاحات
4. پشتیبانی دقیق‌تر از intentهای implicit و multi-intent
5. یکپارچه‌سازی کامل candidate retrieval با تمام ابزارها
6. سنجش کیفیت در مکالمات طولانی، topic switch و چند action هم‌زمان
7. بررسی دقیق token cost و latency بر اساس provider/model واقعی

## معیارهای پذیرش مرحله

- عنوان اولیه پس از چند clarification از دست نرود.
- correction فقط slot مربوطه را تغییر دهد.
- evidence ترکیبی بین پیام‌ها پذیرفته نشود.
- write inferred/ambiguous از هیچ مسیر Router به ابزار نرسد.
- عملیات مبهم بدون approval اجرا نشود.
- نتیجه موفق فقط پس از read-back واقعی اعلام شود.
- مسیرهای واضح همچنان fast path داشته باشند.
