# Nexora Round 5 — گزارش اجرا و دروازهٔ A

تاریخ: 2026-12-21 · شاخهٔ `arena/7a354ff8-nexora3`
مبنای آزموده‌شده: **`77893f714f7ad6bf25a97b085d8b09369a42a69b`** = نسخهٔ بازبینی‌شدهٔ Round 5 (HEAD در شروع کار، تأیید شد)

> **محدودیت سند:** متن دستور Round 5 که در اختیار این اجرا قرار گرفت، در بخش **A2.1** قطع شده است. بخش‌های A2.2 به بعد و کل Stage B در سند موجود نیستند؛ آنچه انجام شد بر پایهٔ بخش‌های موجود Round 5 + الزامات باقی‌ماندهٔ Round 3/4 است. این موضوع در بخش ۱۴ ثبت شده است.

## پاسخ صریح سه پرسش

**۱) آیا ادامهٔ پردازش هنگام خروج/بازگشت «در مرورگر» اثبات شد؟** **نه.** در سطح کامپوننت واقعی (صفحهٔ واقعی `AssistantProductPage`، `StrictMode`، stream با barrier قطعی، تعامل واقعی کاربر) اثبات شد و سه نقص واقعی مولد آن پیدا و رفع شد؛ اما E2E مرورگر **BLOCKED** است و دروازهٔ A بدون آن باز نمی‌شود. مسیر اجرا آماده و کامیت شده است (`apps/web/e2e/assistant-continuity.spec.ts`، `scripts/e2e-assistant.sh`، ورک‌فلوی دستی `e2e-assistant.yml`).

**۲) آیا پنجرهٔ زمانی درخواست تا DB و Worker حفظ شد؟** **تا DB: بله.** پنجره در `propose_schedule` اعمال می‌شود، در `input` پیشنهاد ذخیره می‌شود و `commit` همان `storedInput.data.horizonDays` را دوباره به planner می‌دهد؛ Integration واقعی نشان داد ۱۲ بلاک فقط در روزهای مجاز، commit فقط داخل بازه، و کمبود ظرفیت بدون نشت به روز چهارم. **Worker/Replan/Retry پس از approval: NOT RUN** (تست نوشته و اجرا نشد).

**۳) آیا Gate A اجازهٔ Stage B می‌دهد؟** **نه — NO-GO.** دلایل: E2E مرورگر BLOCKED، Worker/Replan بازه NOT RUN، تصمیم hard/soft باز. **Stage B شروع نشد.**

---

## ۱. مبنا، Git و یکپارچگی تست‌های مستقل
- شاخه: `arena/7a354ff8-nexora3` · HEAD شروع: `77893f7` · تغییرات Round 4 موجود ✓ · تغییر کاربر دیگری دور ریخته نشد.
- `Nexora-Round4-Agent.zip`/Round 5 در پیوست‌ها موجود نبود؛ متن دستور در پیام آمده و ناقص است (بخش ۱۴).
- هش سه فایل مستقل (قبل و بعد یکسان):
  - `chat-run-navigation-independent.test.ts` → `603a7b31…8435`
  - `schedule-start-independent.test.ts` → `e239f8dc…3fd2`
  - `schedule-constraints-round3.test.ts` → `39a8723c…660a`
- هیچ‌کدام ویرایش/کپی/حذف نشدند؛ کشف آن‌ها در وب تنها با گسترش الگوی include در `vitest.config.ts` (بدون تغییر فایل تست) ممکن شد.

## ۲. نقص‌های واقعاً بازتولیدشده

| # | نقص | شاهد قبل از اصلاح |
|---|---|---|
| 1 | **قفل سراسری ناوبری** (A0.1): «گفتگوی جدید»، انتخاب گفتگو و History با `disabled={busy}` که `busy = runState.active ‖ creating` است | کد واقعی صفحه (خطوط ۶۰۴/۶۱۲/۶۳۹/۶۵۵/۶۹۴) — در حین استریم همه غیرفعال |
| 2 | **اشغال دائمی شکاف pending** (A0.2): پس از تخصیص `c1`، `startChatRun` روی کلید `pending` برای گفتگوی جدید `false` برمی‌گرداند | `tests/chat-run-identity-lifecycle.test.tsx` → **۲ از ۴ قرمز** (`expected false to be true`) |
| 3 | **ربایش انتخاب کاربر** (A0.3): افکت همگام‌سازی با snapshot قدیمی، پس از کلیک روی گفتگوی B کاربر را به A برمی‌گرداند | تست کامپوننت C1: بعد از کلیک B بدنه هنوز «Alpha history» را نشان می‌داد |

## ۳. علت ریشه‌ای
1. یک flag واحد (`busy`) هم‌زمان برای «ارسال/ساخت گفتگو» و «ناوبری» استفاده می‌شد.
2. هویت run با «کلید lookup قابل تغییر» یکی شده بود؛ انتقال به شناسهٔ واقعی، کلید pending را آزاد نمی‌کرد.
3. افکت همگام‌سازی، state گرفته‌شده برای کلید قبلی را می‌خواند و adoption را به «زمینهٔ pending» محدود نمی‌کرد.

## ۴. تغییرات واقعی محصول
- `apps/web/src/features/assistant/chat-run-manager.ts`
  - رجیستری `Set<Run>` + `index: Map<key, Run>`؛ `originKey` ثابت برای هر run.
  - `bindConversation`: ثبت alias شناسهٔ واقعی و **آزادسازی شکاف pending**.
  - `listenersFor` همیشه hub مبدأ را شامل می‌شود → اشتراک‌های قبلی زنده می‌مانند.
  - `resolveForRead` برای خواندن/Stop/clear (run از طریق origin هم پیدا می‌شود) و `resolve` سختگیرانه فقط برای گیت ارسال.
  - `trackedChatRunCount` بر اساس رجیستری (بدون تورم alias).
- `apps/web/src/components/product/assistant-page.tsx`
  - تفکیک state: `creatingConversation` (ساخت گفتگو) از `runState.active` (پاسخ در جریان)؛ ناوبری/Hxistory فقط با `creatingConversation` غیرفعال می‌شود؛ Composer نیز فقط هنگام ساخت گفتگو disabled است.
  - افکت همگام‌سازی: خواندن `getChatRunState(runKey)` (بدون snapshot کهنه) و adoption فقط در «زمینهٔ pending» → انتخاب صریح کاربر هرگز بازنویسی نمی‌شود.
- `apps/api/src/modules/ai/chat/schedule-start-window.ts`
  - `toDayCount` مشترک (رقم لاتین/فارسی/عربی و عدد واژه‌ای) برای مدت و offset.
  - الگوی offset واژه‌ای («پنج روز دیگه») و مدت واژه‌ای («برای سه روز») با نگهبان منفی برای «دیگه/بعد».
- E2E: `apps/web/e2e/assistant-continuity.spec.ts`, `apps/web/e2e/README.md`, `scripts/e2e-assistant.sh`, `.github/workflows/e2e-assistant.yml`, و `exclude: ["e2e"]` در `apps/web/tsconfig.json` (تا typecheck/build محصول دست‌نخورده بماند).

## ۵. فایل‌های تغییرکرده
```
apps/web/src/features/assistant/chat-run-manager.ts
apps/web/src/components/product/assistant-page.tsx
apps/api/src/modules/ai/chat/schedule-start-window.ts
apps/web/tests/chat-run-identity-lifecycle.test.tsx        (جدید)
apps/web/tests/assistant-conversation-switching.test.tsx   (جدید)
apps/web/tests/assistant-page-run-continuity.test.tsx      (نام‌گذاری اصلاح شد)
apps/api/tests/unit/schedule-round4.test.ts                (۵ تست جدید)
apps/web/e2e/assistant-continuity.spec.ts                  (جدید)
apps/web/e2e/README.md · scripts/e2e-assistant.sh · .github/workflows/e2e-assistant.yml (جدید)
apps/web/tsconfig.json · apps/web/vitest.config.ts
docs/ai-quality/round5-verification.md
```

## ۶. نتایج تست‌ها (واقعی، این اجرا)
| مجموعه | فرمان | نتیجه |
|---|---|---|
| فایل مستقل وب | `apps/web: vitest run tests/chat-run-navigation-independent.test.ts` | **2/2 PASS** |
| چرخهٔ هویت run (جدید) | `vitest run tests/chat-run-identity-lifecycle.test.tsx` | **قبل: 2/4 FAIL → بعد: 4/4 PASS** |
| جداول گفتگو (جدید) | `vitest run tests/assistant-conversation-switching.test.tsx` | **قبل: 3/3 FAIL → بعد: 3/3 PASS** |
| مدیر اجرا | `vitest run tests/chat-run-manager.test.tsx` | **11/11 PASS** |
| کامپوننت remount | `vitest run tests/assistant-page-run-continuity.test.tsx` | **3/3 PASS** |
| کل وب | `vitest run` | **42 passed / 14 skipped**؛ `pages.test.tsx` BLOCKED (نیازمند API زنده) |
| مستقل ۹ assertion + Round 3 | `apps/api: vitest run tests/unit/schedule-start-independent.test.ts tests/unit/schedule-constraints-round3.test.ts` | **9/9 و 18/18 PASS** |
| رگرسیون زمانی | `vitest run tests/unit/schedule-round4.test.ts` | **10/10 PASS** (شامل ۵ تست جدید Round 5) |
| پنجرهٔ درخواست | `vitest run tests/integration/schedule-window-round4.test.ts` | **5/5 PASS** |
| دامنهٔ تاریخ | `vitest run tests/integration/schedule-date-scope.test.ts` | **5/5 PASS** |
| کل بک‌اند | `vitest run` (PG ایزوله) | **2015/2015 PASS · 136 فایل** |

## ۷. تست‌های مستقل Manager
فایل مستقل **2/2** (بدون تغییر) و تست مکمل عامل **15/15** (۱۱ قبلی + ۴ چرخهٔ هویت). سناریوهای پوشش‌داده‌شده: pending→conversation در حین استریم، آزادسازی شکاف برای گفتگوی جدید دوم، ایزوله بودن متن دو گفتگو، Stop فقط روی هدف، تکمیل A بدون پاک‌کردن B، اشتراک پیش از ساخت run، خطا/retry، logout/هویت.

## ۸. شواهد Browser E2E
**BLOCKED، نه PASS.** وضعیت محیط: هیچ باینری مرورگر نصب نیست، `cdn.playwright.dev` و `playwright.azureedge.net` در دسترس نیستند، و `@playwright/test` وابستگی این workspace نیست.
مسیر آماده‌شده: `apps/web/e2e/assistant-continuity.spec.ts` (E2E-01/02/03/05/10 روی UI، مسیر واقعی API و بررسی DB برای نبود پیام تکراری) + `scripts/e2e-assistant.sh` + ورک‌فلوی `workflow_dispatch` با `npx playwright install --with-deps chromium`.
پیش‌نیاز ناقص: provider «کند و کنترل‌پذیر» در فرایند واقعی API فقط با یک سوئیچ صرفاً-تست در `providers/index.ts` ممکن است؛ چون تغییر کد محصول است، اضافه نشد و به‌عنوان مانع ثبت شد. اکنون فقط `AI_PROVIDER=mock` (پاسخ فوری) موجود است.

## ۹. شواهد Database و Worker
- DB (اجراشده): پیشنهاد `{horizonDays: 3, startAfterDays: 1}`؛ همهٔ بلاک‌ها داخل روز ۱..۳؛ `commit` فقط داخل بازه؛ سناریوی کمبود ظرفیت بدون نشت.
- دوام در commit (شاهد کد + تست قبلی): `scheduling.service.ts` در commit از `storedInput.data.horizonDays` استفاده می‌کند (پنجره از پیشنهاد ذخیره‌شده به DB منتقل می‌شود).
- Worker/Replan/Retry پس از approval: **NOT RUN**.

## ۱۰. Typecheck و Build
- `apps/web: tsc --noEmit` → **PASS** (پس از exclude کردن `e2e`)
- `apps/web: npm run build` → **PASS** (exit 0)
- typecheck/build بک‌اند به‌صورت جداگانه: **NOT RUN**

## ۱۱. وضعیت A0..A3
| بخش | وضعیت |
|---|---|
| A0.1 قفل ناوبری | **PASS** (تست C1 دکمه‌ها را در حین استریم فعال می‌بیند) |
| A0.2 چرخهٔ هویت | **PASS** (۴/۴ تست اختصاصی) |
| A0.3 ربایش state | **PASS** (باگ بازتولید و رفع شد؛ C1) |
| A0.4 حفظ بهبودهای Round 4 | **PASS** (۳/۳ remount + ۱۱/۱۱ manager + ۲/۲ مستقل) |
| A0.5 سناریوهای کامپوننت | **PARTIAL**: C1/C2/C3 کامل؛ C4/C5/C8/C9/C10 فقط در سطح manager؛ C6/C7 در سطح remount |
| A0.6/Browser E2E | **BLOCKED** |
| A1 زمانی | **PASS** (شامل اعداد واژه‌ای start/duration، ریاضی فراگیر، مرز ۳۰، مدت متعارض، اصلاح صریح، مدت صفر) |
| A2 پنجره | **PARTIAL**: تا DB PASS؛ Worker/Replan NOT RUN |
| A3 رگرسیون‌ها | **PARTIAL**: DST، تست ساعت‌وابسته، hard/soft باز |

## ۱۲. تصمیم Gate A
**NO-GO** — الزامات اجباری باقی‌مانده: Browser E2E (BLOCKED)، Worker/Replan durability (NOT RUN)، تصمیم hard/soft.

## ۱۳. وضعیت Stage B
**NOT STARTED** (فقط با GO مستند مجاز است).

## ۱۴. محدودیت‌ها و تصمیم‌های باز
1. متن دستور Round 5 در A2.1 قطع شده؛ الزامات A2.2+ و Stage B در دسترس نبود.
2. Browser E2E: نیازمند محیط با مرورگر + provider کندِ صرفاً-تست (تصمیم مالک محصول لازم است).
3. Worker/Replan durability و idempotency پس از approval: تست نوشته و اجرا نشده.
4. hard/soft deadline و تست ساعت‌وابستهٔ `scheduling-verification` بدون تصمیم.
5. `pages.test.tsx` نیازمند API زنده.

## ۱۵. کامیت
پس از این گزارش: `round5(A0,A1): ...` روی `arena/7a354ff8-nexora3` (SHA در `git log` و پاسخ نهایی).

## ۱۶. وضعیت Git
`git status --short` پس از کامیت تمیز است؛ `git diff --check` بدون خطا؛ هش سه فایل مستقل بازبینی و بدون تغییر.
