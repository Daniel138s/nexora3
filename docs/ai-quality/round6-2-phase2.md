# Round 6.2 — فاز دوم (v15) — بازسازی و نتیجه

## نتیجه: **RED رفتاری اثبات و با حداقلی‌ترین اصلاح رفع شد؛ S3 و S5b اجرا نشده‌اند**

مبنا `57793e1` (مطابق بریف)، working tree پاک. تست مستقل جدید ساخته شد، یک RED واقعی
روی سورس دست‌نخورده ثبت شد، اصلاح حداقلی انجام و GREEN شد. سناریوهای ۳ و نیمهٔ دوم
سناریو ۵ اجرا نشده‌اند، پس R6.2 **PASS** نیست.

## RED رفتاری (پیش از اصلاح)

```
npx vitest run tests/assistant-page-phase2-independent.test.tsx
× S1 locks New Chat until the real id arrives …
  AssertionError: expected false to be true
  ❯ tests/assistant-page-phase2-independent.test.tsx:124   (expect(newChat().disabled).toBe(true))
Tests  1 failed | 4 passed (5)
```

علت ریشه‌ای: صفحه گفتگو را با `api.post("/ai/conversations")` می‌سازد، ولی قفل ناوبری را
از `createConversation.isPending` می‌خواند — یعنی mutation‌ای که هرگز در این مسیر اجرا
نمی‌شود. در نتیجه در تمام مدت «ساخت معلق»، New Chat، انتخاب گفتگو، دکمهٔ History و
چیپ‌های پیشنهاد فعال می‌ماندند و کاربر می‌توانست در میانهٔ ساخت جابه‌جا شود.

## اصلاح (`apps/web/src/components/product/assistant-page.tsx`)

```diff
-  const creatingConversation = createConversation.isPending;
+  // The page creates a conversation through api.post (not through the mutation hook), so
+  // the hook's isPending is not a truthful "a creation is in flight" signal. The run itself
+  // knows: it sits in `preparing` until the server returns the real id.
+  const creatingConversation = createConversation.isPending || runState.phase === "preparing";
```

چون `canNavigate`/`busy` از همین مقدار ساخته می‌شوند، کل ناوبری در فاز `preparing` قفل و
با رسیدن id آزاد می‌شود؛ streaming عمداً قفل نمی‌کند (S1 و S2 این را اثبات می‌کنند). هیچ
مخفف‌سازی، reset سراسری، توقف A یا remount استفاده نشد.

## سناریوهای اجراشده (GREEN پس از اصلاح)

| # | سناریو | وضعیت |
|---|---|---|
| S1 | ساخت معلق: New Chat غیرفعال، کلیک بی‌اثر و بدون ساخت دوم، composer خالی؛ پس از `c1` آزاد و `A1` دیده می‌شود؛ stream ناوبری را قفل نمی‌کند | PASS |
| S2a | New Chat حین stream: بدون Stop و محتوای A، مقاوم به `A2` و refresh غیرخالی history، سپس B با یک ساخت `c2` و یک ارسال به `c2` با `B1` | PASS |
| S2b | New Chat پس از settle و پیش از نسخهٔ ذخیره‌شده؛ رسیدن دیرهنگام messages/history بازگشت ایجاد نمی‌کند | PASS |
| S4 | دو stream هم‌زمان در `c1`/`c2` از دکمه‌های واقعی history؛ Stop فقط signal مربوط به B را abort می‌کند، A ادامه دارد، delta دیررس B اثری ندارد | PASS |
| S5a | unmount واقعی وسط ساخت و بازگشت با همان scope: همان ایجاد و همان stream، بدون ارسال مجدد | PASS |

## هارنس و اعتبار

صفحهٔ واقعی + Manager واقعی + `QueryClient` تازه در هر تست + StrictMode. ساخت از همان
مرز production (`api.post`) با deferred؛ `useCreateConversation().isPending` عمداً مستقل
از آن (مثل production). `stream` با `AbortSignal` واقعی و `emit/finish/fail`؛ ثبت
`body.conversationId` و تعداد ارسال‌ها. history با رکوردهای قابل انتخاب (`createdAt`,
`updatedAt`, `lastMessageAt`) و پیام‌ها به تفکیک id؛ همهٔ resolveها در `act`؛ بدون sleep
یا polling.

## اعتبارسنجی

| دستور | نتیجه |
|---|---|
| ۹ فایل (`assistant-page*` + `chat-run*`) | **۵۲/۵۲ PASS** |
| `tsc --noEmit` | exit 0 |
| `npm run build` | exit 0 |
| کل وب | ۷۱ pass / ۱۴ skip؛ تنها `tests/pages.test.tsx` **BLOCKED** (`ECONNREFUSED :4000`) |
| هش مرجع `chat-run-navigation-independent` | `603a7b31…f8435` بدون تغییر |

## اجرانشده

- **S3**: دو stream باز با رفت‌وبرگشت A↔B و پیام دوم در هر گفتگو بدون create جدید/remount.
- **S5b**: تغییر user/workspace و بازگشت؛ عدم پذیرش شناسه یا متن scope قبلی؛ و تست ترتیبی
  مستقل برای `pendingSendOwnerKey` سطح ماژول.
- **Browser E2E**: NOT RUN (بدون باینری مرورگر) و از jsdom جدا است.

## ریسک باقی‌مانده

`pendingSendOwnerKey` وضعیت سطح ماژول است؛ scope-دار بودنش طراحی‌شده ولی **اثبات‌نشده**
است تا S5b. همچنین قفل ناوبری در فاز `preparing` به `runState` وابسته است؛ اگر رانی در
preparing بماند (مثلاً create هرگز resolve نشود) ناوبری تا پایان آن قفل می‌ماند — رفتار
عمدی و مطابق قرارداد.

## Gate A

**NO-GO**. R6.2 بدون PASS (S3/S5b اجرا نشده). Stage B شروع نشده است.
