# گزارش راستی‌آزمایی Backend — Phase 2.2

**تاریخ:** 2026-12-16 (UTC)  
**شاخه:** `arena/97639e94-nexora3`  
**مبنای تغییرات:** `ebb6e11`  
**محدوده:** فقط backend، تست‌های backend، workflow مرتبط CI و این گزارش. این سند نتیجهٔ همان اجراهایی است که در جدول‌ها ثبت شده؛ تست اجرا‌نشده یا workflow محلی، موفق تلقی نشده است.

## خلاصهٔ وضعیت

| دسته | وضعیت | شواهد/محدودیت |
|---|---|---|
| clause فارسی، مرزبندی «ولی/اما»، و تفکیک scope مجاز | **PASS** | فایل ۴۰ تستی مستقل: ۴۰/۴۰؛ در اجرای سه‌فایلی دیگر نیز ۶۸/۶۸. |
| مرز authorization برای تغییر بلوک تقویم | **PASS** | ۵/۵ تست مستقل؛ اصلاح مسیر authorization که در نسخهٔ مبنا به شناسهٔ تعریف‌نشده ارجاع می‌داد. |
| horizon، timezone محلی، مرز روز/ماه/سال، DST و interval نیمه‌شب | **PASS** | ۸/۸ تست واحد. |
| suite مرجع ۴۶ تستی (baseline فایل‌های دست‌نخورده) | **PASS** | ۲۶ + ۲۰ = ۴۶ تست روی نسخهٔ `HEAD` موقتاً بازیابی‌شده؛ فایل‌های کاری بلافاصله بعد از اجرا بازگردانده شدند. |
| مجموعهٔ منتخب ۲۸۷ تستی | **NOT RUN** | شناسه/ترکیب فایل‌های این مجموعه از محتوای checkout یا مستندات موجود قابل تشخیص نبود؛ تست جایگزین به‌عنوان آن معرفی نشده است. |
| کل unit suite | **FAIL** | Vitest: ۱۳۰۲ تست موفق، ۴ شکست assertion در suite موجود، و ۹ suite بارگذاری‌نشده به‌علت نبود Prisma Client تولیدشده؛ جزئیات پایین‌تر. |
| `npm run typecheck` رسمی API | **BLOCKED** | `prisma generate` پیش از اجرای `tsc` به‌علت قطع TLS با `binaries.prisma.sh` شکست خورد. |
| API build رسمی | **NOT RUN** | به `prisma generate` وابسته است؛ با همان مانع محیطی آغاز نشد. |
| official unit script (`npm run test:unit`) | **NOT RUN** | script با `prisma generate` آغاز می‌شود؛ آن مرحله در این محیط مسدود است. اجرای مستقیم Vitest جداگانه گزارش شده است. |
| PostgreSQL integration، worker E2E و replay مکالمه‌ای | **BLOCKED** | PostgreSQL روی `127.0.0.1:5432` در دسترس نبود (connect error `111`)، `pg_isready`/`psql` نصب نیستند و Prisma Client تولید نشد؛ فایل‌ها آماده شده‌اند اما اجرا/ادعای موفقیت ندارند. |
| workflow CI | **PASS** برای parse YAML؛ **NOT RUN** در GitHub Actions | parse با `yaml@2.9.1` موفق بود. اجرا در GitHub Actions و actionlint در این محیط انجام نشد. |
| گارد دیتابیس تست | **PASS** | فراخوانی مستقیم setup بدون `TEST_DATABASE_DISPOSABLE=1` با خطای محافظتی متوقف شد؛ میزبان DB غیرمحلی نیز رد می‌شود. |
| benchmark fixtureها | **PASS** برای تطبیق کپی | در نوبت قبل SHA-256 کپی‌ها با benchmarkهای مبدأ یکسان ثبت شد؛ این به‌معنی اجرای benchmark نیست. |

## شواهد اجرا

محیط ثبت‌شده: Node `v22.22.3`، npm `10.9.8`، Vitest `5.0.5`، Prisma CLI package `7.10.1`، PostgreSQL محلی قابل اتصال نبود. نسخهٔ parser برای بررسی YAML برابر `yaml@2.9.1` بود. وابستگی موقت parser بیرون از repository نصب شد و وارد lockfile یا Git نشده است.

### اجراهای موفق و مستقل

1. **Suite فعلی clause/utterance، جداگانه (۴۰ تست):**
   ```sh
   TEST_DATABASE_DISPOSABLE=1 SKIP_DB_MIGRATE=1 npx vitest run --config ./vitest.config.ts tests/unit/ai-p1-utterance-contrastive.test.ts
   ```
   نتیجه: ۱ فایل، ۴۰/۴۰ PASS.

2. **Suite واحد horizon/timezone به‌همراه دو suite مرزی موجود (۶۸ تست):**
   ```sh
   TEST_DATABASE_DISPOSABLE=1 SKIP_DB_MIGRATE=1 npx vitest run --config ./vitest.config.ts tests/unit/planner-horizon-regression.test.ts tests/unit/ai-p1-utterance-contrastive.test.ts tests/unit/ai-p1-tool-execution-boundary.test.ts
   ```
   نتیجه: ۳ فایل، ۶۸/۶۸ PASS؛ شامل ۸ تست horizon، ۴۰ تست utterance و ۲۰ تست مرز اجرای ابزار.

3. **Authorization تغییر بلوک تقویم (۵ تست):**
   ```sh
   TEST_DATABASE_DISPOSABLE=1 SKIP_DB_MIGRATE=1 npx vitest run --config ./vitest.config.ts tests/unit/ai-tool-authorization.test.ts
   ```
   نتیجه: ۱ فایل، ۵/۵ PASS.

4. **Suite baseline ۴۶ تستی:** دو فایل `ai-p1-utterance-contrastive.test.ts` و `ai-p1-tool-execution-boundary.test.ts` موقتاً از `HEAD` بازیابی شدند، سپس اجرا شدند:
   ```sh
   SKIP_DB_MIGRATE=1 npx vitest run --config ./vitest.config.ts tests/unit/ai-p1-utterance-contrastive.test.ts tests/unit/ai-p1-tool-execution-boundary.test.ts
   ```
   نتیجه: ۲ فایل، ۴۶/۴۶ PASS (نسخهٔ baseline برابر ۲۶+۲۰). تغییرات کاری هر دو فایل بلافاصله بازگردانده شد. این نتیجه فقط baseline را تأیید می‌کند؛ اجرای فعلی همین دو فایل با انتظارهای افزوده‌شده جداگانه ۶۰/۶۰ PASS بود.

5. **گارد setup:**
   ```sh
   SKIP_DB_MIGRATE=1 npx tsx -e "import setup from './tests/global-setup.ts'; setup()"
   ```
   نتیجه: خروج غیرصفر و پیام `Refusing to run database-backed Vitest setup without TEST_DATABASE_DISPOSABLE=1`؛ هیچ اتصال یا migration انجام نشد.

6. **اعتبار نحوی workflow:** YAML فایل `.github/workflows/ci.yml` با parser نسخهٔ `2.9.1` parse شد؛ کلید job برابر `verify` است. `git diff --check` نیز بدون خطا بود.

### اجراهای ناموفق/مسدودشده

- اجرای همهٔ `tests/unit` با فرمان زیر کامل نشد:
  ```sh
  SKIP_DB_MIGRATE=1 npx vitest run --config ./vitest.config.ts tests/unit
  ```
  نتیجهٔ Vitest: ۷۰ فایل شناسایی‌شده؛ ۶۰ فایل موفق و ۱۰ فایل ناموفق، ۱۳۰۲/۱۳۰۶ تست موفق. ۹ suite در import به `Cannot find module '../generated/prisma/client.js'` رسیدند. چهار assertion ناموفق از `tests/unit/ai-intent-resolution-regression.test.ts` بودند. برای تفکیک از تغییرات این نوبت، همان suite با محتوای `user-utterance.ts` و دو فایل تست در وضعیت `HEAD` موقتاً اجرا شد و همان ۴ شکست/۳۷ موفق را بازتولید کرد؛ نتیجهٔ baseline نیز ۴ شکست داشت. فایل‌های کاری پس از اجرا بازگردانده شدند. انتظارها حذف یا تضعیف نشدند.
- فرمان رسمی typecheck:
  ```sh
  npm run typecheck
  ```
  پیش از اجرای TypeScript، `prisma generate` با خطای شبکه‌ای زیر متوقف شد: درخواست به `https://binaries.prisma.sh/.../schema-engine.sha256` با `Client network socket disconnected before secure TLS connection was established`. TLS غیرفعال نشد و binary جایگزین از منبع نامطمئن دریافت نشد.
- اجرای مستقیم `npx tsc --project ./tsconfig.json --noEmit --pretty false` بدون Prisma Client تولیدشده، برای مدل‌های Prisma خطاهای import و implicit-any زنجیره‌ای داد؛ بنابراین این خروجی جایگزین typecheck معتبر نیست. در خطاهای قابل‌انتساب مستقل به فایل‌های جدید e2e/replay/unit خطای دیگری دیده نشد؛ integration دارای implicit-anyهای ناشی از همان مدل‌های تولیدنشده است.
- `127.0.0.1:5432` اتصال را با کد `111` رد کرد؛ `pg_isready`، `psql` و `actionlint` در محیط نصب نبودند.

## موارد پیاده‌سازی‌شده

- تفکیک clauseها در گفتار فارسی با boundary واژه‌ای برای «ولی/اما» و اجازهٔ مستقل clauseهای متضاد، بدون گسترش scope بند منع‌شده.
- تست‌های مرز utterance و مستقل‌بودن خواندن read-only از clause برنامه‌ریزی خودکار.
- گسترش integrationهای PostgreSQL برای parity adapterها، dependency، تعهد محافظت‌شده، trigger واقعی، مصرف ظرفیت، conflict جدید پیش از approval، approval تکراری/هم‌زمان، انقضا، stale، رد proposal و خواندن مجدد persistence.
- E2E worker از event تا پردازش و بررسی دادهٔ پایدار.
- replay فارسی turnبه-turn با provider ساختگی، شواهد جداگانه، clarification، approval صریح و بررسی رقابت دو درخواست approve؛ همچنین سناریوی ناسازگاری نتیجهٔ persistence با زمان تأییدشده.
- اصلاح شرط `update_calendar_block` تا تنها فرمان صریح update تقویم و intent مربوطه مجاز باشد؛ guardهای approval حفظ و سخت‌گیرانه‌تر شده‌اند.
- workflow واحد CI با PostgreSQL 16 ایزوله، migration، typecheck/build، تست‌های API و گزارش‌های JUnit؛ فقط parse YAML محلی تأیید شده و اجرای CI هنوز تأیید نشده است.

## فایل‌های تغییرکرده

- `.github/workflows/ci.yml`
- `apps/api/package.json`
- `apps/api/src/modules/ai/ai-tool-authorization.ts`
- `apps/api/src/modules/ai/chat-context-router.ts` (پس از گزارش خطای typecheck محلی: حذف import/constant استفاده‌نشده؛ رفتار runtime تغییر نکرده)
- `apps/api/src/modules/ai/chat/chat.core.ts` (حذف import استفاده‌نشده؛ رفتار runtime تغییر نکرده)
- `apps/api/src/modules/ai/user-utterance.ts`
- `apps/api/tests/global-setup.ts`
- `apps/api/tests/unit/ai-p1-utterance-contrastive.test.ts`
- `apps/api/tests/unit/ai-tool-authorization.test.ts`
- `apps/api/tests/unit/planner-horizon-regression.test.ts`
- `apps/api/tests/integration/scheduling-verification.test.ts`
- `apps/api/tests/e2e/schedule-worker.test.ts`
- `apps/api/tests/e2e/conversation-calendar-replay.test.ts`
- `apps/api/tests/fixtures/conversation-replay.ts`
- `apps/api/tests/fixtures/benchmarks/Nexora-Multiturn-Calendar-FA.md`
- `apps/api/tests/fixtures/benchmarks/Nexora-v6-Conversation-Regression-02-FA.md`

## Rollback

برای برگشت این کار، فقط diff همین شاخه را در فایل‌های فهرست‌شده بازبینی و revert کن؛ migration یا schema دیتابیس در این تغییر انجام نشده است. دو benchmark fixture کپی‌های ورودی‌اند و حذفشان فقط پس از حفظ مرجع مبدأ/نیازهای ارزیابی انجام شود. گارد `TEST_DATABASE_DISPOSABLE` را برای سبزکردن CI حذف یا دور نزن.

## نتیجه و موارد باز

Phase 2.2 از نظر پیاده‌سازی تست و CI تا حدی آماده است، اما پذیرش نهایی هنوز **BLOCKED** است: suite انتخابی ۲۸۷ تستی شناسایی/اجرا نشده، typecheck/build رسمی به Prisma schema engine وابسته مانده، unit کامل FAIL ثبت کرده، و integration/worker E2E/replay با PostgreSQL واقعی اجرا نشده‌اند. گزارش PASS برای CI یا تست‌های اجرا‌نشده صادر نمی‌شود. Phase 3 آغاز نشده است.
