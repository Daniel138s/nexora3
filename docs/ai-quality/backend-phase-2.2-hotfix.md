# NEXORA — Phase 2.2 Hotfix (Stage A) و Conversation Intelligence V2 — Slice 1 (Stage B)

> این گزارش فقط نتایج **اجراشده** را ثبت می‌کند. هر جا اجرا نشده، صریحاً «اجرا نشد / NOT RUN» علامت‌گذاری شده است. هیچ ادعایی دربارهٔ کیفیت مدل زنده مطرح نمی‌شود؛ هیچ فراخوانی زندهٔ provider انجام نشده است.

## 0. Baseline

| مورد | مقدار |
| --- | --- |
| Branch | `arena/7a354ff8-nexora3` |
| HEAD در شروع این کار | `c2cf371` — `fix(schedule): one dependency contract for generated proposals` |
| مرجع اعلام‌شده در اسپک | `c2cf3718543412087f4fd43aa74c47adab3289a6` (روی آن reset نشد؛ فقط مبنا) |
| وضعیت worktree در شروع | clean (`git status --short` خالی) |
| Base قبلیِ شاخه | `7fc40ba` (main) |

شاخهٔ کاری از قبل محلی نبود؛ ابتدا `git fetch origin arena/7a354ff8-nexora3` و `git reset --mixed FETCH_HEAD` انجام شد تا worktree دقیقاً روی `c2cf371` باشد (بدون reset --hard و بدون حذف کار کاربر). سپس همهٔ تغییرها روی همین شاخه و به‌صورت commit مستقل برای Stage A ثبت شد.

وضعیت سبز مبنا (که حفظ شد): **123 فایل / 1861 تست**، typecheck سبز، build سبز، semantic benchmark ۳۰/۳۰.

---

## A. Phase 2.2 — بستن نقص‌های هدفمند

### A.1 خلاصهٔ تغییرهای واقعی

| # | فایل | تغییر |
| --- | --- | --- |
| ۱ | `apps/api/src/modules/ai/chat/schedule-start-window.ts` | بازنویسی استخراج «شروعِ صریح»: نرمال‌سازی مشترک (`normalizeDialogueText`)، حل فقط از بندِ مجاز، اعتبارسنجی سخت‌گیرانهٔ تاریخ میلادی (round-trip)، تفکیک «بدون تاریخ / معتبر / نامعتبر / پشتیبانی‌نشده / خارج از افق / گذشته / مبهم»، و API سه‌حالتهٔ `resolveScheduleStart(): number \| null \| 'clarify'`. امضای قدیمی `extractScheduleStartAfterDays` حفظ شد. |
| ۲ | `apps/api/src/modules/ai/user-utterance.ts` | استخراج یک پاسِ طبقه‌بندی بند (`classifyClause`) و اکسپورت `classifyUtteranceClauses()` تا تحلیل اثر و حل دامنهٔ تاریخ هرگز از هم جدا نشوند. |
| ۳ | `apps/api/src/modules/ai/chat/chat.core.ts` | (الف) `propose_schedule` فقط از دامنهٔ مجاز تغذیه می‌شود، آرگومان تاریخِ مدل حذف می‌شود (`startAfterDays` مدل هرگز اعمال نمی‌شود)؛ (ب) گاردِ قطعی قبل از مدل/ابزار: اگر دامنه نیاز به توضیح دارد، همان‌جا در زبان کاربر یک سؤال کوتاه برگردانده می‌شود و هیچ ابزاری اجرا نمی‌شود. |
| ۴ | `apps/api/src/modules/schedule/planner.ts` | پنجرهٔ روزها با کران پایینِ درخواستی همراستا شد: روزهای پیش از «اولین روز درخواستی» از پنجرهٔ گزارش‌شده حذف می‌شوند (بدون کوتاه‌کردن یا جابه‌جایی کار). |
| ۵ | `apps/api/src/modules/schedule/schedule-replan.service.ts` | رفع misuse اثبات‌شده در تراکنش: سه نقطه که چند کوئری Prisma را به‌صورت `Promise.all` روی **یک** کلاینت تراکنش موازی می‌کردند، به ترتیب سریال تبدیل شدند (فقط همان سه نقطه؛ هیچ سریال‌سازی سراسری انجام نشد). |

**فایل‌های تغییرنکرده (عمداً):** `task.schema.ts`, `ai.tools.ts` → به baseline برگردانده شدند (diff خالی). دلیل: اسپک می‌گوید تغییر قبلیِ `hard→soft` مجوز تغییر دوباره نیست؛ تصمیم محصول جداگانه علامت‌گذاری شده است (بخش A.4).

### A.2 ریشهٔ نقص‌های تأییدشده

1. **`پس‌فردا` / `پسفردا`**: ماژول استخراج، نرمال‌سازی خودش را داشت (ارقام + فاصله) و ZWNJ را حذف نمی‌کرد و الگوی `پس\s*فردا` را فقط وقتی می‌دید که پیشوند فعلِ خاصی وجود داشت. نتیجه: `پسفردا`→۱ و `پس‌فردا`→`null`.
2. **دامنهٔ بند منفی**: `chat.core.ts` متن خامِ نوبت (`lastUserText`) را به استخراج‌کننده می‌داد. در «از امروز نچین ولی از فردا بچین» اولین تاریخِ خام `امروز` بود → `startAfterDays = 0`، در حالی که `actionableText` برابر «از فردا بچین» بود.
3. **تاریخ ناموجود**: `Date.parse("2027-02-30T00:00:00Z")` مقدار محدود (ولی rolled-over) می‌دهد → `2027-03-02` = +۱۰ روز. `2026-13-01` و `2026-00-10` هم تا `Date.parse` پیش نمی‌رفتند و به‌جای «نامعتبر» با «بدون تاریخ» یکی می‌شدند.
4. **افق پنجره**: `days` از امروز ساخته می‌شد (امروز..+horizonDays) در حالی که کران پایین کاربر فردا بود؛ گزارش شامل «امروز» می‌شد (گسترش بی‌مجوز پنجره) هرچند بلوک‌گذاری از فردا شروع می‌شد.
5. **هشدار pg**: در `schedule-replan.service.ts` سه `Promise.all` روی همان `tx` تراکنش تعاملی اجرا می‌شد؛ pg@9 این را منسوخ می‌داند.

### A.3 رفتار جدید (قرارداد واقعی کد)

```ts
resolveScheduleStart(text, now, timezone): number | null | "clarify"
// 0 => امروز (معتبر)
// null => هیچ شروع صریحی گفته نشده (نه «ورودی نامعتبر»)
// "clarify" => شروع گفته شده ولی قابل استفاده نیست:
//   invalid_date | date_in_past | beyond_horizon | unsupported_date |
//   negated_date_scope | ambiguous_date_scope
```

- دامنه **فقط** از بندهای `directive`/`other` خوانده می‌شود؛ بندهای `negated`, `advice`, `hypothetical`, `metalinguistic` و نقل‌قول‌ها هرگز مجوز نمی‌دهند.
- ترتیب اولویت: بندِ دستوری پیش از بندِ تاریخ‌دارِ بدون فعل (تا «برنامه امروز رو فقط نشون بده ولی فردا رو بچین» → ۱).
- دو گزینهٔ جایگزین در یک بند (`فردا یا امروز`, `start tomorrow or start today`) → `clarify` (حدس زده نمی‌شود).
- `پس فردا` / `پسفردا` / `پس‌فردا` / `پس  فردا` / ارقام فارسی-عربی / `ي`,`ك` / نقطه‌گذاری → همه ۲.
- سقف قرارداد: `0..30` شامل هر دو سر (۳۰ = معتبر، ۳۱ = `clarify`).
- تاریخ میلادی با round-trip مؤلفه‌ها اعتبارسنجی می‌شود؛ rollover جاوااسکریپت هرگز استفاده نمی‌شود. تقویم جلالی → `unsupported_date` (به‌جای حدس).
- تاریخ/ساعت مرجع همیشه سمت سرور و در timezone کاربر است (نیمه‌شب و DST تست شده).

### A.4 تصمیم محصولِ باز (بدون تغییر خودسرانه)

**مسئله:** در baseline، `createTaskSchema.deadlineType` مقدار `"soft"` دارد و ابزار `create_task` نیز `?? "soft"` است؛ اما migration موجود، ردیف‌های قدیمیِ دارای `dueAt` را به `hard` backfill می‌کند. یعنی: «تسک قدیمی با ددلاین = hard»، «تسک جدید از API با ددلاین و بدون ذکر نوع = soft».

- طبق اسپک: تغییر مجدد این پیش‌فرض **مجاز نیست** و تصمیم مبهم است ⇒ پیش‌فرض دست‌نخورده ماند و در تست تثبیت شد (`documents the inherited omitted-default contract…`).
- **تصمیم لازم از طرف مالک:** آیا فراخوانِ API که `dueAt` می‌دهد و `deadlineType` را حذف می‌کند باید `hard` شود (قرارداد قدیمی‌تر) یا `soft` بماند (وضعیت فعلی)؟ تا اعلام تصمیم، هیچ تغییری اعمال نمی‌شود.
- مستقل از این تصمیم، این‌ها تضمین و تست شدند: مقدار **صریح** hard/soft از ایجاد، ویرایش، ساخت با AI، پیشنهاد، تأیید و replan عبور می‌کند؛ ددلاین hard با ظرفیت ناکافی نقض نمی‌شود؛ تلاش برای commit پیشنهادی که از ددلاین hard عبور می‌کند ۴۰۹ می‌گیرد.

**یافتهٔ به‌ارث‌رسیده (تغییر داده نشد):** `POST /schedule/blocks` ددلاین تسک را بررسی نمی‌کند (مسیر commit در My Work بررسی می‌کند). این رفتار از baseline است، نه regression ناشی از پیش‌فرض deadline؛ تستی آن را مستند می‌کند تا اصلاح آینده بی‌سر‌و‌صدا نگذرد.

### A.5 هشدار منسوخ‌شدن `client.query()` در pg — بررسی

نسخه‌های نصب‌شده (از `npm ls` روی همین checkout):

| بسته | نسخه |
| --- | --- |
| `pg` | `8.23.1` |
| `pg-pool` | `3.14.0` |
| `prisma` | `7.10.1` |
| `@prisma/client` | `7.10.1` |
| `@prisma/adapter-pg` | `7.10.1` |

بازتولید با trace:

```
NODE_OPTIONS=--trace-deprecation vitest run tests/integration/schedule-replan.test.ts
=> (node:…) DeprecationWarning: Calling client.query() when the client is already
   executing a query is deprecated and will be removed in pg@9.0 …
   at Client.query (node_modules/pg/lib/client.js:780)
   at PgTransaction.performIO (node_modules/@prisma/adapter-pg/dist/index.mjs:645)
   at PgTransaction.queryRaw  (…:595)
   at @prisma/client/runtime/client.js
```

- فقط `schedule-replan.test.ts` هشدار می‌داد؛ `schedule.test.ts` صفر.
- منشأ: کدِ اپلیکیشن — سه نقطه در `buildReplan`/`applyReplanChanges` که `Promise.all` روی همان کلاینت تراکنش بود (موازی‌سازیِ غیرمجاز روی یک connection). استک adapter/Prisma فقط مسیرِ رسیدن به `client.query` را نشان می‌دهد، نه علت را.
- اصلاح: همان سه نقطه به `await` ترتیبی تبدیل شد؛ هیچ warning سرکوب نشد، هیچ تراکنشی سراسری سریال نشد، هیچ بسته‌ای ارتقا نیافت.
- نتیجه после اصلاح: `schedule-replan.test.ts` → **۰** هشدار، ۴/۴ تست سبز.
- تست رگرسیون: `tests/integration/pg-transaction-serialization.test.ts` (روی کد قبل از اصلاح **FAIL**، بعد از اصلاح **PASS**).

### A.6 تست‌های تازه (Stage A)

| فایل | تعداد | پوشش |
| --- | --- | --- |
| `apps/api/tests/unit/conversation-v2-start.test.ts` | ۲۴ | ۱۵ کیس مرجع اسپک (ساعت مرجع `2027-02-20T12:00:00Z`، `Asia/Tehran`) + کران ۰/۳۰/۳۱، leap day، ددلاین جدا از شروع، نفی نامرتبط، نقل‌قول، نیمه‌شب/DST |
| `apps/api/tests/unit/schedule-start-scope.test.ts` | ۳۷ | نرمال‌سازی فارسی (ZWNJ/ارقام/ی-ک/فاصله/نقطه‌گذاری)، دامنهٔ بند، تاریخ‌های ناموجود/پشتیبانی‌نشده/گذشته/خارج از افق |
| `apps/api/tests/integration/schedule-date-scope.test.ts` | ۵ | اثبات end-to-end: پیشنهاد با `startAfterDays=1` حتی وقتی مدل `0` می‌فرستد؛ persistence بعد از commit؛ سؤال‌پرسیدن به‌جای پیشنهاد؛ صفر نوشتن در موارد مسدود |
| `apps/api/tests/integration/schedule-horizon-window.test.ts` | ۷ | «هفت روز از فردا» = دقیقاً ۷ تاریخ محلی و نه امروز؛ شروع از امروز = ۸؛ افق ۳۰؛ DST بهار/پاییز برلین؛ مرز سال |
| `apps/api/tests/integration/task-deadline-contract.test.ts` | ۱۰ | حفظ hard/soft صریح از create/edit/AI/propose/replan؛ hard با ظرفیت ناکافی؛ عبور از ددلاین hard در commit → ۴۰۹؛ مستندسازی شکاف به‌ارث‌رسیده |
| `apps/api/tests/unit/planner-dependency-contract.test.ts` | ۵ | قرارداد ساختاری dependency (`c2cf371`): وابسته بعد از آخرین بلوک split، پیش‌نیاز زمان‌بندی‌نشده، پیش‌نیاز done، دور، بی‌اعتبارشدن `blockedBy` قدیمی در حضور dependency ساختاری |
| `apps/api/tests/integration/pg-transaction-serialization.test.ts` | ۱ | رگرسیون هشدار pg (FAIL قبل، PASS بعد) |

**مجموع جدید: ۷ فایل / ۸۹ تست.** هیچ تست موجودی حذف، skip یا سست نشد؛ `tests/acceptance/*` دست‌نخورده ماند.

### A.7 شواهد قبل/بعد (اجراشده)

| سنجه | قبل از اصلاح | بعد از اصلاح |
| --- | --- | --- |
| `conversation-v2-start.test.ts` + `schedule-start-scope.test.ts` (نسخهٔ pre-fix، فقط wrapper بدون منطق) | ۲۶ failed / ۱۱ passed | — |
| همان دو فایل بعد از اصلاح | — | **PASS** (۶۱ تست) |
| `task-deadline-contract` + `schedule-horizon-window` روی کد pre-fix | ۵ failed (۳ deadline + ۲ horizon) | **PASS** (۱۷ تست) |
| `pg-transaction-serialization` روی کد pre-fix | **FAIL** (`expected [Array(1)] to deeply equal []`) | **PASS** |
| هشدار pg در `schedule-replan.test.ts` | ۱ | ۰ |

### A.8 Gate — وضعیت واقعی اجرا

| بررسی | نتیجه |
| --- | --- |
| تست‌های هدفمند Stage A (۷ فایل جدید) | **PASS** — ۸۹ تست |
| مجموعهٔ مستقل پذیرش (`tests/acceptance`, ۴ فایل) | **PASS** — ۴۰ تست |
| PostgreSQL integration (کل `tests/integration`) | **PASS** — بخشی از اجرای کامل |
| Worker E2E واقعی (`tests/e2e`) | **PASS** — ۲ فایل / ۴ تست |
| کل مجموعهٔ API | **PASS** — **۱۳۰ فایل / ۱۹۵۰ تست** |
| Typecheck (`tsc -p tsconfig.json --noEmit`) | **PASS** |
| Build API (`tsc -p tsconfig.build.json`) | **PASS** |
| `ai:benchmark:semantic` | **PASS** — ۳۰/۳۰ (۱۰۰٪) |
| `ai:benchmark:conversation --suite=full` | **PASS (preflight)** — ۱۵/۱۵، ۶/۶، `providerCalls: 0`، `databaseWrites: 0` |
| کیفیت مدل زنده | **NOT RUN** — بدون مجوز؛ هزینه‌بر |
| Build وب (`apps/web`) | **NOT RUN** — در sandbox نصب نیست؛ خارج از دامنه (بدون تغییر frontend) |
| اجرای محیط ویندوز کاربر | **NOT RUN** — ادعا نمی‌شود |

**تصمیم Stage A: GO** (با یک تصمیم محصولِ باز و مستند: پیش‌فرض `deadlineType` هنگام حذف آن با `dueAt`).

---
