# NEXORA v18.94 — گفت‌وگوی هدف دیگر context را منفجر نمی‌کند

## مشکل گزارش‌شده

پیام کوتاهِ «میخواهم برای زندگیم هدف بزارم و بزارمش توی برنامه‌ام» با خطای
زیر رد می‌شد:

```
413 AI_CONTEXT_TOO_LARGE
"This AI request contains too much context. Shorten the request and try again."
```

پیام کاربر کوتاه بود؛ context اضافی از خودِ سرور می‌آمد.

## علت ریشه‌ای

بعد از تولید طرح هدف، کل `plan` در dialogue-state ذخیره و در **هر نوبت
بعدی** همان گفتگو به‌صورت کامل (`plan: goal.plan`) داخل segmentِ
`persisted_dialogue_state` به مدل تزریق می‌شد. سقف schema برای یک طرح:
‏۱۲ milestone × ‏۱۵ تسک با description تا ۱۰۰۰ کاراکتر ≈ **۱۹۰k کاراکتر** —
روی پرامپت پایه و schema ابزارها (~۸۵k) یعنی رد شدن از سقف پیش‌فرض
`AI_MAX_INPUT_CHARS=240000` در gateway. با چند هدف فعال، بدتر هم می‌شد.

بازتولید قطعی: seed کردن dialogue-state با plan حدود ۱۹۰k کاراکتر و ارسال
همان پیام هدف → دقیقاً خطای ۴۱۳ بالا (قبل از fix)؛ بعد از fix → ‏۲۰۰.

## اصلاحات

### ۱) plan خلاصه در prompt context (`dialogue-state.ts`)
`dialogueStatePromptContext` حالا به‌جای `plan` کامل، `planSummary`
می‌فرستد: عنوان، deadline، successCriteria کوتاه‌شده (۳۰۰ کاراکتر)، تعداد
milestone/task/keyResult و عنوان+تاریخ+تعداد تسک هر milestone. متن کامل
طرح در Planner draft باقی می‌ماند (مرجع معتبر همان است). همچنین:
`associatedTasks`/`associatedCalendarEvents` به ۱۰۰ آیتم اول + شمارش کل
بریده می‌شوند، `constraints` به ۲۰×۳۰۰، مقادیر slotها به ۳۰۰ کاراکتر و
`collectedAnswers` به ۱۰ مورد آخر ×۳۰۰ محدود شد.

### ۲) جا شدن پرامپت در بودجه قبل از اولین فراخوانی (`chat-context-budget.ts` + `chat.core.ts`)
`fitChatPromptToBudget` سگمنت‌ها را تا زیر سقف gateway کوچک می‌کند:
اول evidenceهای optional، بعد relevant، و در آخرین مرحله segmentهای
required بریده (truncate) می‌شوند — **پرامپت پایه هرگز حذف/بریده نمی‌شود**.
در `chat.core` این fit قبل از loop اجرا می‌شود و روی خودِ `system`
اعمال می‌شود (تا repair roundها هم همان نسخهٔ جا‌شده را ببینند)، با رزرو
‎`MAX_TOOL_ROUNDS × MAX_TOOL_RESULT_CHARS + 5000` برای رشد tool-resultها
در راندهای بعدی. خطای ۴۱۳ gateway فقط به‌عنوان پشتیبان نهایی می‌ماند.

## راستی‌آزمایی

- تست یکپارچهٔ جدید: dialogue-state با plan ‏~۱۹۰k کاراکتری + پیام هدف →
  HTTP 200 (قبل از fix: دقیقاً `AI_CONTEXT_TOO_LARGE` ‏۴۱۳).
- واحد: تست compaction در `dialogue-state.test.ts` و ۴ تست
  `fitChatPromptToBudget` در `chat-context-budget.test.ts` اضافه شد؛ کل
  unit suite: **۱۲۷۷ passed** (۳ benchmark از پیش‌موجود بی‌تغییر).
- `ai.test.ts` کامل: **۹۹/۹۹**. E2E سناریوی روتین (transcript-good) بعد از
  تغییر همچنان executed-in-turn است. `tsc` تمیز.
