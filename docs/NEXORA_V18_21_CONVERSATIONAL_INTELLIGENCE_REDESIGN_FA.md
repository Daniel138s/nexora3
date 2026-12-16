# NEXORA v18.21 — بازطراحی هسته هوش مکالمه‌ای

## هدف محصول

NEXORA نباید کاربر را مجبور کند دستورهای از پیش تعریف‌شده یا عبارت‌های خاص محصول را یاد بگیرد. کاربر باید بتواند فارسی یا انگلیسی محاوره‌ای، ناقص، دارای غلط تایپی، بدون فعل و در چند پیام صحبت کند؛ سیستم باید منظور را از متن و زمینه مکالمه بفهمد.

اصل طراحی:

**کاربر با زبان طبیعی صحبت می‌کند؛ NEXORA معنا را می‌فهمد؛ Backend فقط عملیات معتبر و مجاز را اجرا می‌کند.**

این بازطراحی فقط برای ساخت Task نیست. هسته مکالمه باید در آینده برای Task، Calendar، Goal، Planning، Project، Document، Routine، Focus و سایر ماژول‌ها مشترک باشد.

## ممیزی معماری v18.20

### بخش‌هایی که باید حفظ شوند

1. **AiGateway و Provider abstraction**
   - یک ورودی مرکزی برای فراخوانی مدل‌ها
   - کنترل بودجه، مصرف، concurrency، circuit breaker و failover
   - ثبت usage بدون ذخیره prompt و completion حساس

2. **Tool Registry و Zod validation**
   - مدل فقط ابزارهای ثبت‌شده را می‌بیند.
   - آرگومان هر ابزار سمت سرور اعتبارسنجی می‌شود.
   - شناسه‌های کاربر و Workspace توسط Backend تعیین و کنترل می‌شوند.

3. **Approval و Pending Action**
   - هیچ write tool نباید صرفاً با ادعای مدل اجرا شود.
   - عملیات تغییردهنده داده باید در مسیر تأیید کاربر بماند.
   - نتیجه موفق فقط پس از اجرای واقعی و تأیید دیتابیس اعلام شود.

4. **Persistent Dialogue State**
   - وضعیت مکالمه، سؤال آخر، فیلدهای ناقص، شناسه‌های تأییدشده و عملیات معلق ارزشمند هستند.
   - این لایه باید توسعه یابد، نه حذف شود.

5. **Deterministic date/time and business validation**
   - تبدیل تاریخ محلی، timezone، کنترل تداخل، ظرفیت، ownership، permission و transaction نباید به LLM واگذار شوند.

### هم‌پوشانی‌ها و پیچیدگی‌های غیرضروری

در نسخه فعلی چند ماژول تا حدی تصمیم مشابه می‌گیرند:

| ماژول | نقش فعلی | مسئله معماری |
|---|---|---|
| `dialogue-intelligence.ts` | تشخیص greeting، correction، short reply و continuation | بخشی از intent را هم حدس می‌زند |
| `semantic-intent.ts` | تشخیص domain/action/operation با phrase scoring | بعضی تصمیم‌های route را دوباره انجام می‌دهد |
| `chat-context-router.ts` | انتخاب route و tool schema | در عمل دروازه اصلی دسترسی مدل به ابزارهاست |
| `chat-action-planner.ts` | استخراج title، date و time با parser | با قواعد تشخیص title در Router و Semantic Intent هم‌پوشانی دارد |
| `CHAT_SYSTEM` و `AGENT_SYSTEM` | دستورهای رفتاری و انتخاب ابزار | بعضی سیاست‌ها در چند prompt تکرار شده‌اند |

این ماژول‌ها ذاتاً بی‌مصرف نیستند؛ مشکل این است که چند لایه مستقل، بر اساس فهرست‌های واژگانی متفاوت، درباره یک پیام تصمیم می‌گیرند. در نتیجه ممکن است مدل معنای درست را بفهمد، اما Router ابزار لازم را اصلاً در اختیارش قرار ندهد.

### چیزهایی که نباید انجام دهیم

- جایگزین کردن همه Regexها با LLM
- ارسال تمام ابزارها و تمام Workspace به مدل در هر پیام
- اعتماد به شناسه یا تاریخ تولیدشده توسط مدل
- اجرای خودکار عملیات مبهم
- پرسیدن دوباره اطلاعاتی که در مکالمه موجود است
- ذخیره بی‌قیدوشرط برداشت مدل به‌عنوان حقیقت پایدار کاربر

Regex برای نرمال‌سازی، تشخیص قالب دقیق، استخراج قطعی تاریخ/ساعت و کنترل‌های ایمنی مفید است؛ اما نباید تنها مرجع فهم معنا یا تنها gate انتخاب ابزار باشد.

## جریان هدف مکالمه

```mermaid
flowchart TD
    A[پیام طبیعی کاربر] --> B[نرمال‌سازی بدون تغییر متن خام]
    B --> C[بازیابی تاریخچه مرتبط و Dialogue State]
    C --> D{Fast path مطمئن است؟}
    D -- بله --> E[استخراج قطعی تاریخ، زمان و slotهای واضح]
    D -- خیر --> F[Conversational Understanding مدل‌محور]
    F --> G[Evidence و Confidence Validation]
    E --> H[Action Plan]
    G --> H
    H --> I{درخواست write صریح و مجاز است؟}
    I -- خیر --> J[پاسخ طبیعی یا یک سؤال روشن‌کننده]
    I -- بله --> K[انتخاب محدود Toolها]
    K --> L[Backend Validation و Approval]
    L --> M[Execution و Read-back Verification]
    M --> N[پاسخ طبیعی بر اساس نتیجه واقعی]
```

## معماری هدف

1. **Input Normalization**
   - نرمال‌سازی ZWNJ، حروف عربی/فارسی و ارقام
   - حفظ متن خام برای evidence و audit
   - بدون اصلاح تهاجمی یا تغییر معنای متن

2. **Conversation Context Assembly**
   - انتخاب تاریخچه مرتبط، نه ارسال کورکورانه کل مکالمه
   - تشخیص topic switch
   - بازیابی Dialogue State و عملیات معلق
   - اولویت دادن به آخرین اصلاح کاربر

3. **Conversational Understanding**
   - تشخیص نوع مکالمه: گفت‌وگو، سؤال، درخواست، اصلاح، پاسخ به سؤال یا ادامه
   - تشخیص domain و action
   - استخراج entity و slot
   - تشخیص غلط تایپی و عبارت محاوره‌ای، با یک typo-tolerant action cue سبک برای فعال‌کردن فهم مدل‌محور
   - اتصال عبارت‌های ناقص به مرجع درست در تاریخچه
   - تعیین confidence و explicitness

4. **Grounded Slot Reconciliation**
   - هر slot باید source/evidence داشته باشد.
   - آخرین اصلاح صریح کاربر بر مقدار قبلی مقدم است.
   - مقدار بدون evidence نباید برای write استفاده شود.
   - مدل نباید ID دیتابیس تولید کند.

5. **Action Planning**
   - تبدیل معنای درخواست به یک action plan مستقل از عبارت دقیق کاربر
   - تشخیص چندمرحله‌ای بودن درخواست
   - تشخیص وابستگی Task و Calendar
   - تفکیک پیشنهاد، پیش‌نویس و عملیات قابل اجرا

6. **Tool Retrieval & Selection**
   - انتخاب schemaهای مرتبط بر اساس domain/action
   - ابزارهای write فقط برای intent صریح و confidence مناسب
   - read tools و write tools با سیاست متفاوت
   - در حالت نامطمئن، سؤال روشن‌کننده به‌جای write

7. **Policy & Backend Validation**
   - Zod validation، ownership، workspace access، permission، quota و conflict checks
   - عملیات حساس نیازمند تأیید
   - idempotency و transaction برای جلوگیری از duplicate

8. **Execution & Verification**
   - اجرای ابزار
   - خواندن نتیجه واقعی
   - بررسی اثر ثبت‌شده
   - عدم ادعای موفقیت برای pending/failed/rejected action

9. **Natural Response Composition**
   - پاسخ کوتاه، طبیعی و متناسب با لحن کاربر
   - بیان فقط سؤال ضروری
   - توضیح روشن درباره آماده‌بودن یا اجرای واقعی عملیات

## تغییرات پیاده‌سازی‌شده در v18.21

### 1. Model-assisted Conversation Understanding

ماژول جدید `conversation-understanding.ts` اضافه شد.

این ماژول فقط وقتی اجرا می‌شود که fast path مطمئن نباشد؛ مانند:
- اصلاح پیام قبلی
- پاسخ کوتاه به سؤال باز
- عبارت زمان‌دار بدون فعل
- فعل اجرایی دارای غلط تایپی که fast router آن را نشناخته است
- slot دارای cue که parser قطعی نتوانسته استخراج کند

برای مکالمه عادی و درخواست‌های واضح، فراخوانی اضافی انجام نمی‌شود.

### 2. Evidence-grounded extraction

خروجی ساختاریافته مدل شامل intent، domain، action، confidence، explicitness و slotهای احتمالی است.

برای هر slot غیرخالی، مدل باید evidence را عیناً از پیام کاربر برگرداند. Backend evidence را با متن واقعی user turns تطبیق می‌دهد و slot بدون evidence را حذف می‌کند.

مدل حق تولید taskId، blockId، workspaceId یا approval را ندارد.

### 3. Confidence and explicitness gate

تشخیص معنایی به‌تنهایی مجوز write نیست.

- confidence ناکافی: مسیر deterministic ادامه می‌یابد.
- درخواست مبهم یا صرفاً implied: ابزار write باز نمی‌شود.
- درخواست write صریح و دارای confidence کافی: فقط ابزارهای مرتبط در اختیار مدل قرار می‌گیرند.
- تأیید نهایی همچنان در کنترل Backend و Action Center باقی می‌ماند.

### 4. Narrow tool mapping

از روی domain/action مدل، فقط ابزارهای مرتبط انتخاب می‌شوند؛ برای نمونه:
- Task create → `create_task`
- Calendar write مستقل → `get_my_work_calendar` و `commit_schedule`
- Task update/delete → lookup مناسب و ابزار mutation متناظر
- Goal plan → `list_goals` و `propose_goal_plan`
- Workload planning → ابزارهای My Work و Planning

شناسه‌ها و آرگومان نهایی همچنان توسط schema و Backend اعتبارسنجی می‌شوند.

### 5. Persian conversational recovery

- `به اسم` و `اسمش` به الگوهای استخراج عنوان تسک اضافه شدند.
- اصلاح کوتاه با «نه، فیزیک ۴» به‌عنوان correction شناخته می‌شود.
- عنوانی که از action تأییدشده آمده باشد در Dialogue State با منبع `verified_action` ثبت می‌شود.
- اصلاح عنوان یک pending create_task، همان action را به‌روزرسانی می‌کند؛ action تکراری ساخته نمی‌شود و زمان‌بندی قبلی حفظ می‌شود.

### 6. Token-cost policy

- فراخوانی NLU برای تمام پیام‌ها اجرا نمی‌شود.
- تبدیل زمان گفتاری فقط با evidence صریح و confidence مناسب پذیرفته می‌شود؛ Backend همچنان تاریخ، timezone و اعتبار بازه را تعیین و بررسی می‌کند.
- تاریخچه به ۶ پیام کاربر و ۱۰ پیام اخیر محدود و خلاصه می‌شود.
- خروجی NLU سقف ۴۲۰ توکن دارد.
- ابزارهای غیرمرتبط به مدل ارسال نمی‌شوند.
- فراخوانی NLU از AiGateway عبور می‌کند تا usage و هزینه ثبت شوند.

## مواردی که عمداً به فاز بعد موکول شده‌اند

1. جایگزینی تدریجی تمام تصمیم‌های phrase-based با candidate retrieval مدل‌محور
2. canonical slot store با provenance، confidence، timestamp و correction lineage برای همه domainها
3. NLU benchmark واقعی ۳۰۰ تا ۵۰۰ سناریویی فارسی/انگلیسی
4. ارزیابی مدل در حالت shadow و مقایسه خروجی با fast router
5. Tool catalog retrieval پیشرفته برای تعداد زیاد ابزارها
6. اصلاحات معنایی در pending action برای تمام انواع ابزار، نه فقط عنوان Task
7. بررسی دقیق warning هم‌زمانی PostgreSQL Client در تست‌های Integration

## معیارهای پذیرش

| معیار | تعریف |
|---|---|
| Intent accuracy | تشخیص درست گفت‌وگو، سؤال، insight، planning و write |
| Slot accuracy | استخراج عنوان، تاریخ، ساعت، target و reference |
| Context resolution | اتصال درست پاسخ کوتاه به سؤال/درخواست قبلی |
| Correction accuracy | اعمال آخرین اصلاح بدون از دست دادن slotهای دیگر |
| Tool precision | ابزار مرتبط انتخاب شود و ابزار نامرتبط افشا نشود |
| False write rate | هیچ write برای intent مبهم یا صرفاً implied آماده نشود |
| Execution success | نتیجه با دیتابیس و read-back تأیید شود |
| Clarification quality | فقط سؤال ضروری، بدون تکرار اطلاعات موجود |
| Cost per successful action | هزینه واقعی برای هر عملیات موفق ثبت و مقایسه شود |

## دستورهای تست پیشنهادی

از مسیر `apps/api`:

```powershell
npx prisma generate
npx vitest run tests/unit/conversation-understanding.test.ts tests/unit/chat-action-planner.test.ts tests/unit/dialogue-intelligence.test.ts tests/unit/dialogue-state.test.ts
npx vitest run tests/integration/ai.test.ts
npm run typecheck
npm run build
npm audit
npx vitest run
```

**وضعیت اعتبارسنجی:** این نسخه باید در محیط محلی با Node سازگار و `.env` معتبر اجرا شود. تا پیش از دریافت خروجی واقعی، Full Regression یا Production Verification موفق اعلام نمی‌شود.
