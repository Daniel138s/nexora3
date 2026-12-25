# فاز ۰ — تثبیت خط پایه (Baseline Pinning)

> **گزارش عامل** (نه تأیید مستقل). طبق سند `Nexora-Step-by-Step-FA.md` گام ۰.
> هیچ Push/Merge/Deploy یا فراخوانی سرویس زنده در این فاز انجام نشد. هیچ کد محصولی تغییر نکرد؛ فقط خواندن + ساخت کپی کاری موقت جدا برای شاهد.

| مورد | مقدار |
|---|---|
| مسیر کاری | `/home/user/nexora3` (چک‌اوت Arena) |
| شاخه | `arena/d93a656e-nexora3` |
| زمان ثبت (UTC سندباکس) | `2026-12-25T15:42:23+00:00` |
| دامنه مأموریت این نوبت | سلامت نرم‌افزار و معماری (نه Launch/Production) |
| Node واقعی محیط | `v22.22.3` |
| npm واقعی محیط | `10.9.8` |

## ۰.۱ هویت نسخه فعلی — با شاهد

دستورهای اجرا‌شده (cwd=`/home/user/nexora3`، exit=0):

```
git rev-parse HEAD          -> a822fd7077e4373acff1ab805700bfb7e81752a9
git status --short          -> (خالی = working tree پاک)
git branch --show-current   -> arena/d93a656e-nexora3
git log --oneline -1        -> a822fd7 v18.94.0 — Goal conversations no longer blow the AI context budget
```

- شناسه گزارش‌شده `a822fd7077e4373acff1ab805700bfb7e81752a9` **با شاهد تأیید شد**: دقیقاً برابر HEAD فعلی است.
- نسخه محصول: `apps/api/src/config/version.ts` → `18.94.0`؛ سرلوحه `README.md` هم v18.94.0 است.
- **کپی کاری جدا** (شرط گام ۰.۱): با `git worktree add --detach /tmp/nexora-baseline-copy a822fd7…` یک کپی detached جدا ساخته شد؛ در آن کپی `rev-parse HEAD` همان مقدار و `status --short` خالی بود. پس از ثبت شاهد، worktree پاک حذف شد (`git worktree remove --force`) و فقط چک‌اوت اصلی ماند.
- مخزن دارای `.git` است (پس شاخه «HEAD نامعلوم» موضوعیت ندارد).

### هش آرشیوها و فایل‌های پیوست (SHA-256)

| فایل | SHA-256 | اندازه |
|---|---|---|
| `Nexora-Step-by-Step-FA.md` (آپلود) | `6f36997d1e52e558c95b28308be35ed1b02115cd40858ece9ac12afeed92c92e` | 18965 B |
| `Nexora-Step-by-Step-FA (1).md` (آپلود) | `6f36997d1e52e558c95b28308be35ed1b02115cd40858ece9ac12afeed92c92e` — **بایت‌به‌بایت یکی** | 18965 B |
| `local-audit.test (1).tsx` (آپلود) | `5d3ace5e0819a5e63f8912bad313a3e959ebe90641c753c8e84dcaf94f9997f1` | 8462 B |
| `artifacts/goal-workflow/goal-workflow-source.zip` (تنها آرشیو داخل ریپو) | `28699fed5cf333908bd8e2556d9713b4cc476a7969a6f75d9709d1033811a252` | 107965 B، 20 ورودی |
| `apps/web/tests/chat-run-navigation-independent.test.ts` در `e10ba81` | `603a7b314f417df2f3449c05ddc0ee8f53cb96890134bab24db98311575f8435` — **دقیقاً برابر هش مرجع سند** | — |

- آرشیو `nexora3-arena-d93a656e-nexora3.zip` (مورد اشاره در خط اول سند) در uploads و workspace یافت نشد؛ به‌جای آن چک‌اوت گیت با HEAD منطبق، مبنای کار است.
- **آرشیو ۱۷ موجود نیست** (در uploads و در ریپو جستجو شد؛ تنها آرشیو ریپو همان zip مربوط به goal-workflow بالاست که مبنای ۱۷ نیست). مقایسه با مبنای قبلی از طریق تاریخچه گیت انجام شد (پایین).

## ۰.۲ مقایسه با مبنای گزارش‌شده قبلی `e10ba81`

`e10ba81f9455102422af8cf2a08b7fcdd156c78d` = کامیت «round6.2 phase2(v15): proven RED — navigation locked only by a mutation the page never runs».

شواهد دودستگی دو خط توسعه:

```
merge-base(HEAD, e10ba81)   = 7fc40ba10ca3f0feb047666f71b134acdde3d3eb
                              ("Merge pull request #5 …" — همان پایه‌ای که این شاخه از آن منشعب شده)
git merge-base --is-ancestor e10ba81 HEAD            -> NO  (e10ba81 جزو اجداد HEAD نیست)
git merge-base --is-ancestor e10ba81 origin/arena/7a354ff8-nexora3 -> YES
MB..HEAD        = 32 کامیت  (خط فعلی، v18.63 … v18.94)
MB..e10ba81     = 59 کامیت  (خط Round 1..6.2)
e10ba81..origin/arena/7a354ff8-nexora3 = 8 کامیت (از جمله 559de89 «round6.2 closure(v16)…» و کارهای دیکته؛ سر خط آن شاخه: cef5962)
MB..origin/arena/7a354ff8-nexora3 = 67 کامیت
```

نتیجه: دو خط از `7fc40ba` واگرا شده‌اند و **هرگز ادغام نشده‌اند**. پس نبودن یک فایل در HEAD به‌معنای «حذف از تاریخچه» نیست؛ فایل روی خط موازی زنده است.

### طبقه‌بندی اقلام (منتقل / جایگزین / حذف / نامعلوم)

| قلم | وضعیت در `e10ba81` / شاخه موازی | وضعیت در HEAD (`a822fd7`) | برچسب دقیق |
|---|---|---|---|
| **Chat Run Manager** | `apps/web/src/features/assistant/chat-run-manager.ts` (462 خط، 17172 بایت) + `apps/web/src/components/assistant/assistant-run-scope.tsx`؛ در `assistant-page.tsx` و تست‌ها استفاده شده (`resetChatRuns`) | غایب کامل؛ grep کل ریپو برای `resetChatRuns` / `chat-run-manager` / `ChatRunManager` = صفر نتیجه. جایگزین فعلی داخل صفحه: `streamedAnswer` (خط 245)، `pendingQuestion` (246)، `abortControllerRef` (268)، نگهبان double-submit همگام (v18.75)، `chat.isPending` از React Query | **منتقل‌نشده (واگرا)**؛ در سطح مکانیزم: جایگزین ساده‌تر تک‌اجرا در HEAD هست ولی تداوم run بین ناوبری/چندگفتگویی در HEAD اثبات نشده → حکم نهایی قابلیت در فاز ۴ |
| **تست‌های تداوم چت** | `chat-run-identity-lifecycle.test.tsx`، `chat-run-manager.test.tsx`، `chat-run-multiturn-continuity.test.ts`، `chat-run-navigation-independent.test.ts` (هش منطبق با مرجع سند)، `chat-run-subscription-isolation.test.ts`، `assistant-page-run-continuity.test.tsx`، `assistant-page-new-chat-isolation.test.tsx`، `assistant-page-phase2-independent.test.tsx`، `assistant-conversation-switching.test.tsx` (+ روی سرشاخه موازی: `assistant-page-closure-independent.test.tsx`) | هیچ‌کدام نیست؛ فقط `assistant-message.test.tsx` مرتبط با چت. نکته: الگوی include فعلی Vitest وب فقط `tests/**/*.test.tsx` است، پس سه تست `.ts` در صورت انتقال خام بی‌صدا اجرا نمی‌شدند | **منتقل‌نشده (واگرا)**؛ فایل `local-audit.test (1).tsx` پیوست هم به همین Manager وابسته است و روی HEAD بدونimport حل‌نشده اجرا نمی‌شود (فاز ۴) |
| **مجوز ابزارها** | خط موازی: معماری authorization در routing (phase2a «جداسازی تفسیر از مجوز»، phase2b «یک eligibility gate»؛ اسناد `docs/ai-quality/backend-phase-2.*`) | خط فعلی: رجیستری ابزار و مجوز/تأیید سمت سرور در `apps/api/src/modules/ai/ai.tools.ts` + `chat.core.ts` (نگاشت دقیق مجوزبه‌مجوز انجام نشده) | **واگرا/جایگزین** — دو پیاده‌سازی متفاوت؛ «حذف» نیست چون HEAD سازوکار خودش را دارد؛ انطباق دقیق = فاز ۵ (`tools.csv`) |
| **مستندات قبلی** | `docs/ai-quality/` = ‏21 فایل در e10 و 22 فایل در سرشاخه موازی؛ از جمله `round6-2-closure.md` (SHA-256 روی شاخه موازی: `834a2e131f231c0546797ff13817c537b1ba4e165bbf8be91023fd1be499bb53`) | `docs/ai-quality/` = ‏0 فایل. سند `Nexora-R6.2-Closure-v16-FA.md` با این نام دقیق در هیچ خطی نیست؛ نام واقعی روی خط موازی `docs/ai-quality/round6-2-closure.md` است و متن آن صریحاً می‌گوید R6.2 هنوز PASS نیست (موارد NOT RUN) | **منتقل‌نشده (واگرا)**؛ مستندات پراکنده دیگر (`docs/` و release noteهای ریشه) در HEAD هستند ولی مجموعه ai-quality نیست |

هیچ فایلی در این فاز به‌صورت کورکورانه برگردانده نشد (ممنوعیت سند). تصمیم «انتقال یا جایگزین تولیدی» برای Manager و تست‌ها در فاز ۴ با قرارداد رفتاری گرفته می‌شود، نه با کپی خام.

## ۰.۳ موجودی فنی استخراج‌شده (ورودی فاز ۱)

| موضوع | شواهد |
|---|---|
| Node | `.nvmrc` = `22.22.2`؛ `engines` هر سه package.json = `>=22.22.2`؛ CI = `22.22.2`؛ محیط فعلی `v22.22.3` (سازگار) |
| Package manager | فیلد `packageManager` در هیچ‌کدام نیست؛ npm از روی lockfileها و CI (`npm ci`) |
| Lockfileها | دو lockfile مستقل، هر دو `lockfileVersion: 3` — `apps/api/package-lock.json` و `apps/web/package-lock.json`؛ **در ریشه lockfile نیست** |
| نصب فعلی | `node_modules` در هر دو اپ موجود است؛ `@prisma/adapter-pg` (^7.10.1) و `pino` (^10.4.0) در دیپندنسی API اعلام و در node_modules موجودند — اثبات frozen-install مربوط فاز ۱ است، نه این موجودی |
| CI | `.github/workflows/ci.yml`: روی push به main/master و PR؛ Postgres 16 سرویسی `nexora_test`؛ ترتیب: `npm ci` هر دو اپ ← `db:generate` ← typecheck ← `test:api` ← بالا آوردن API و انتظار `/api/v1/health/ready` ← `test:web:smoke` ← build API ← build وب |
| Vitest API | `apps/api/vitest.config.ts`: محیط node، include تست‌های `tests/**` و `src/**`، `fileParallelism:false`، `maxWorkers:1`، `globalSetup` و `setup-env`، timeout‏ 20s؛ گارد سخت: نام دیتابیس تست **باید** شامل «test» باشد وگرنه اجرا رد می‌شود؛ `AI_PROVIDER=mock` و کلید Provider از env تست حذف می‌شود؛ پیش‌فرض دیتابیس تست: `nexora_test` روی localhost:5432 (بدون درج رمز در گزارش) |
| Vitest Web | `apps/web/vitest.config.ts`: محیط jsdom، include فقط `tests/**/*.test.tsx`، timeout‏ 30s، alias ‏`@` |
| Playwright / مرورگر واقعی | **یافت نشد** (فقط ذکر نام در lockfileها)؛ هیچ config یا اسکریپت E2E مرورگری در HEAD تعریف نشده |
| Lint | **تعریف نشده** — هیچ اسکریپت `lint` و هیچ کانفیگ ESLint در ریشه/API/Web نیست |
| Prisma | `apps/api/prisma/schema.prisma` + `apps/api/prisma.config.ts` (مسیر schema/migrations؛ برای دستورات migrate/db/studio بدون DATABASE_URL خطای صریح می‌دهد)؛ **۳۹ پوشه migration**، از `20261024000000_init` تا `20261224120000_plan_daily_ai_cost_cap` |
| Workerها | ورودی‌ها: `apps/api/src/worker.ts` (Agent Worker + Workflow Worker با shutdown نرم)، `src/scheduler.ts`، `src/server.ts`؛ اسکریپت‌های dev/start در `commands.md` |
| رجیستری ابزار | `apps/api/src/modules/ai/ai.tools.ts` با آرایه `TOOLS` و خروجی‌های `ALL_TOOL_NAMES`/`READ_TOOL_NAMES`/`WRITE_TOOL_NAMES` (خطوط 1525–1527)؛ شمارش و نگاشت در فاز ۵ (عدد ۵۵ فرض نشده) |
| موجودی فایل تست | API: ‏49 فایل unit + ‏22 فایل integration + ‏17 فایل تست داخل `src`؛ Web: ‏7 فایل تست + `setup.ts` |

فهرست کامل دستورهای واقعی پروژه در `commands.md` (همین پوشه) استخراج شد.

## ۰.۴ رکورد اجراهای این فاز

همه دستورها read-only بودند (به‌جز ساخت/حذف worktree موقت جدا)، cwd=`/home/user/nexora3` (و برای کپی جدا مسیر worktree)، exit code همه `0`، شمارش تست: نامربوط (هیچ سوییتی در فاز ۰ اجرا نشد — شروع خط پایه تست‌ها فاز ۱ است)، هیچ رازی در خروجی‌ها چاپ نشد.

| دستور | نتیجه |
|---|---|
| `git rev-parse HEAD` / `status --short` / `branch --show-current` / `log` | HEAD=`a822fd7…`، درخت پاک، شاخه `arena/d93a656e-nexora3` |
| `sha256sum` روی آپلودها و آرشیو ریپو، `git show e10:… \| sha256sum` | هش‌ها در جدول ۰.۱؛ هش مرجع تست ناوبری منطبق |
| `git merge-base` / `is-ancestor` / `ls-tree` / `diff --name-status` دو خط | دودستگی و طبقه‌بندی جدول ۰.۲ |
| `git worktree add/remove` در `/tmp` | کپی جدا پاک و همان HEAD؛ حذف تمیز، اثری در چک‌اوت اصلی نماند |

## ۰.۵ وضعیت فاز ۰

| معیار | وضعیت |
|---|---|
| هویت نسخه (HEAD+شاخه+درخت پاک) با شاهد | **PASS** |
| هش آرشیوها و انطباق شناسه گزارش‌شده | **PASS** |
| کپی کاری جدا | **PASS** (worktree موقت، همان HEAD، پاک) |
| مقایسه با مبنای `e10ba81` و طبقه‌بندی اقلام | **PASS** (هر چهار قلم: منتقل‌نشده/واگرا — روی `origin/arena/7a354ff8-nexora3`) |
| آرشیو ۱۷ (.zip) | **NOT RUN** — آرشیو در محیط موجود نیست؛ مقایسه از تاریخچه گیت جایگزین شد |
| اجرای تست/بیلد | **NOT RUN** — طبق ترتیب سند، کار فاز ۱ است |

گام بعدی: **فاز ۱ — خط پایه قابل تکرار** (نصب frozen با `npm ci` جدا، بررسی `@prisma/adapter-pg` و `pino`، احراز ایمنی مقصد دیتابیس تست، generate+migration تست، typecheck/build/unit جداگانه، و اجرای تکی سه شکست گزارش‌شده قبلی).
