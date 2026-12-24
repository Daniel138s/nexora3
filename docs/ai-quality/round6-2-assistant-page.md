# Round 6.2 (v14) — Assistant Page: New Chat و مالکیت پاسخ

## نتیجهٔ کلی: **Phase 1 = GREEN؛ R6.2 = BLOCKED (فاز ۲ انجام نشد)**

فاز ۱ کامل شد: هارنس واقعی ساخته شد، یک **RED رفتاری اثبات‌شده** ثبت شد، با حداقلی‌ترین
اصلاح در `assistant-page.tsx` برطرف شد و همهٔ suiteهای مرتبط سبز شدند. سناریوهای ۲ تا ۵
فاز ۲ نوشته و اجرا نشدند؛ طبق بریف در این حالت R6.2 را PASS اعلام نمی‌کنم.

## مبنا

| مورد | مقدار |
|---|---|
| شاخه | `arena/7a354ff8-nexora3` |
| HEAD شروع | `fe105d9` روی `f48ab8e` |
| مبنای v14 | `f48ab8e` — جدّ HEAD، تأیید شد |
| تغییرات `apps/api` کامیت `cluade-fix` | دست‌نخورده؛ هیچ artifact/ارزیابی Brain V3 بازتولید نشد |

## هارنس (فاز ۱)

`apps/web/tests/assistant-page-new-chat-isolation.test.tsx`: `AssistantProductPage` واقعی،
`LanguageProvider`، `QueryClientProvider`، StrictMode، **Manager واقعی** (بدون mock).

مرز کنترل‌شده و کشف مهم:

- ساخت گفتگو در این صفحه از `api.post("/ai/conversations")` انجام می‌شود، **نه** از
  `useCreateConversation().mutateAsync` (خط ۴۵۷). تا این کشف، هارنس اولیه هرگز به مرز
  ساخت نمی‌رسید — همان خطای `expected +0 to be 1` گزارش قبلی که یک ایراد fixture بود،
  نه رفتار محصول.
- اکنون `api.post` ساخت را با deferred ثبت می‌کند و `pendingCreates` را واکنشی می‌سازد
  (`useSyncExternalStore`)، history قابل تغییر است، پیام‌ها به تفکیک id، و هر درخواست
  `stream` مستقل با `emit/fail/finish` و `AbortSignal` واقعی دارد؛ `body.conversationId`
  و تعداد ارسال‌ها در مرز ثبت می‌شود.
- خطاهای fixture که بدون تغییر production رفع شدند: snapshot ناپایدار
  (`Maximum update depth exceeded`)، نبود matcher `toBeEnabled`، انتظار اشتباه برای stream
  پیش از حل شدن ساخت.

## RED رفتاری اثبات‌شده (پیش از اصلاح)

```
npx vitest run tests/assistant-page-new-chat-isolation.test.tsx
→ AssertionError: expected <p></p> to be null
  ❯ tests/assistant-page-new-chat-isolation.test.tsx:217  (پس از کلیک New Chat)
```

ترتیب رویدادها: ارسال A → ساخت معلق → `c1` → `A1` روی stream دیده می‌شود → New Chat
کلیک می‌شود → **A1 هنوز در پنل فعال است**. علت ریشه‌ای: بلوک adoption از
`getPendingOriginState(pendingKey)` استفاده می‌کرد و شرط آن `inPendingContext` بود
(`startFresh || conversationId === null`). New Chat همان `startFresh` را ست می‌کند، پس
صفحه شناسهٔ `c1` گفتگوی قبلی را می‌پذیرفت و پاسخ A را دوباره رندر می‌کرد.

## اصلاح حداقلی (`assistant-page.tsx`)

مالکیت پذیرش شناسه به **نیت ارسال** محدود شد، نه به حالت pending:

- `pendingSendOwnerKey` در سطح ماژول (نه ref) نگه داشته می‌شود تا مالکیت از remount جان
  سالم ببرد — remount continuity موجود نمی‌شکند.
- `submit()` هنگام ارسال در بافت pending مقدار را ست می‌کند؛ `newChat()` و
  `chooseConversation()` آن را پاک می‌کنند.
- adoption فقط وقتی رخ می‌دهد که `pendingSendOwnerKey === runKey` باشد.

هیچ‌کدام از کارهای ممنوعه انجام نشد: نه پاک/توقف A، نه reset سراسری، نه مخفی‌سازی ظاهری،
نه تغییر key ری‌اکت، نه بستن navigation حین stream، نه حذف سادهٔ `startFresh`.

اعتبارسنجی این نکته با تست موجود: چرخهٔ remount (بدون New Chat) پس از نسخهٔ اول اصلاح
شکست (`2 failed`) و با انتقال مالکیت به سطح ماژول سبز شد — یعنی سنجهٔ درست، نه حدس.

## نتایج اعتبارسنجی (این ریویژن)

| دستور | نتیجه |
|---|---|
| `npx vitest run` روی ۸ فایل مرتبط (chat-run ×۵، assistant-page ×۳) | **۸ فایل / ۴۷ تست PASS** |
| `npx tsc --noEmit` | exit 0 |
| `npm run build` | exit 0 |
| `npx vitest run` (کل وب) | ۱۴ فایل pass، **۶۶ passed / ۱۴ skipped**؛ تنها `tests/pages.test.tsx` **BLOCKED** (`ECONNREFUSED :4000`، نیازمند API) |
| `git diff --check` | پاک |

SHA-256 تست‌های موجود (بدون تغییر): `chat-run-navigation-independent` = `603a7b31…f8435`
(مطابق مرجع بریف)، `assistant-page-run-continuity` = `e2fab0a0…`، `chat-run-manager` =
`3ba087b2…`.

## فایل‌ها

- جدید: `apps/web/tests/assistant-page-new-chat-isolation.test.tsx`
- اصلاح: `apps/web/src/components/product/assistant-page.tsx` (مالکیت پذیرش شناسه)
- گزارش: `docs/ai-quality/round6-2-assistant-page.md`

## انجام‌نشده / BLOCKED

- **فاز ۲ سناریوهای ۲–۵** (create معلق و disabled بودن New Chat/history، A↔B با دو stream
  باز، Stop فقط روی B، بازگشت بعد از unmount واقعی و جداسازی user/workspace): نوشته و
  اجرا نشدند. سناریو ۱ (New Chat پس از اتمام A و رسیدن دیرهنگام history) نیز مستقل نوشته
  نشد؛ رفتار فعلی فقط از مسیر suiteهای موجود پوشش دارد.
- **Browser E2E**: NOT RUN (بدون باینری مرورگر).
- محدودیت mockها: پنل واقعی است، ولی provider/auth/workspace و مرز API کنترل‌شده‌اند؛
  رفتار شبکهٔ واقعی، SSE واقعی و پایگاه داده اثبات نشده است.

## ریسک باقی‌مانده

- `pendingSendOwnerKey` وضعیت سطح ماژول است: بین دو tab مشترک نیست (که خوب است)، ولی در
  همان tab تا پاک شدن باقی می‌ماند؛ با کلید کامل scope دار، جابه‌جایی user/workspace آن را
  بی‌اثر می‌کند ولی تست اختصاصی آن (فاز ۲ سناریو ۵) اجرا نشده است.
- مالکیت admission در `getPendingOriginState` هنوز از دید Manager قابل تفکیک نیست؛ تصمیم
  در لایهٔ صفحه گرفته می‌شود. پیشنهاد باقی‌مانده: افزودن intent به API مدیر در R6.2 ادامه.

## Gate A

همچنان **NO-GO**. Stage B و Conversation Intelligence V2 شروع نشده‌اند.
