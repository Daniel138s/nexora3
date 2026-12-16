# NEXORA v18.9 — Phase 2B: Persistent Dialogue Intelligence

## هدف

تاریخچهٔ مکالمه و وضعیت عملیاتی مکالمه دو مفهوم متفاوت‌اند. NEXORA پیش از این پیام‌ها را در PostgreSQL نگه می‌داشت و یک تحلیل‌گر سبک برای تشخیص پیوستگی گفتگو داشت؛ اما وضعیت ساختاریافتهٔ درخواست، فیلدهای جمع‌آوری‌شده، سؤال باز، عملیات منتظر تأیید و محدودهٔ Workspace به‌صورت مستقل و پایدار ذخیره نمی‌شد.

این فاز یک لایهٔ وضعیت نسخه‌دار اضافه می‌کند و آن را در مسیر واقعی Chat به کار می‌گیرد. پیاده‌سازی موجود تاریخچهٔ مکالمات و قرارداد HTTP را جایگزین نمی‌کند.

## معماری پیاده‌سازی‌شده

```text
HTTP Chat Request
      |
      v
Conversation Ownership + Workspace Membership
      |
      v
PostgreSQL Conversation Lease (15 min, renewable on each state write)
      |
      v
Load Recent Messages + AiDialogueState + Pending Action References
      |
      v
State-aware History Reconstruction
      |
      v
Intent / Context Router + AI Gateway + Existing Tool Permission Layer
      |
      v
Tool Validation / Approval Workflow
      |
      v
Derive Final Dialogue State
      |
      v
Atomic Commit: Assistant Message + Dialogue State Revision + Conversation Timestamp
```

## مدل داده

جدول جدید `AiDialogueState` به‌ازای هر مکالمه حداکثر یک ردیف دارد:

- `conversationId`: کلید اصلی و رابطهٔ یک‌به‌یک با `AiConversation`؛ حذف مکالمه وضعیت را نیز با Cascade حذف می‌کند.
- `schemaVersion`: نسخهٔ ساختار JSON؛ نسخه‌های ناشناخته نادیده گرفته می‌شوند و مسیر قدیمی تاریخچه همچنان کار می‌کند.
- `revision`: شمارندهٔ افزایشی برای هر ذخیرهٔ موفق وضعیت.
- `state`: دادهٔ ساختاریافتهٔ مکالمه در JSONB.
- `expiresAt`: پایان اعتبار منطقی وضعیت.
- `leaseToken` و `leaseExpiresAt`: قفل کوتاه‌مدت بین Replicaها برای جلوگیری از پردازش هم‌زمان یک مکالمه.
- `createdAt` و `updatedAt`: زمان‌های ممیزی.

### فیلدهای وضعیت

- `status`: یکی از `idle`, `processing`, `collecting`, `ready_for_execution`, `awaiting_approval`, `needs_retry`, `completed`, `cancelled`, `expired`.
- `intent`: مسیر، دامنه، عمل، نوع عملیات، confidence و متن درخواست اصلی.
- `entities`: Workspace و شناسه‌های Entity فقط وقتی از آرگومان Action یا نتیجهٔ تأییدشدهٔ اجرای Action به دست آمده باشند؛ شناسهٔ Task ساخته‌شده پس از تأیید نیز برای ارجاع‌های بعدی حفظ می‌شود.
- `slots`: فیلدهای جمع‌آوری‌شده مانند عنوان، موعد، زمان شروع/پایان، timezone و محدودهٔ Workspace همراه با منبع و confidence.
- `missingSlots`: فیلدهای ضروری که هنوز مشخص نشده‌اند.
- `collectedAnswers`: پاسخ‌های کوتاه کاربر به سؤال‌های رفع ابهام، با نام Slot و زمان ثبت.
- `pendingOperation`: شناسه و ابزار Action موجود در چرخهٔ تأیید؛ آرگومان کامل Action در این State کپی نمی‌شود.
- `lastQuestion`: آخرین سؤال روشن‌کننده و Slot مورد انتظار.
- `lastUserMessage`, `lastAssistantMessage`, `turnCount`, `updatedAt`, `expiresAt`.

## چرخهٔ وضعیت

1. پس از احراز مالکیت مکالمه و عضویت در Workspace، یک Lease اتمیک ۱۵ دقیقه‌ای گرفته می‌شود.
2. پیام کاربر طبق رفتار قبلی پیش از تماس Provider در دیتابیس ذخیره می‌شود.
3. State قبلی بارگذاری و اعتبارسنجی می‌شود؛ اگر State فعال باشد و پیام ادامهٔ همان درخواست باشد، درخواست اصلی و سؤال قبلی برای Router و Model History بازسازی می‌شوند.
4. وضعیت `processing` پیش از تماس Provider ذخیره می‌شود؛ در نتیجه درخواست اصلی در صورت Restart یا شکست Provider باقی می‌ماند.
5. پس از پاسخ، وضعیت نهایی محاسبه می‌شود.
6. ذخیرهٔ پیام دستیار، افزایش Revision و به‌روزرسانی زمان مکالمه در یک تراکنش انجام می‌شوند.
7. در صورت شکست Provider، State به `needs_retry` تغییر می‌کند؛ متن خطا یا محتوای حساس در لاگ ثبت نمی‌شود.
8. Lease در `finally` آزاد می‌شود. در صورت Crash، پس از پایان TTL امکان تصاحب مجدد وجود دارد.

## سیاست‌های امنیتی و جداسازی

- State فقط پس از `getOwnedConversation(userId, conversationId, workspaceId)` بارگذاری می‌شود.
- State کلید خارجی به Conversation دارد؛ بنابراین حذف کاربر، Workspace یا Conversation از مسیر Cascade موجود پیروی می‌کند.
- Workspace ID و Scope در State فقط برای پیوستگی‌اند و مجوز محسوب نمی‌شوند.
- شناسه‌های Entity فقط از آرگومان‌های Action ذخیره‌شده در Backend استخراج می‌شوند؛ مدل اجازه ندارد با State مجوز بسازد.
- هر Tool همچنان باید مالکیت و مجوز را مستقلاً بررسی کند.
- پیام دارای موضوع مستقل، State قبلی را به Model History تزریق نمی‌کند.
- JSON ذخیره‌شده قبل از استفاده اعتبارسنجی می‌شود؛ Payload خراب به تاریخچهٔ پیام‌ها fallback می‌کند. نسخهٔ ستونی ناشناخته با HTTP 409 رد می‌شود و ذخیرهٔ نسخهٔ قدیمی روی State جدید مجاز نیست.
- State ناقص/در حال پردازش در ۲۴ ساعت منقضی می‌شود؛ State تکمیل‌شده ۷ روز برای ارجاع‌های بعدی (مثل «همان تسک را جابه‌جا کن») قابل استفاده است؛ State خنثی نیز ۷ روز اعتبار منطقی دارد؛ پاک‌سازی فیزیکی ۳۰ روز پس از انقضا انجام می‌شود.
- Action منتظر تأیید، از زمان انقضای خود Action پیروی می‌کند.

## هم‌زمانی

Lease در دیتابیس و با `updateMany` شرطی گرفته می‌شود؛ بنابراین API Replicaهای مختلف برای یک مکالمه نمی‌توانند هم‌زمان وارد مسیر پردازش شوند. درخواست دوم در زمان Lease فعال، خطای HTTP 409 با کد `AI_CONVERSATION_BUSY` دریافت می‌کند. ذخیرهٔ State فقط با همان Lease Token انجام می‌شود؛ از دست رفتن Lease با `AI_CONVERSATION_LEASE_LOST` رد می‌شود.

Lease یک تراکنش دیتابیس را در طول تماس مدل باز نگه نمی‌دارد. TTL پانزده دقیقه‌ای از سقف پنج Round مدل با Timeout حداکثر ۱۲۰ ثانیه بزرگ‌تر انتخاب شده است. این Lease Heartbeat مستقل ندارد؛ اگر در آینده تعداد Round یا Timeout افزایش یابد باید TTL و سیاست تمدید دوباره ارزیابی شود.

## سازگاری API

هیچ Endpoint یا شکل Request/Response تغییر نکرده است. مسیر قدیمی `{ messages: [...] }` برای سازگاری باقی مانده و مانند قبل State پایدار ایجاد نمی‌کند؛ کلاینت جدید باید از `{ conversationId, message }` استفاده کند.

## Migration

Migration جدید:

`apps/api/prisma/migrations/20261206100000_persistent_ai_dialogue_state/migration.sql`

هیچ جدول یا دادهٔ قبلی حذف یا بازنویسی نمی‌شود. برای محیط توسعه:

```bash
cd apps/api
npx prisma generate
npx prisma migrate dev
```

برای Production:

```bash
cd apps/api
npx prisma migrate deploy
npx prisma generate
```

بعد از Deploy باید API و Scheduler با همین نسخه اجرا شوند. Scheduler وضعیت‌هایی را که بیش از ۳۰ روز از انقضایشان گذشته و Lease فعالی ندارند پاک‌سازی می‌کند.

## تست‌های اضافه‌شده

### Unit

- ایجاد State اولیه برای درخواست ساخت Task.
- حفظ درخواست اصلی در مکالمهٔ چندمرحله‌ای فارسی.
- ثبت عنوان به‌عنوان پاسخ Slot.
- نگهداری Action ID در حالت انتظار تأیید.
- بازسازی درخواست و سؤال قبلی پس از کوتاه شدن History.
- عدم تزریق State قدیمی به موضوع مستقل.
- رد State منقضی یا نسخهٔ ناشناخته.

### Integration

- ذخیره و بازیابی State بین دو درخواست HTTP واقعی.
- تکمیل عنوان Task و ساخت Action منتظر تأیید.
- جلوگیری از پردازش هم‌زمان یک مکالمه با Lease دیتابیس.
- عدم دسترسی کاربر دیگر به Conversation.
- Cascade حذف State با حذف Conversation.

## وضعیت راستی‌آزمایی این بسته

این تغییرات در سورس و Migration اعمال شده‌اند. محیط اجرای فعلی Node `22.16.0` است، درحالی‌که Repository حداقل `22.22.2` می‌خواهد. وابستگی‌های npm نیز در Cache محلی موجود نیستند؛ `npm ci --offline` به‌علت نبود بستهٔ `zod@4.6.7` متوقف شد. بنابراین در این محیط، Prisma Generate، Typecheck کامل، Vitest، PostgreSQL Integration و Build قابل اجرا نبودند. این تست‌ها Passed اعلام نمی‌شوند و باید روی محیط Node پشتیبانی‌شده پس از نصب وابستگی‌ها اجرا شوند.

## محدودیت‌های باقی‌مانده

- State فقط برای Chat مبتنی بر Conversation پایدار فعال است؛ درخواست سازگاری قدیمی `messages` از مسیر بدون ذخیره‌سازی عبور می‌کند.
- استخراج Slot فعلاً قطعی و محافظه‌کار است و تمام انواع تاریخ طبیعی، روزهای هفته، مدت‌زمان و موجودیت‌ها را پوشش نمی‌دهد؛ در موارد مبهم مدل باید سؤال کند.
- State یک خلاصهٔ عملیاتی است، نه حافظهٔ بلندمدت و نه منبع مجوز. برای Action اجراشده، شناسهٔ Entity از نتیجهٔ ثبت‌شدهٔ Backend استخراج می‌شود و Tool همچنان مجوز را دوباره بررسی می‌کند.
- Lease در این نسخه Heartbeat ندارد و باید با Timeoutهای آینده دوباره سنجیده شود.
- این فاز به‌تنهایی تکمیل Versioned Action Lifecycle، External Calendar Reconciliation یا Production Readiness را اثبات نمی‌کند.
