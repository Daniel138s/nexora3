# فاز ۱ — خط پایه قابل تکرار (Baseline)

> **گزارش عامل** (نه تأیید مستقل) طبق `Nexora-Step-by-Step-FA.md` گام ۱. هیچ کد محصول یا تستی تغییر نکرد (فقط `audit/nexora-current/` + لاگ‌ها؛ فایل موقت `next-env.d.ts` که بیلد وب بازتولید کرده بود برگردانده شد). هیچ تماس با سرویس/مدل زنده؛ Provider در تست‌ها `mock` (از کانفیگ خود پروژه).

| مورد | مقدار |
|---|---|
| مسیر کاری / HEAD | `/home/user/nexora3` @ `a822fd7` (شاخه `arena/d93a656e-nexora3`) |
| بازه اجرا (UTC) | `2026-12-25T15:45:56Z` تا `2026-12-25T16:41:50Z` |
| محیط | Node `v22.22.3`، npm `10.9.8` |
| مقصد دیتابیس تست (احراز قبل از اجرا، بدون رمز) | PGlite روی `127.0.0.1:5433`، دیتابیس `nexora_test` (نام شامل «test» ✅، پورت در حال گوش دادن ✅). هیچ `apps/api/.env` وجود ندارد. برای اجرای محدود محلی روی PGlite از `DATABASE_POOL_MAX=1` و `SKIP_DB_MIGRATE=1` استفاده شد (اسکیمای pgdata در سگمنت‌های قبلی ساخته شده بود) |

قاعده خواندن این گزارش: **Official** = دستور اسکریپت پروژه/CI عیناً. **Limited offline** = اجرای مستقیم vitest/tsc بدون پیش‌شرط `prisma generate` (چون آن مرحله در این محیط قفل است — پایین). این دو را قاطی نکنید؛ PASS محدود، PASS رسمی نیست.

## ۱.۱ نصب Frozen و وضعیت adapter-pg / pino — PASS

| اجرا (cwd=/home/user/nexora3) | exit | نتیجه | لاگ |
|---|---|---|---|
| `npm ci --prefix apps/api` | 0 | PASS — همگام بودن lockfile با package.json اثبات شد | `logs/phase1-npm-ci-api.log` |
| `npm ci --prefix apps/web` | 0 | PASS | `logs/phase1-npm-ci-web.log` |

| وابستگی | declared | lockfile | قبل از ci (installed) | بعد از ci (installed) |
|---|---|---|---|---|
| `@prisma/adapter-pg` | `^7.10.1` | `7.10.1` | `7.10.1` | `7.10.1` ✅ |
| `pino` | `^10.4.0` | `10.4.0` | `10.4.0` | `10.4.0` ✅ |
| `@prisma/client` / `prisma` | `^7.10.1` | `7.10.1` | `7.10.1` | `7.10.1` ✅ |
| وب: `next` / `react` / `vitest` | — | — | — | `16.4.3` / `19.3.1` / `5.0.5` |

## ۱.۲ انسداد زیرساختی محیط: Prisma engines — BLOCKED

مهم‌ترین محدودیت این فاز، محیط اجراست نه محصول:

```
npx prisma generate   -> exit 1 (دو تلاش)
Error: request to https://binaries.prisma.sh/all_commits/d1b3f377.../debian-openssl-3.0.x/schema-engine.gz.sha256 failed,
reason: Client network socket disconnected before secure TLS connection was established
curl -I همان URL        -> curl (35) OpenSSL SSL_ERROR_SYSCALL
npx prisma validate     -> exit 1 (همان علت؛ CLI قبل از validate هم engine می‌خواهد)
npx prisma generate --help -> exit 1 (حتی help هم بدون دانلود engine اجرا نمی‌شود)
گذشته: هیچ schema-engine/libquery_engine روی سیستم نیست؛ کش ~/.cache/prisma خالی است؛ بعد از npm ci هم binary دانلود نشده.
```

پیامدها (همه با دلیل همین یک علت):
- **`prisma generate` / `validate` رسمی: BLOCKED** — `logs/phase1-prisma-generate.log`، `…-retry.log`، `phase1-prisma-validate.log`
- **`migrate deploy` روی دیتابیس تست: NOT RUN** — CLI در startup قفل می‌کند (شاهد: `--help`)؛ اثبات migration روی دیتابیس خالی در این محیط ممکن نیست.
- اسکریپت‌های رسمی API که با `prisma generate &&` شروع می‌شوند (`typecheck:api`، `test:unit`، `test:integration`، `build`) **در قدم اول BLOCKED** می‌شوند — لاگ‌های `phase1-test-unit-official.log` و `phase1-test-integration-official.log` (exit 1، پیام engine).
- کلاینت از قبل تولیدشده در `apps/api/src/generated/prisma/` (خروجی سفارشی generator در `schema.prisma:1-4`، gitignored) موجود است و اپ/تست‌ها از همان استفاده می‌کنند (`src/infrastructure/prisma.ts:3`). تازگی آن نسبت به اسکیما با mtime قابل اثبات نیست؛ کارکردش با ۲۶۱ تست integration پاس‌شده (پایین) شاهد مؤید است، ولی **بازتولیدش اثبات نشده**.

**کوچک‌ترین اقدام رفع انسداد برای مالک:** دسترسی egress به `binaries.prisma.sh` را در محیط اجرا باز کنید، یا کش engineهای Prisma 7.10.1 را از پیش seed کنید، یا همین فاز را روی CI (که Postgres سرویسی + شبکه کامل دارد) اجرا کنید. دور زدن setup (تغییر lockfile/وابستگی ساختگی) انجام نشد.

## ۱.۳ Typecheck / Lint / Build (جداگانه)

| اجرا | مسیر | exit | وضعیت | لاگ |
|---|---|---|---|---|
| `npm --prefix apps/web run typecheck` (رسمی) | ریشه | 0 | **PASS** | `phase1-typecheck-web.log` |
| `npm run typecheck:api` (رسمی؛ با generate) | ریشه | 1 | **BLOCKED** پشت generate | (بخش ۱.۲) |
| `npx tsc --project ./tsconfig.json --noEmit` (limited، بدون generate) | `apps/api` | 2 | **FAIL (محدود)** — دقیقاً ۳ خطا، هر سه در فایل تست؛ src صفر خطا: `tests/integration/ai.test.ts:7` TS6133 ایمپورت استفاده‌نشده `getTool`؛ `tests/unit/dialogue-state.test.ts:727-728` TS18048 ‏`contextGoal` احتمالاً undefined ×۲ | `phase1-typecheck-api-direct.log` |
| `npm run lint` (ریشه) | ریشه | 1 | **NOT RUN** — اسکریپت lint تعریف نشده (npm error: Missing script)؛ کانفیگ ESLint هم نیست (تأیید فاز ۰) | `phase1-lint-root.log` |
| `npm --prefix apps/web run build` (رسمی) | ریشه | 0 | **PASS** | `phase1-build-web.log` |
| `npm run build:api` (رسمی؛ با generate) | ریشه | 1 | **BLOCKED** پشت generate | (بخش ۱.۲) |
| `npx tsc --project ./tsconfig.build.json --noEmit` (limited) | `apps/api` | 0 | **PASS (محدود)** — ۰ خطا در src | `phase1-build-api-direct.log` |

## ۱.۴ سوئیت واحد API و سه کیس گزارش‌شده قبلی

رسمی `test:unit` = **BLOCKED** (generate). اجرای محدود آفلاین مستقیم (بدون generate؛ `SKIP_DB_MIGRATE=1`، مقصد تست PGlite، `DATABASE_POOL_MAX=1`، Provider ‏mock طبق کانفیگ پروژه):

```
npx vitest run --config ./vitest.config.ts tests/unit src     (cwd=apps/api)
exit 1 — Test Files: 2 failed | 64 passed (66) — Tests: 3 failed | 1277 passed (1280) — skipped: 0
لاگ: logs/phase1-test-unit-limited.log
```

هر سه شکست، دقیقاً همان سه کیس قبلی‌اند و جدا جدا هم بازاجرا شدند (هر بار ۱ failed + بقیه skipped با فیلتر نام):

| کیس | متن کاربر | انتظار تست | Actual | محل تصمیم (فایل:خط) | اثر کاربری |
|---|---|---|---|---|---|
| `fa-route-instruction-3` (در `tests/unit/ai-bilingual-stress-benchmark.test.ts`؛ ID قالبی در `tests/fixtures/ai-bilingual-stress-benchmark.ts:136`، ایندکس ۰-مبنا → عبارت [3] از قالب instruction فارسی خط ۱۱۷) | «یه تسک رو چجوری درست می کنن؟» | intent=`general_assistance`، ابزارها: شامل هیچ‌کدام، ممنوع: `create_task/update_task/delete_task` | intent=`workspace_insight` — تنها failure ثبت‌شده (AssertionError در evaluator) | `evaluateRoute` در `src/modules/ai/bilingual-stress-evaluator.ts:24,84` ← `resolveChatContextIntent` در `src/modules/ai/chat-context-router.ts:423`؛ خروج زودهنگام instructional در `:427` با `isInstructionalQuestion` (`dialogue-intelligence.ts:131`) برای این عبارت firing نشد و روتینگ معنایی/کیویی `workspace_insight` برگرداند | سؤال «چطور…؟» به‌جای پاسخ توضیحی عمومی، به‌عنوان نوبت insight.workspace مسیریابی می‌شود (کانتکست/ابزار خواندن workspace می‌گیرد). خودسرانه create نمی‌شود (excludes پاس شدند) ولی نوع پاسخ عوض می‌شود |
| `en-route-reschedule-7` (همان فایل stress؛ عبارت [7] از قالب reschedule انگلیسی خط ۱۲۷؛ fixture در خطوط ۱۴۰–۱۴۲ ایندکس ۲ و ۷ را صریحاً `workspace_insight` انتظار گرفته) | “Rebuild the schedule for my overdue tasks” | intent=`workspace_insight`، شامل `propose_reschedule` | intent=`planning` — تنها failure (intent)؛ ابزار `propose_reschedule` گم‌شده گزارش نشد | `resolveChatContextIntent` ‏`chat-context-router.ts:423` ← خط ۴۳۳: `SCHEDULE_PROPOSAL_CUE && SCHEDULE_CUE && !CALENDAR_WRITE_CUE && !CREATE_TASK_CUE → planning`؛ مسیر `workspace_change` ریسکدول در خطوط ۴۳۰–۴۳۱ عبارت‌های شامل `rebuild…schedule` را صریحاً مستثنا می‌کند. مسیر معنایی هم `planning` دارد: `semantic-intent.ts:286` | درخواست بازچینی برنامه با intent ‏`planning` مسیریابی می‌شود نه `workspace_insight` مورد انتظار تست قدیمی |
| `reschedule-07` (در `tests/unit/ai-intent-benchmark.test.ts`؛ تعریف در `tests/fixtures/ai-intent-benchmark.ts:122`، گروه ۰۹ «Explicit recovery requests») | “Please rebuild my schedule because I missed tasks” | intent=`workspace_insight`، شامل `propose_reschedule` | `planning` (AssertionError ‏`ai-intent-benchmark.test.ts:19`: expected planning to be workspace_insight) | همان مسیر: `chat-context-router.ts:423` ← `:433` (+ استثنای صریح rebuild در `:430-431`)؛ `selectChatToolNames` در تست خط ۱۷ بعد از intent صدا می‌شود و چون assertion intent اول فیل شد، ابزارها در این تست بررسی نشدند | همان کیس انگلیسی: تعارض قرارداد قدیمی تست با روتر فعلی |

**جمع‌بندی کیس‌ها (بدون هیچ اصلاح):** هر سه **FAIL بازتولیدشده**. دو کیس reschedule یک الگوی واحدند: تست‌ها برچسب قدیمی `workspace_insight` می‌خواهند ولی روتر فعلی برای rebuild-schedule عمداً `planning` برمی‌گرداند (کد خطوط ۴۳۰–۴۳۳ این رفتار را طراحی‌شده نشان می‌دهد). این **تعارض قرارداد** است و طبق دستور، regex/استثنای عبارتی برای سبزکردن اضافه نشد؛ تصمیم با مالک: یا انتظار تست‌ها به `planning` به‌روز شود (اگر قرارداد جدید همین است)، یا روتر برگردد. کیس فارسی مستقل است (instructional تشخیص داده نشد).

لاگ‌های تکی: `phase1-case-fa-route-instruction-3.log`، `phase1-case-en-route-reschedule-7.log`، `phase1-case-reschedule-07.log` (هر کدام exit 1).

## ۱.۵ سوئیت Integration API

رسمی `test:integration` = **BLOCKED** (generate). اجرای محدود: یک اجرای یک‌تکه سقف زمانی ابزار (۱۷۵۰ ثانیه) را پر کرد (۹ فایل پاس + ۳ فایل با یک فیل محیطی)؛ متوقف شد، فایل‌های مانده و فیل‌ها به‌صورت تکی/دسته‌ای مستقیم اجرا شدند (همان env محدود بالا). لاگ یک‌تکه: `phase1-test-integration-limited.log`؛ لاگ هر فایل: `phase1-int-<name>.log` / `phase1-int-rerun*.log` / `phase1-test-integration-ai-limited.log`.

| فایل | تست‌ها | نتیجه محدود |
|---|---|---|
| `ai.test.ts` | 99 | ✅ PASS (دو بار مستقل: داخل اجرای دسته‌ای و تکی `phase1-test-integration-ai-limited.log`) |
| `my-work-scheduling.test.ts` | 20 | ✅ PASS |
| `schedule.test.ts` | 20 | ✅ PASS |
| `agent-runs.test.ts` | 11 | ✅ PASS |
| `workspaces.test.ts` | 5 | ✅ PASS |
| `tasks.test.ts` | 14 | ✅ PASS |
| `auth.test.ts` | 17 | ✅ PASS |
| `auth-security.test.ts` | 10 | ✅ PASS |
| `my-work.test.ts` | 6 | ✅ PASS |
| `routines.test.ts` | 4 | ✅ PASS |
| `task-recurrence.test.ts` | 1 | ✅ PASS |
| `task-comments.test.ts` | 1 | ✅ PASS |
| `app.test.ts` | 7 | ✅ PASS |
| `workflows.test.ts` | 2 | ✅ PASS |
| `assistant-push.test.ts` | 8 | ✅ PASS |
| `calendar-feed.test.ts` | 1 | ✅ PASS |
| `external-calendar-conflicts.test.ts` | 2 | ✅ PASS |
| `project-planning.test.ts` | 1 | ✅ PASS |
| `task-command.test.ts` | 3 | ✅ PASS |
| `billing-admin.test.ts` | 10 | ✅ PASS در بازاجرای تکی (در اجرای دسته‌ای یک فیل محیطی داشت) |
| `focus-reminders.test.ts` | 10 | ⚠️ 9 پاس / ۱ **BLOCKED محیطی**: «serializes competing focus transitions» — در هر سه تلاش (دسته‌ای + ۲ تکی) به `Connection terminated unexpectedly` / ‏`Server has closed the connection` در `pg-pool`/`resetDb` رسید؛ assertion محصول اجرا نشد |
| `goals.test.ts` | 11 | ⚠️ 10 پاس / ۱ **BLOCKED محیطی**: «prevents personal-level goals from leaking…» — همان خطای اتصال PGlite در هر تلاش؛ assertion نرسید |

**جمع محدود:** ۲۲ فایل — ۲۰ فایل کامل PASS، ۲ فایل ناقص‌محیطی؛ تست‌ها: **261 passed / 2 env-failed / 263**. این PASS محدود روی PGlite تک‌اتصالی + اسکیمای ازقبل‌ساخته‌شده است و جای اجرای رسمی روی Postgres 16 با migration تازه را نمی‌گیرد.

## ۱.۶ سوئیت وب

| اجرا | exit | نتیجه | لاگ |
|---|---|---|---|
| `npm --prefix apps/web run test:smoke` (بدون API؛ در CI اول API بالا می‌آید) | 1 | Test Files: ‏1 failed \| 5 passed (6)؛ Tests: ‏14 passed \| 14 skipped | `phase1-test-web-smoke.log` — فیل: `pages.test.tsx` در setup با `ECONNREFUSED ::1:4000 / 127.0.0.1:4000` (`tests/pages.test.tsx:43`) |
| معادل CI: API لوکال موقت (`tsx src/server.ts`، `AI_PROVIDER=mock`، دیتابیس تست PGlite، پورت ۴۰۰۰) + ‏`GET /api/v1/health/ready` → HTTP 200 ‏`{"success":true,"database":"up"}`، سپس `npx vitest run tests/pages.test.tsx` (cwd=`apps/web`، `TEST_API_ORIGIN=http://127.0.0.1:4000`) | 1 | **FAIL ازپیش‌موجود HEAD**: 6 failed \| 8 passed (14)؛ API بعد از تست متوقف شد | `phase1-test-web-pages-with-api.log` |

شکست‌های `pages.test` با API بالا (همه `TestingLibraryElementError` — ناهمخوانی متن/نقش UI با انتظار تست؛ برچسب: **قدیمی در HEAD**، در سگمنت‌های قبلی هم با همین نام‌ها گزارش شده بودند، اینجا دست نخوردند):
- `overview` — متن «Today's schedule» یافت نشد
- `tasks: list, create, complete` — لیبل «Title» یافت نشد
- `my work reads the unified-work API response…` — متن «Open tasks» یافت نشد
- `tasks: edit dialog saves` — لیبل «Title» یافت نشد
- `calendar: switches views and prefills a selected hour` — role=tab با نام «Day» یافت نشد
- `calendar: auto-schedule proposes and saves blocks` — دکمه `/Auto-schedule/` یافت نشد

۵ فایل وب دیگر در هر دو اجرا پاس شدند (۱۴ تست پاس در اجرای بدون API از آنها بود).

## ۱.۷ وضعیت فاز ۱ و شکست‌های باقی‌مانده (برچسب‌دار، بدون نادیده‌گرفتن)

| مورد | وضعیت |
|---|---|
| نصب frozen هر دو اپ (npm ci) + adapter-pg/pino | **PASS** |
| `prisma generate` / `validate` / `migrate deploy` رسمی | **BLOCKED** — egress به `binaries.prisma.sh` (بخش ۱.۲) |
| Typecheck وب (رسمی) | **PASS** |
| Typecheck API رسمی | **BLOCKED** پشت generate؛ محدودِ مستقیم: **FAIL** در ۳ خطای فایل تست (src تمیز) |
| Lint | **NOT RUN** (تعریف نشده) |
| Build وب (رسمی) | **PASS** |
| Build API رسمی | **BLOCKED** پشت generate؛ محدودِ مستقیم (`tsconfig.build.json --noEmit`): **PASS** |
| Unit API رسمی | **BLOCKED** پشت generate |
| Unit API محدود | **FAIL جزئی**: 1277 پاس / **۳ فیل قراردادی** (`fa-route-instruction-3`، `en-route-reschedule-7`، `reschedule-07`) — تصمیم مالک لازم |
| Integration API رسمی | **BLOCKED** پشت generate |
| Integration API محدود | 261 پاس / ۲ تست **BLOCKED محیطی PGlite** (focus-reminders، goals — اتصال، نه assertion) |
| وب بدون API | ۵ فایل پاس؛ `pages.test` **BLOCKED-by-dependency** ‏(ECONNREFUSED‎) |
| وب با API لوکال (معادل CI) | **FAIL ازپیش‌موجود**: `pages.test` ‏۶ فیل UI-drift / ۸ پاس |
| گزارش قبلی «1080/3/16» | در اجرای محدود ما بازتولید نشد؛ عدد ما: unit ‏1277/3 در ۲ فایل (همان ۳ کیس) |

گام بعدی طبق سند: **فاز ۲ — بازتولید HTTP 500 پیام سلام در مرورگر واقعی با مرز Provider کنترل‌شده**. دو تصمیم مالک که فازهای بعد را معلق می‌کنند (در Gate A ثبت می‌شوند): ① رفع انسداد Prisma engines یا اجرای بخش‌های رسمی در CI؛ ② تعیین قرارداد intent برای دو کیس reschedule ‏(`planning` فعلی یا `workspace_insight` قدیمی) و تکلیف ۳ خطای تایپ تست و ۶ فیل `pages.test`.
