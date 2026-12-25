# R6.2 Closure — شواهد اصلاح Chat Continuity (مأموریت ۲)

- مبنا: HEAD `a0992405`، شاخه `arena/d93a656e-nexora3`. **Gate A: NO-GO** (بدون تغییر).
- تطبیق با Closure v16: آن سند HEAD‏ `e10ba81f…` با ماژول Chat Run Manager را انتظار داشت؛ این HEAD فاقد `chat-run-manager.ts` است (شاخه موازی، هرگز merge نشده). طبق سند مأموریت توکن، Manager ساخته/کپی نشد و تنها فایل محصول مجاز `assistant-page.tsx` بود؛ ایده Manager به‌صورت store صفحة‌محلی داخل همان فایل پیاده شد.

## RED واقعی (قبل از اصلاح)

| اجرا | نتیجه |
|---|---|
| `npx vitest run tests/assistant-page-closure-independent.test.tsx` (تست جدید) | exit 1 — ‏5 failed / 5 |
| `npx vitest run tests/phase4-r62-head-audit.test.tsx` (دست‌نخورده، sha256 ‏`c2a07d81…`) | 13 passed / 8 failed (21) |
| سوئیت کامل وب (خط مبنا) | 27 passed / 8 failed / 14 skipped |

شکست‌ها رفتاری بودند (نه setup): نبود شناسه پایدار per-stream، بلوکه‌شدن سوییچ مکالمه هنگام stream، قفل سراسری stop/submit، و نشت متن/draft بین scopeها.

## علت ریشه‌ای — `assistant-page.tsx` در `a0992405`

- state تک‌اجرای سراسری: `streamedAnswer`/`pendingQuestion` (خطوط 245–246)، `abortControllerRef` تکی (268)، قفل سراسری `submitInFlightRef` (274).
- گارد `chat.isPending` در submit (482) و `busy = chat.isPending || createConversation.isPending` (734) → ناوبری هنگام stream قفل می‌شد؛ `newChat`/`chooseConversation` هنگام busy ‏early-return می‌کردند (583/599).
- abort هنگام unmount (384) → زنجیره create→stream قطع و احتمال resend.
- نبود افکت سوییچ کاربر؛ در سوییچ workspace، catch درflight بدون قید scope، draft را در scope جدید restore می‌کرد.

## اصلاح (فقط `assistant-page.tsx`)

- `ChatRunRecord` به‌ازای هر send/regenerate در `runsRef` ثبت می‌شود: `runId` پایدار یکتا + `AbortController` اختصاصی، **هنگام شروع و قبل از هر await**؛ ردیف‌های pending/streaming با همان runId ‏(`key` و `data-run-id`) رندر می‌شوند.
- نمایش مکالمه دیده‌شده از run همان slot مشتق می‌شود؛ delta فقط در همان run نوشته می‌شود و settle پس‌زمینه، draft/feedback slot دیده‌شده را لمس نمی‌کند.
- ناوبری فقط هنگام `creating` (ساخت مکالمه) قفل است؛ هنگام `streaming` آزاد است (S1/S2a/S3). گارد submit/regenerate ‏per-slot است (دابل‌سامیت همان مکالمه ممنوع، سایر مکالمات آزاد).
- سوییچ workspace و کاربر: runهای scope قبلی drop+abort می‌شوند و view/draft/feedback پاک می‌شود؛ رویدادهای دیررس scope قبلی سایلنت‌اند (نه selection، نه stream، نه restore).
- حذف abort-on-unmount: زنجیره create→stream بدون mount ادامه دارد و resend نمی‌شود (S5a)؛ remount تمیز است (partial خیالی ندارد) و پاسخ نهایی از history پایدار خوانده می‌شود.

## GREEN (بعد از اصلاح)

| دستور | exit | نتیجه |
|---|---|---|
| `npx vitest run tests/assistant-page-closure-independent.test.tsx` | 0 | 5/5 — sequential، S3، S4، S5b-user، S5b-workspace |
| `npx vitest run tests/phase4-r62-head-audit.test.tsx` | 1 | 20 passed / 1 failed (C3-1، پایین) |
| هر دو فایل با هم | 1 | 25 passed / 1 failed (26) |
| سوئیت کامل وب (`npx vitest run`) | 1 | 39 passed / 1 failed / 14 skipped (قبل: 27/8/14) |
| `npm run typecheck` | 0 | — |
| `npm run build` | 0 | — |
| `git diff --check` | 0 | — |

تست مستقل از هوک‌های واقعی (`useCreateConversation`/`useChat` ماژول واقعی) استفاده می‌کند و فقط transport ‏(`@/lib/api/client`) و contextهای shell دابل‌اند؛ AbortSignal واقعی الزامی است و نبودنش تست را fail می‌کند. سوییچ کاربر با همان رفتاری شبیه‌سازی شد که اپ واقعی دارد (`queryClient.clear()` در logout — ‏`auth-context.tsx:38`)، بدون remount صفحه.

## C3-1 — یک assertion ردِ باقی‌مانده (آرتیفکت دابل، مستند)

دو assertion اول C3-1 پاس‌اند: stream شروع نشد و draft برنگشت. assertion سوم (`queryByText("askMidCreate")`) روی `<strong>` عنوان سایدبار می‌افتد: دابل فاز ۴ فهرست مکالمات را بر اساس workspace scope نمی‌کند و مکالمه دیرساخته‌شده را با عنوان متن پیام وارد فهرست سراسری دابل می‌کند؛ صفحه ناگزیر آن را رندر می‌کند. در API واقعی فهرست conversations ‏scope‌شده است (queryKey شامل workspace + اسکوپ سرور) و چنین عنوانی در scope جدید وجود ندارد؛ تست مستقل scoped ‏(S5b-workspace) همین را اثبات می‌کند (ساخت فقط در bucket مقصد، صفر پیام در scope قبلی). رفع این یک assertion نیازمند scoped‌کردن دابل داخل تست موجود است که Closure v16 آن را فریز کرده است؛ تست عمداً دست نخورد (SHA-256 قبل/بعد یکسان) و تصمیم با مالک است.

## محدودیت‌ها و موارد باز

- Store صفحة‌محلی است: پس از unmount/remount، deltaهای جزئی یک run در جریان re-attach نمی‌شوند (پاسخ نهایی از history می‌آید). Manager ماژولی مستقل از mount، خارج از مجوز این مأموریت است.
- Browser E2E واقعی: **NOT RUN / BLOCKED** (نصب مرورگر و egress در sandbox ممکن نیست؛ همان بلوکر فاز ۲).
- گزارش HTTP 500: بدون تغییر، بدون بازتولید؛ باز می‌ماند.
- Backend/AI/routing/tools: دست نخورده (مجوز مأموریت ۲ فقط Continuity بود).
- سنجش توکن پس از اصلاح: مسیر API بدون تغییر (`git diff HEAD -- apps/api` خالی)؛ «سلام» بایت‌به‌بایت یکسان (23,868 توکن تخمینی) و بقیه سناریوها در حد ±2٪ ناشی از انباشت داده مصنوعی DB بین دو جلسه ضبط — جزئیات در `audit/nexora-token-r62/token-report-fa.md`.

## فایل‌های تغییریافته

- `apps/web/src/components/product/assistant-page.tsx` — اصلاح (تنها فایل محصول)
- `apps/web/tests/assistant-page-closure-independent.test.tsx` — جدید (افزودی)
- `docs/ai-quality/round6-2-closure.md` — همین سند
- `audit/nexora-token-r62/` — شواهد مأموریت ۱ و ۲ (خارج از محصول؛ شامل `SHA256SUMS.txt`)
