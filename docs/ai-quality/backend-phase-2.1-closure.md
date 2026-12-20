# گزارش بستن Phase 2.1 — کیفیت backend و پذیرش

**تاریخ اجرا:** ۱۶ دسامبر ۲۰۲۶ (UTC)  
**شاخه:** `arena/97639e94-nexora3` (`pr_open`)  
**دامنه:** اصلاح افزایشی backend؛ Phase 1/2 بازنویسی نشده و Phase 3 آغاز نشده است.

## خلاصه تصمیم

- بازپخش baseline مستقلِ چهار artifact: **37/40 PASS، 3 FAIL**؛ شکست‌ها در سه assertion مربوط به نفی/پرسش اول‌شخص فارسی در `agency-contrast.test.ts` بازتولید شدند.
- پس از اصلاح، همان چهار artifact: **40/40 PASS**.
- تست‌های focused واحد برای clause analysis و مرز اجرای tool: **46/46 PASS**.
- خطاهای شناخته‌شده‌ی TS6133 و TS2345 اصلاح موضعی شده‌اند، اما اجرای رسمی typecheck/build پیش از رسیدن به TypeScript به‌علت دسترسی‌نداشتن به Prisma schema engine متوقف شد.
- تست‌های stateful و مکالمه‌ای end-to-end اجرا نشدند؛ جداسازی یک DB آزمایشی disposable و worker/integrationهای ایزوله اثبات نشده است.

## تغییرات

1. `apps/api/src/modules/ai/user-utterance.ts`
   - `PERSIAN_NEGATED_DESIRE` اکنون صورت‌های clause-local مربوط به «لازم نیست»، «نیازی نیست»، «ضرورتی ندارد/نداره»، «قرار نیست» و «نباید» را در کنار صورت‌های منفی فعل می‌شناسد.
   - `PERSIAN_FIRST_PERSON_ACTION` در مسیر تحلیل استفاده می‌شود؛ پرسش/بیان اول‌شخص مانند «کارامو برای فردا زمان‌بندی کنم؟» به فرمان واگذارشده تبدیل نمی‌شود.
   - تحلیل clauseها همچنان موضعی است: بند منفی، بند مثبتِ جداگانه را خنثی نمی‌کند؛ نمونه «امروزمو نچین، ولی فردامو بچین» در تست مرز executor پوشش دارد.
2. `apps/api/src/modules/schedule/planner.ts`
   - نوع ورودی helper `countMinutes` به‌صورت دقیق به `Pick<PlannerExistingBlock, "startsAt" | "endsAt">` محدود شد؛ دیگر `taskId` غیرضروری مطالبه نمی‌شود.
3. تست‌های واحد افزوده‌شده در `ai-p1-utterance-contrastive.test.ts` و `ai-p1-tool-execution-boundary.test.ts`، شامل فراخوانی غیرمجاز proposal/commit در executor و اطمینان از عدم اثر جانبی.
4. چهار artifact اصلی در `apps/api/tests/acceptance/` نگه‌داری شدند؛ نسخه‌های `tests/unit` یا مسیرهای موجود دست‌کاری/overwrite نشدند.

بدون تغییر schema، قرارداد API، auth، approval، execution policy، idempotency، `expectedTaskVersion`، `verifyInternalActionResult`، scheduler یا provider.

## شواهد پذیرش و checksum

چهار فایل مستقل قبل و بعد از انتقال به مسیر جداگانه با فایل‌های پیوست مقایسه شدند؛ hashها مطابق‌اند و artifactها byte-for-byte حفظ شده‌اند.

| artifact | SHA-256 |
|---|---|
| `ai-p1-followup.test.ts` | `50c0b6fc779b84cd0a27e7529ab73066700bf089bc09ba9c9f993a43249d9ea7` |
| `ai-p1-fa-agency.test.ts` | `3deeb084f728b2f623d34ea457a10c5c47f6f79dd878607037687b9498850e6a` |
| `agency-contrast.test.ts` | `348292efa7fb81ad4bd0b0fdc69588f39a279db8c4d1ff1baa740fe4092423c3` |
| `replan-order.test.ts` | `ce65a956c0ffcafe8a19119fefe3c3f0960a0784667a465eeca395f9a88edf49` |

### بازتولید baseline

برای baseline، نسخه‌های دو فایل production اصلاح‌شده موقتاً از `HEAD` بازیابی شدند، چهار artifact مستقل با `SKIP_DB_MIGRATE=1` اجرا شدند و سپس فایل‌های working tree بلافاصله بازگردانده شدند. نتیجه: **3 failed / 37 passed از 40**. سه شکست دقیقاً دو مورد negation (`لازم نیست…` و `قرار نیست…`) و یک پرسش اول‌شخص (`…زمان‌بندی کنم؟`) بودند. هیچ تست یا assertion حذف یا skip نشد.

### پس از اصلاح

| اجرا | نتیجه | وضعیت |
|---|---:|---|
| چهار artifact مستقل در `tests/acceptance/` | 40/40 | **PASS** |
| `ai-p1-utterance-contrastive.test.ts` و `ai-p1-tool-execution-boundary.test.ts` | 46/46 | **PASS** |
| `git diff --check` | بدون whitespace error | **PASS** |

برای اجرای دو مجموعه Vitest فوق از `SKIP_DB_MIGRATE=1` استفاده شد؛ این‌ها تست‌های واحد/روتینگ و executor با dependencyهای mock هستند و ادعای تست DB یا persistence واقعی ندارند.

## وضعیت اسکریپت‌های رسمی

هر چهار دستور زیر اجرا شدند و همگی در مرحله‌ی `prisma generate`، پیش از اجرای TypeScript یا Vitest، متوقف شدند:

| دستور | وضعیت | مانع مشاهده‌شده |
|---|---|---|
| `npm run typecheck` | **BLOCKED** | دریافت `schema-engine.gz.sha256` از `https://binaries.prisma.sh/all_commits/d1b3f377ca835d73fd50954a5e22128b9ebdd6b8/debian-openssl-3.0.x/` با خطای TLS/network (`Client network socket disconnected before secure TLS connection was established`). |
| `npm run build` | **BLOCKED** | همان مانع `prisma generate`؛ کامپایل رسمی شروع نشد. |
| `npm run test:unit` | **BLOCKED** | همان مانع `prisma generate`؛ suite رسمی اجرا نشد. تست‌های focused مستقیم جداگانه PASS شدند. |
| `npm test` | **BLOCKED** | همان مانع `prisma generate`؛ Vitest کامل شروع نشد. |
| `npm run test:integration` | **NOT RUN** | پیش‌شرط کاربر: اثبات DB disposable و جداسازی worker/integrations. این اثبات موجود نیست؛ بنابراین اجرای stateful مجاز/قابل ادعا نیست. |

هیچ TLS verification، گارد تست، یا منبع Prisma تغییر داده نشد؛ engine باینری از منبع جایگزین دانلود/commit نشد. خطاهای TS6133 و TS2345 اصلاح شده‌اند، ولی رفع‌شدن آن‌ها با typecheck رسمی **هنوز تأیید نشده**.

## مکالمات و مسیرهای stateful

پیوست‌های مکالمه‌ی چندنوبتی فارسی/V6 به‌صورت replay turn-by-turn اجرا نشدند. برای این سناریوها باید مسیر واقعی chat، وضعیت ذخیره‌شده، ساعت ثابت Asia/Tehran، provider کنترل‌شده، تقویم داخلی و scope آزمایشی قابل راستی‌آزمایی باشد. در محیط فعلی DB آزمایشی و worker/integrations قابل اثبات در دسترس نبود؛ تزریق پیام‌های آینده یا شبیه‌سازی نتیجه به‌عنوان اجرای واقعی انجام نشد. **هر دو مسیر scripted replay و live conversation: NOT RUN**.

### ماتریس parity و شواهد

| سطح/مسیر | انتظار پذیرش | وضعیت | شاهد/مانع |
|---|---|---|---|
| تشخیص agency فارسی در clauseها | نفی/عدم ضرورت/نیت منفی و پرسش اول‌شخص مانع dispatch شوند؛ بند مثبت مستقل حفظ شود | **PASS** | 46 تست focused و 40 artifact مستقل؛ نتیجه در سطح تحلیل و executor mock. |
| مرز واقعی dispatch proposal/commit | درخواست provider بدون مجوز به executor اثر جانبی نداشته باشد | **PASS محدود** | `executeAiTool` و authorization واقعی اجرا شده؛ persistence و calendar write در این تست‌ها mock هستند. |
| planner و workload accounting | تخصیص/باقی‌مانده، زمان ثابت و demand reconciliation | **NOT RUN** | اصلاح نوع helper؛ اجرای کامل suite و ورودی‌های planner زیر typecheck رسمی تأیید نشده‌اند. |
| adapter parity | رفتار یکسان adapterها در مسیرهای schedule/calendar | **BLOCKED** | نیازمند DB/adapter واقعی disposable و اجرای integration. |
| مرز horizon و timezone/DST | بازه‌های ابتدا/انتها و روز محلی در timezoneهای آزمون | **BLOCKED** | اجرای رسمی تست‌ها و داده‌ی ساعت ثابتِ ایزوله فراهم/اثبات نشده است. |
| approval، stale state و تغییر workspace | تأیید وابسته به proposal/version/scope جاری بماند | **BLOCKED** | نیازمند persistence و fixtureهای ایزوله؛ هیچ تأیید یا مرزی تضعیف نشده است. |
| persistence و `verifyInternalActionResult` | فقط نتیجه‌ی ذخیره‌شده‌ی قابل راستی‌آزمایی اعلام شود | **BLOCKED** | DB ایزوله در دسترس/اثبات‌شده نیست. |
| trigger → worker E2E و schedule replan | trigger در DB آزمایشی تا worker، سرویس و نتیجه‌ی پایدار | **BLOCKED** | به DB و worker ایزوله نیاز دارد؛ صرف بررسی مسیر کد شاهد E2E نیست. |
| دو benchmark مکالمه‌ای پیوست | هر turn درخواست جدا، بدون آینده‌نگری؛ scripted از live جدا | **NOT RUN** | زیرساخت واقعی آزمایشی/کنترل‌شده اثبات نشده است. |

## ایزولاسیون و محدودیت داده

پیکربندی Vitest در نبود `TEST_DATABASE_URL` به `postgresql://postgres:postgres@localhost:5432/nexora_test?schema=public` پیش‌فرض می‌رود و global setup امکان اجرای migration و تست‌ها را دارد؛ نام `nexora_test` به‌تنهایی اثبات نمی‌کند که instance، user/workspace، worker یا integration disposable و ایزوله است. در این نوبت وجود چنین instance‌ای اثبات نشد؛ بنابراین migration، integration، calendar، notification، trigger یا stateful worker اجرا نشد و هیچ سرویس production/staging استفاده نشد.

## موانع باقیمانده و شروط Phase 3

تا رفع همه‌ی موارد زیر، معیار ورود به Phase 3 تأمین نشده است:

1. دسترسی رسمی و قابل‌اعتماد برای Prisma engine و اجرای موفق `npm run typecheck`, `npm run build`, `npm run test:unit`, `npm run test:integration` و `npm test`.
2. اثبات disposable بودن PostgreSQL، user/workspace و جداسازی worker/integrations پیش از migration یا هر تست stateful.
3. اجرای integrationهای واقعی workload accounting، adapter parity، horizon/timezone، approval/stale state، persistence، `verifyInternalActionResult` و trigger-worker.
4. replay هر دو benchmark پیوست، turn-by-turn با provider کنترل‌شده و گزارش جداگانه‌ی scripted/live؛ بدون قرار دادن turnهای آینده در context.
5. ثبت شواهد باقی‌مانده برای schedule replan و حفظ گاردهای approval، `idempotencyKey`، `expectedTaskVersion` و `verifyInternalActionResult` در مرزهای واقعی.

## بازگشت (rollback)

تغییرات production محدود به classifier فارسی و امضای type helper هستند. در صورت regression می‌توان همین دو فایل را از `HEAD` بازگرداند؛ artifactهای مستقل و تست‌های regression حفظ شوند تا شکست دوباره آشکار بماند. هیچ migration، schema، lockfile، engine، تنظیمات امنیتی یا داده‌ای ایجاد/تغییر نشده است. rollback نیز باید با اجرای مجدد مجموعه‌ی پذیرش و ثبت نتیجه همراه شود.

## نتیجه نهایی

**NO-GO — REMAINING BLOCKERS**

Phase 3 آغاز نشود تا موانع بخش‌های بالا با شواهد قابل بازتولید بسته شوند.
