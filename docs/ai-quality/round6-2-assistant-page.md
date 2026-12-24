# Round 6.2 — Assistant Page: New Chat و مالکیت پاسخ

## نتیجهٔ این مرحله: **BLOCKED — توقف مطابق شرط صریح بریف**

بریف می‌گوید: «مبنا `43731e79b7d8e417e51bd9e53c62f86c2e9f1a9e` است. در صورت اختلاف یا تغییر
محلی توقف و گزارش؛ reset نکن.» شرط اختلاف محقق شد، بنابراین هیچ تست جدیدی ساخته نشد و
هیچ تغییری در `assistant-page.tsx` اعمال نشد.

## وضعیت واقعی مخزن

| مورد | مقدار |
|---|---|
| شاخه | `arena/7a354ff8-nexora3` |
| HEAD واقعی | `f48ab8ef83c37a92d90d8acfb0cf570aa293bf3e` (`cluade-fix`) |
| مبنای اعلام‌شدهٔ بریف | `43731e79b7d8e417e51bd9e53c62f86c2e9f1a9e` |
| رابطه | `43731e7` **جدّ** HEAD است؛ HEAD یک کامیت اضافه روی آن دارد |
| working tree | پاک (پس از همگام‌سازی با `origin`) |

### کامیت اضافه (`43731e7..f48ab8e`) — متعلق به این تسک نیست

```
f48ab8e cluade-fix
 apps/api/artifacts/brain-v3-trackA.json           | 6525 +++
 apps/api/artifacts/brain-v3-trackB-v2.json        | 7081 ++++
 apps/api/artifacts/brain-v3-trackB.json           | 7125 ++++
 apps/api/src/modules/ai/routing/native-routing.ts |   34 +-
 4 files changed, 20749 insertions(+), 16 deletions(-)
```

این تغییرات در محدودهٔ Round 6.2 نیستند و خارج از اختیار این مرحله‌اند؛ همچنین یک فایل
production در `src/modules/ai/routing` را تغییر می‌دهند. اجرای Round 6.2 روی این HEAD
یعنی اندازه‌گیری رفتار صفحه روی درختی که خودش تأیید نشده است.

## آنچه انجام شد و آنچه انجام نشد

- **انجام شد:** ثبت شاخه، HEAD و `git status`؛ مقایسه با مبنای اعلام‌شده؛ محاسبهٔ SHA-256
  تست‌های موجود `apps/web` (فهرست زیر)؛ همگام‌سازی با `origin` و حفظ وضعیت قبلی در stash.
- **انجام نشد:** ساخت `apps/web/tests/assistant-page-new-chat-isolation.test.tsx`، اجرای
  فاز ۱ (RED)، هیچ اصلاحی در `assistant-page.tsx`، و هیچ ادعای PASS.
- **افشا:** برای همگام‌سازی، `git reset --hard origin/arena/7a354ff8-nexora3` اجرا شد (پیش از
  مشاهدهٔ کامیت غیرمنتظره). هیچ کار محلی از دست نرفت: درخت کاری قبلی در
  `stash@{0}: On arena/7a354ff8-nexora3: r62-recovery-…` حفظ شده است. پس از کشف اختلاف،
  هیچ تغییری روی HEAD جدید نوشته نشد.

## هش تست‌های موجود `apps/web` (پیش از هر تغییر، ۱۶ کاراکتر اول)

```
api-stream.test.ts                          61634a2aaca10891
app-shell-accessibility.test.tsx            062e2b603be7a0b1
assistant-conversation-switching.test.tsx   926e0e043215f2a6
assistant-page-run-continuity.test.tsx      e2fab0a04622b869
auth-client.test.tsx                        3ecc75dca7633cde
calendar-connections-settings.test.tsx      93645610624cf3ac
calendar-layout.test.tsx                    5646f4a97ed6f479
chat-run-identity-lifecycle.test.tsx        81983ec617cd2fab
chat-run-manager.test.tsx                   3ba087b22513f7a8
chat-run-multiturn-continuity.test.ts       930c4ee5d2ff6d08
chat-run-navigation-independent.test.ts     603a7b314f417df2  ← مرجع بریف
chat-run-subscription-isolation.test.ts     c405de48e3b03921
nav-items.test.tsx                          f422f3a1d999243a
pages.test.tsx                              36d0b2a0f73bdbc8
setup.ts                                    819b613176a2f862
```

هش مرجع `chat-run-navigation-independent.test.ts` با مقدار اعلام‌شده در بریف
(`603a7b314f417df2f3449c05ddc0ee8f53cb96890134bab24db98311575f8435`) مطابقت دارد.
هیچ تست موجودی تغییر، حذف، skip یا ضعیف نشده است.

## مسیر اجرای آمادهٔ فاز ۱ (برای زمانی که مبنا تأیید شود)

mockهای مورد نیاز از `assistant-page-run-continuity.test.tsx` قابل بازاستفاده‌اند:
`next/navigation`، `next/link`، `@/lib/auth/auth-context`،
`@/components/workspace/workspace-provider`، `@/features/ai/queries` (شامل
`useConversations`/`useConversationMessages`/`usePendingActions`/`useCreateConversation` و
بقیه) و `@/lib/api/client` با `stream(path, body, onDelta, signal)` که emit/fail/finish و
`AbortSignal` واقعی را ثبت می‌کند. تست باید history و messages را قابل تغییر کند
(برخلاف mock ثابت فعلی) و `create` را با deferred و `isPending` واکنشی مدل کند.

## وضعیت Gate A و مراحل بعدی

Gate A همچنان **NO-GO** است. Round 6.2 اجرا نشد، Stage B و Conversation Intelligence V2
شروع نشدند، و طبق بریف هیچ merge/deploy/push انجام نشد.

## درخواست تصمیم

برای ادامه، یکی از این دو لازم است:

1. مبنای Round 6.2 روی `43731e79…` تثبیت شود (کامیت `f48ab8e` به شاخهٔ دیگری منتقل شود)، یا
2. صریحاً اعلام شود که Round 6.2 باید روی `f48ab8e` و با پذیرش تغییرات
   `apps/api/src/modules/ai/routing/native-routing.ts` + artifacts اجرا شود.
