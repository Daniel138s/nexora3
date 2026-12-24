# Nexora Round 4 — گزارش اجرا و تأیید

تاریخ: 2026-12-21 · شاخه: `arena/7a354ff8-nexora3`
نسخه مبنای آزموده‌شده: **`467ed6067062bbc6cf4ef4fec09d9bbbc6cc68c3`** (همان نسخه‌ای که سند نام برده است)
کامیت نهایی این مرحله: `136d03c` + کامیت گزارش (پایین)

## پاسخ صریح به سه پرسش

**۱) آیا ادامهٔ پردازش دستیار هنگام خروج و بازگشت «در مرورگر» اثبات شده است؟**
**نه.** در سطح React واقعی اثبات شد: صفحهٔ واقعی `AssistantProductPage` داخل `StrictMode` و با stream کنترل‌شده (barrier، بدون sleep) رندر می‌شود، پس از ارسال از صفحه خارج (unmount) می‌شود، پاسخ در پس‌زمینه ادامه می‌یابد و پس از بازگشت، متن تجمعی و دکمهٔ Stop دیده می‌شود؛ درخواست دوم ساخته نمی‌شود. اما E2E مرورگر **BLOCKED** است: در این محیط هیچ باینری مرورگر (chromium/firefox) نصب نیست، `cdn.playwright.dev` و `playwright.azureedge.net` قابل دسترس نیستند و API زنده روی `:4000` برای smoke وب نیست. بنابراین ادعای «اثبات در مرورگر» نمی‌شود.

**۲) آیا محدودیت زمانی درخواست تا Database و Worker حفظ می‌شود؟**
**تا Database: بله، با شواهد واقعی.** «از فردا فقط برای سه روز» با provider اسکریپت‌شده که `horizonDays: 30` می‌خواهد، در سرور به `{horizonDays: 3, startAfterDays: 1}` تبدیل می‌شود؛ ۱۲ بلاک پیشنهادی همه در روز ۱ می‌افتند، commit فقط بلاک‌های داخل بازه (روز ۱..۳) را در DB می‌نویسد و کمبود ظرفیت داخل بازه به روز چهارم نشت نمی‌کند (۳ تست Integration، `tests/integration/schedule-window-round4.test.ts`).
**تا Worker/replan: نه، اجرا نشد.** تست دوام بازه در worker/replan و retry پس از approval نوشته و اجرا نشده است → این بخش **NOT RUN** است.

**۳) آیا Gate A اجازهٔ ورود به Stage B را می‌دهد؟**
**نه — NO-GO.** دلیل: E2E مرورگر BLOCKED (الزام صریح Gate A)، بخش Worker/replan بازه NOT RUN، و تصمیم‌های باز A2 (hard/soft، ثبات تست وابسته به ساعت). در نتیجه **Stage B شروع نشد**.

---

## ۱. مبنا و وضعیت Git
- HEAD شروع: `467ed60` = نسخهٔ نام‌برده در سند ✓ (تغییرات Round 3 موجود بود).
- `Nexora-Round4-Agent.zip` در پیوست‌ها **وجود ندارد**؛ فایل‌ها مستقیم ارسال شده‌اند: `Nexora-Round4-FA.md`, `Nexora-Round3-FA (1).md`, `chat-run-navigation-independent.test.ts`, `schedule-start-independent.test (3).ts`, `schedule-constraints-round3.test (2).ts`.
- SHA256 سه فایل مستقل: `603a7b314f417df2f3449c05ddc0ee8f53cb96890134bab24db98311575f8435` (وب) — `e239f8dc3774216e03085a1b93ba5c4d0367db073efda035adc3ffcf6e6b3fd2` — `39a8723cf5e7e83c56edf88a5f58c74033ccff409ac2af8a7474225b6bcd660a` (پس از کار، بدون تغییر).
- هر سه فایل مستقل بدون هیچ ویرایشی اجرا شدند. تنها تغییر پیکربندی: `apps/web/vitest.config.ts` الگوی include به `tests/**/*.test.ts` هم گسترش یافت (فایل `.ts` مستقل قبلاً کشف نمی‌شد).

## ۲. نقص‌هایی که واقعاً بازتولید شدند (A0)
Baseline وب قبل از اصلاح: فایل مستقل `chat-run-navigation-independent.test.ts` **۰/۲ قرمز**:
```
AssertionError: expected [ '' ] to include 'half'
AssertionError: expected { conversationId: null, …(6) } to match object { active: true, answer: 'half' }
```
به‌علاوه چهار نقص ساختاری که در کد دیده و سپس با تست پوشش داده شد:
1. `useEffect(() => { resetChatRuns(); }, [user?.id])` در صفحه → **reset روی mount/remount**.
2. `subscribeChatRun` پیش از وجود run، listener را دور می‌ریخت.
3. کلید `pending` به `conversationId` واقعی نگاشت نمی‌شد → Stop/lookup با شناسهٔ واقعی کار نمی‌کرد.
4. `chooseConversation`/`newChat` با `runState.active` قفل می‌شد و run تمام‌شده بلافاصله پاک می‌شد (پاسخ پس‌زمینه گم می‌شد).

## ۳. علت ریشه‌ای
- مالکیت اجرا در React بود (state صفحه + abort در unmount).
- رجیستری run فقط «کلید ارسال» را می‌شناخت؛ subscription‌ها به وجود run گره خورده بودند.
- چرخهٔ عمر (reset) به mount گره خورده بود، نه به تغییر واقعی هویت.

## ۴. تغییرات واقعی کد محصول
- `apps/web/src/features/assistant/chat-run-manager.ts` (بازنویسی): hub اشتراک به‌ازای کلید (subscribe قبل از start معتبر، StrictMode-safe)، نگاشت alias از `pending` به `conversationId` واقعی (Stop و lookup با شناسهٔ واقعی)، `stopChatRun` فقط برای همان گفتگو، delimiter دیرهنگام نادیده، فیدبک با `reason` قابل بومی‌سازی، `setChatRunIdentity` به‌عنوان مالک ماندگار، شمارش run مستقل از alias.
- `apps/web/src/components/assistant/assistant-run-scope.tsx` (جدید) + `src/app/(app)/layout.tsx`: هویت واقعی (`userId:workspaceId`) در shell احراز‌شده؛ حالت loading به‌عنوان logout تفسیر نمی‌شود؛ خروج فقط runها را پاک می‌کند.
- `apps/web/src/components/product/assistant-page.tsx`: حذف reset روی mount، کلید از قرارداد مشترک، باز کردن قفل تغییر گفتگو، حفظ پاسخ run تمام‌شده تا جایگزینی با نسخهٔ ذخیره‌شده، بومی‌سازی فیدبک.
- `apps/api/src/modules/ai/chat/schedule-start-window.ts`: تشخیص مدت‌های متعارض (`ambiguous_duration`، بدون انتخاب بیشینه)، اصلاح صریح («۳ روز، نه، ۵ روز» → ۵)، سقف پایان بازه (`beyond_horizon`)، پشتیبانی «برای سه روز» و اعداد واژه‌ای فارسی، حفظ offset صفر، رد مدت صفر.
- `apps/api/src/modules/ai/chat/chat.core.ts`: محاسبهٔ `endAfterDays` سمت سرور از duration/end و حذف `horizonDays`/`endAfterDays` مدل.
- `apps/api/src/modules/ai/ai.tools.ts`: پارامتر `endAfterDays` در `propose_schedule` و بستن افق برنامه به آخرین روز مجاز.

## ۵. فایل‌های تغییرکرده
```
apps/web/src/features/assistant/chat-run-manager.ts        (بازنویسی)
apps/web/src/components/assistant/assistant-run-scope.tsx  (جدید)
apps/web/src/app/(app)/layout.tsx                          (AssistantRunScope)
apps/web/src/components/product/assistant-page.tsx         (سیم‌کشی)
apps/web/vitest.config.ts                                  (include .test.ts)
apps/web/tests/chat-run-navigation-independent.test.ts     (فایل مستقل، بدون تغییر)
apps/web/tests/chat-run-manager.test.tsx                   (تست عامل)
apps/web/tests/assistant-page-run-continuity.test.tsx      (تست کامپوننت واقعی، جدید)
apps/api/src/modules/ai/chat/schedule-start-window.ts
apps/api/src/modules/ai/chat/chat.core.ts
apps/api/src/modules/ai/ai.tools.ts
apps/api/tests/unit/schedule-round4.test.ts                (جدید)
apps/api/tests/integration/schedule-window-round4.test.ts  (جدید)
docs/ai-quality/round4-verification.md                     (این فایل)
```

## ۶. نتایج تست‌ها (قبل → بعد)
| مجموعه | فرمان | قبل | بعد |
|---|---|---|---|
| فایل مستقل وب | `apps/web: vitest run tests/chat-run-navigation-independent.test.ts` | **0/2 FAIL** | **2/2 PASS** |
| فایل مستقل ۹ assertion | `apps/api: vitest run tests/unit/schedule-start-independent.test.ts` | 9/9 PASS | **9/9 PASS** |
| فایل مستقل Round 3 | `vitest run tests/unit/schedule-constraints-round3.test.ts` | 18/18 PASS | **18/18 PASS** |
| رگرسیون‌های جدید Round 4 (unit) | `vitest run tests/unit/schedule-round4.test.ts` | **0/5 FAIL** | **5/5 PASS** |
| پنجرهٔ درخواست روی مسیر واقعی | `vitest run tests/integration/schedule-window-round4.test.ts` | **0/5 FAIL** | **5/5 PASS** |
| کل بک‌اند | `vitest run` (isolated PG) | 2000/2000 | **2010/2010 · 136 فایل** |
| acceptance + e2e | `vitest run tests/acceptance tests/e2e` | 44/44 | **44/44 (6 فایل)** |
| benchmark/prefetch/dialogue | `vitest run tests/unit/ai-conversation-quality-benchmark.test.ts tests/unit/chat-prefetch.test.ts tests/unit/dialogue-intelligence.test.ts` | — | **57/57** |

فرمان استاندارد: `TEST_DATABASE_DISPOSABLE=1 SKIP_DB_MIGRATE=1 TEST_DATABASE_URL="postgresql://<user>@127.0.0.1:5432/nexora_test?schema=public"`.

## ۷. تست‌های مستقل و مکمل Chat Run Manager
- مستقل: **2/2 PASS** (بدون ویرایش).
- عامل (تست خودم، مکمل): **11/11 PASS** — جریان پس از unsubscribe، بازپخش متن، رد ارسال تکراری، Stop صریح + نادیده‌گرفتن delta دیرهنگام، ساخت یک‌بارهٔ گفتگو، خطا روی همان نوبت + retry، ایزوله بودن دو گفتگو، Stop قبل از resolve شدن create، عدم نشت delta بین گفتگوها، نادیده‌گرفتن پاسخ قدیمی پس از retry، پاک‌سازی با تغییر هویت.
- کامپوننت واقعی (`StrictMode` + router mocks + stream کنترل‌شده): **3/3 PASS** — خروج در میانهٔ استریم، بازگشت و دیدن متن نیمه‌کاره + Stop، تکمیل در پس‌زمینه و نمایش پاسخ نهایی، عدم ارسال دوباره.
- کل وب: `vitest run` → **35/35 PASS در ۹ فایل**؛ `tests/pages.test.tsx` **BLOCKED** (به API زنده روی `:4000` نیاز دارد).

## ۸. شواهد Browser E2E
**BLOCKED.** علت دقیق: نبود باینری مرورگر در سندباکس و عدم دسترسی به CDN دانلود Playwright (`curl -sI https://cdn.playwright.dev/` بی‌پاسخ، `playwright.azureedge.net` خطای اتصال)؛ API روی `:4000` نیز بالا نیست.
فرمان بازتولید در محیط دارای مرورگر:
```bash
npx playwright install chromium
E2E_BASE_URL=http://localhost:3000 npx playwright test tests/e2e/assistant-navigation.spec.ts
```
(اسپک مذکور باید با provider کندِ کنترل‌شده و backend واقعی نوشته شود؛ در این محیط قابل اجرا نبود.)

## ۹. شواهد Database و Worker
- DB (اجرا شده): پیشنهاد ذخیره‌شده `{"horizonDays":3,"startAfterDays":1}`؛ ۱۲ بلاک فقط در روز ۱؛ `POST /my-work/plans/:id/commit` → همهٔ `scheduleBlock`ها داخل روز ۱..۳؛ سناریوی کمبود ظرفیت (۸ تسک ۶۰ دقیقه‌ای، ۱۲۰ دقیقه در روز) هیچ بلاکی بیرون بازه تولید نکرد.
- Worker/replan (اجرا نشده): **NOT RUN** — تست دوام بازه پس از approval + اجرای worker + retry و «بدون اثر تکراری» نوشته نشد.

## ۱۰. Typecheck و Build
- `apps/web: tsc --noEmit` → **PASS**
- `apps/web: npm run build` → **PASS** (exit 0، همهٔ مسیرها prerender شدند)
- typecheck بک‌اند در قالب اجرای تست‌ها + build پروژه: **NOT RUN** به‌صورت جداگانه.

## ۱۱. وضعیت A0..A3
| بخش | وضعیت |
|---|---|
| A0 منطق/React | **PASS** (مستقل 2/2، عامل 11/11، کامپوننت 3/3) |
| A0 مرورگر | **BLOCKED** |
| A1 temporal | **PASS** (۹/۹ + ۱۸/۱۸ بدون تغییر) |
| A2 قرارداد بازه | **PARTIAL — PASS تا DB**؛ Worker/replan **NOT RUN** |
| A3 رگرسیون‌ها | **PARTIAL** — مدت متعارض، اصلاح صریح، پایان خارج از افق، offset صفر، مدت صفر، پنجرهٔ سه‌روزه، کمبود ظرفیت: PASS؛ تست ساعت‌وابسته `scheduling-verification` و DST تثبیت نشده؛ hard/soft تصمیم‌گیری نشده |

## ۱۲. تصمیم Gate A
**NO-GO.** الزام E2E مرورگر BLOCKED، Worker/replan بازه NOT RUN، تصمیم hard/soft باز، تست ساعت‌وابسته تثبیت‌نشده.

## ۱۳. وضعیت Stage B
**NOT STARTED** (طبق سند، فقط با GO مستند مجاز است).

## ۱۴. محدودیت‌ها و کارهای باقی‌مانده
1. Browser E2E با backend واقعی و provider کند.
2. تست دوام بازه در worker/replan + retry بدون اثر تکراری.
3. تصمیم مستند hard/soft و اجباری‌کردن آن در مسیر دستی.
4. تثبیت تست `scheduling-verification` با ساعت ثابت.
5. `pages.test.tsx` نیازمند API زنده.
6. یکپارچه‌سازی مسیر `propose_reschedule`/draft با `endAfterDays` (فقط `propose_schedule` بسته شد).

## ۱۵. کامیت نهایی
`136d03c` (A0) و کامیت گزارش پس از آن؛ SHA کامل در `git log` شاخه ثبت است.

## ۱۶. وضعیت Git
`git status --short` پس از کامیت تمیز است؛ هیچ تغییر کاربر حذف نشده و هیچ فایل مستقل ویرایش نشده است.
