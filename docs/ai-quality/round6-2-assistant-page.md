# Round 6.2 (v14) — Assistant Page: New Chat و مالکیت پاسخ

## نتیجه: **BLOCKED** — هارنس component به GREEN نرسید؛ هیچ اصلاح production اعمال نشد

بریف صریح می‌گوید خطای fixture/tool، RED محصول نیست و در صورت BLOCKED نباید اصلاح حدسی
انجام شود. تست جدید ساخته و اجرا شد، اما در سطح **fixture** متوقف ماند؛ بنابراین R6.2
PASS نیست و `assistant-page.tsx` دست‌نخورده است.

## مبنا

| مورد | مقدار |
|---|---|
| شاخه | `arena/7a354ff8-nexora3` |
| HEAD هنگام شروع | `2782a2c` (گزارش BLOCKED قبلی) روی `f48ab8e` |
| مبنای اعلام‌شدهٔ v14 | `f48ab8ef83c37a92d90d8acfb0cf570aa293bf3e` — **جدّ HEAD، تأیید شد** |
| تغییرات `apps/api` (کامیت `cluade-fix`) | دست‌نخورده؛ هیچ بازتولید artifact/ارزیابی Brain V3 انجام نشد |

## کار انجام‌شده

فایل جدید `apps/web/tests/assistant-page-new-chat-isolation.test.tsx` ساخته شد:
`AssistantProductPage` واقعی + `LanguageProvider` + `QueryClientProvider` + StrictMode،
Manager واقعی (بدون mock)، و مرز کنترل‌شده:

- `create` با deferred و `isPending` واکنشی (شمارندهٔ pending + `useSyncExternalStore`)
- history قابل تغییر (`store.conversations`)، پیام‌ها به تفکیک id
- stream مستقل برای هر درخواست با `emit`/`fail`/`finish` و `AbortSignal` واقعی
- ثبت `body.conversationId` و تعداد فراخوانی‌ها در مرز ارسال

سناریوی نوشته‌شده همان تست اصلی فاز ۱ است (ارسال A، پذیرش c1، A1، New Chat حین
stream، بررسی welcome/composer خالی/نبود Stop/نبود محتوای A، A2 + refresh تاریخچه، سپس
ارسال B با c2 و ارسال دقیقاً یک‌باره).

## شواهد اجرا (RED در سطح fixture)

```
npx vitest run tests/assistant-page-new-chat-isolation.test.tsx
→ 1 failed

1) نخستین اجرا: Error: Maximum update depth exceeded (useSyncExternalStore snapshot
   ناپایدار برای messages). اصلاح شد: EMPTY ثابت مشترک در getSnapshot/serverSnapshot.
2) پس از اصلاح: AssertionError: expected +0 to be 1
   در `await waitFor(() => expect(store.creates.length).toBe(1))` — یعنی مسیر ارسال صفحه
   در این هارنس اصلاً `useCreateConversation().mutateAsync` را صدا نزده است، در حالی که
   در `assistant-page-run-continuity.test.tsx` همان الگوی «type + Enter + انتظار برای
   stream» با create ثابت کار می‌کند.
```

این یک **شکست fixture** است: رفتار مشاهده‌شده «صفحه پیام را نفرستاد» است، نه «صفحه
گفتگوی قبلی را پذیرفت». لذا نه RED رفتاری اثبات شده و نه GREEN؛ و طبق بریف هیچ اصلاحی
روی production انجام نشد.

## چیزهایی که هنوز اثبات نشده‌اند

- ترتیب رویدادهای New Chat و مالکیت پذیرش شناسه (فاز ۱)
- پنج سناریوی تکمیلی فاز ۲ (شامل `getPendingOriginState` در New Chat تازه)
- typecheck/build/suite کامل برای **این** تغییر، چون هنوز تغییر production وجود ندارد

## وضعیت تست‌های موجود

هیچ تست موجودی تغییر، حذف، skip یا ضعیف نشده است؛ فایل مرجع
`apps/web/tests/chat-run-navigation-independent.test.ts` باید بریف‌محور
`603a7b314f417df2f3449c05ddc0ee8f53cb96890134bab24db98311575f8435` باشد (در اجرای
R6.1.1 تأیید شد و در این مرحله دست نخورد).

## گام بعدی (اجرایی و کوچک)

1. علت نرسیدن پیام به `mutateAsync` در این هارنس مشخص شود: احتمالاً `useCreateConversation`
   از مسیر دیگری مصرف می‌شود یا composer به‌خاطر حالت context (workspace/plan/pending action)
   غیرفعال است. باید با `screen.debug()` و بررسی نام دکمهٔ ارسال انجام شود، نه با حدس.
2. پس از GREEN شدن هارنس، تست اصلی فاز ۱ و پنج سناریوی فاز ۲ اجرا و RED/GREEN هر کدام ثبت شود.
3. فقط در صورت RED رفتاری اثبات‌شده، مالکیت پذیرش شناسه در `assistant-page.tsx` محدود شود.

## وضعیت Gate A

Gate A همچنان **NO-GO** است. Stage B و Conversation Intelligence V2 شروع نشده‌اند و هیچ
merge/deploy/push انجام نشد.
