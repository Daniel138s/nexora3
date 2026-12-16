# NEXORA v18.11 — گزارش اصلاح مکالمه پایدار و اجرای عملیات

## مبنای اصلاح

این نسخه بر اساس سورس v18.10 تحویلی و لاگ تست ارسالی تهیه شده است. در لاگ اولیه:
- 781 تست موفق و 38 تست ناموفق از 819 تست
- 3 خطای TypeScript در Build
- شکست چندین مسیر ساخت Task و Calendar به‌دلیل ناسازگاری Date و ISO string
- شکست routing ابزارهای My Work، reschedule و calendar move

## اصلاحات انجام‌شده

### 1. قرارداد تاریخ و اعتبارسنجی عملیات
- قبل از Zod validation، آرگومان‌های deterministic action از طریق canonical JSON به ISO string تبدیل می‌شوند؛ این کار Dateهای JavaScript را به قرارداد JSON ابزارها تبدیل می‌کند.
- مسیر deterministic calendar mutation هنگام فراخوانی `get_my_work_calendar` اکنون `from` و `to` را به ISO string می‌فرستد؛ قبلاً Date object باعث شکست schema و توقف جابه‌جایی رویداد می‌شد.
- این اصلاح روی Task زمان‌دار، Task متصل به Calendar، بلوک مستقل تقویم و حرکت بلوک موجود اثر دارد.

### 2. اصلاح Intent و Tool Routing
- مرز تشخیص عبارت فارسی «من» اصلاح شد تا زیررشته «من» در کلمه «منتقل» باعث انتخاب اشتباه `list_my_work_tasks` نشود.
- درخواست‌های بازیابی و زمان‌بندی مجدد کارهای انجام‌نشده اکنون در مسیر مناسب `propose_reschedule` قرار می‌گیرند.
- بلوک مستقل «کار عمیق» و «زمان مطالعه» دیگر به‌اشتباه Task تشخیص داده نمی‌شود و به ابزارهای تقویم شخصی هدایت می‌شود.
- درخواست فارسی «حذفش کن و برای پس‌فردا بگذار» در semantic intent به‌عنوان یک عملیات نوشتن برای جابه‌جایی شناخته می‌شود، نه ترکیبی از حذف و ساخت.

### 3. نتیجه و مکالمه
- پاسخ فارسی درخواست عنوان Task یکسان‌سازی شد: «حتماً. عنوان تسک چی باشه؟»
- نتیجه ابزار `create_task` علاوه بر `taskId`، خلاصه استاندارد `task` را هم برمی‌گرداند تا تأیید عملیات و Dialogue State بتوانند شناسه و مشخصات Task ایجادشده را verify کنند.
- قانون approval در Chat prompt صریح‌تر شد: پاسخ مثبت معمولی فقط وقتی می‌تواند تأیید باشد که مستقیماً در پاسخ به درخواست روشن و بلافاصله قبلی برای تأیید همان عملیات داده شده باشد.

### 4. Build
- narrowing ورودی union در `ai.controller.ts` اصلاح شد.
- نوع status در ورودی Predictive Intelligence پس از فیلتر Prisma به DTO مورد انتظار تبدیل شد.
- متغیر بلااستفاده در `schedule.service.ts` حذف شد.

### 5. هم‌ترازی تست‌ها
- تست Calendar Feed با قرارداد واقعی API یعنی `data.items` و `data.meta` هم‌تراز شد.
- تست‌های قدیمی که برای درخواست‌های واضح و deterministic انتظار چند درخواست Provider داشتند، به رفتار جدید بدون فراخوانی غیرضروری مدل تغییر کردند.
- تست `tool_choice` برای مسیر mutation به یک سناریوی واقعی‌تر lookup → update تبدیل شد.
- برای خطاهای HTTP 500 در سناریوهای Goal/Task، متن پاسخ خطا به assertion اضافه شد تا اجرای بعدی علت واقعی را پنهان نکند.
- تست‌های regression برای فارسی «منتقل»، بلوک مستقل کار عمیق و زمان‌بندی شخصی اضافه شدند.

## فایل‌های تغییرکرده

- `apps/api/src/modules/ai/chat.service.ts`
- `apps/api/src/modules/ai/ai.controller.ts`
- `apps/api/src/modules/ai/ai.tools.ts`
- `apps/api/src/modules/ai/chat-context-router.ts`
- `apps/api/src/modules/ai/chat-action-planner.ts`
- `apps/api/src/modules/ai/semantic-intent.ts`
- `apps/api/src/modules/ai/prompts.ts`
- `apps/api/src/modules/adaptive/adaptive.service.ts`
- `apps/api/src/modules/schedule/schedule.service.ts`
- `apps/api/tests/integration/ai.test.ts`
- `apps/api/tests/integration/calendar-feed.test.ts`
- `apps/api/tests/integration/goals.test.ts`
- `apps/api/tests/unit/chat-action-planner.test.ts`
- `apps/api/tests/unit/chat-context-router.test.ts`
- `NEXORA_AI_VERSION.txt`

## وضعیت اعتبارسنجی این محیط

- بررسی Syntax با TypeScript `transpileModule` برای 14 فایل تغییرکرده: موفق
- اجرای کامل TypeScript typecheck: انجام نشد؛ `@types/node` و وابستگی‌های پروژه در محیط موجود نبودند.
- اجرای Vitest و Integration Test: انجام نشد؛ نصب وابستگی‌ها با npm به‌دلیل نبود دسترسی به registry و نبود cache کامل نشد (`ENOTCACHED`).
- Node محیط فعلی `22.16.0` است؛ پروژه `>=22.22.2` می‌خواهد.
- تست واقعی PostgreSQL، Build کامل، و نتیجه نهایی تمام تست‌ها هنوز تأیید نشده‌اند.

## مواردی که هنوز نیازمند لاگ دقیق هستند

لاگ قبلی دو مسیر Goal/Task را با HTTP 500 نشان می‌داد اما response body یا stack trace را ارائه نمی‌کرد. در تست‌ها اکنون response body چاپ می‌شود. تا زمانی که اجرای مجدد با body/stack trace در دسترس نباشد، علت 500 را حدس نمی‌زنیم و این دو مسیر را حل‌شده اعلام نمی‌کنیم.

همچنین approval مسیرهای complete/delete در لاگ قبلی پاسخ موفق قابل مشاهده نداشتند؛ assertionهای جدید status و body را چاپ می‌کنند تا اگر هنوز شکست دارند، علت واقعی مشخص شود.

## دستورات تأیید روی سیستم توسعه

Node را به نسخه `22.22.2` یا بالاتر ارتقا بده، سپس:

```powershell
cd apps/api
npm ci
npx prisma generate
npm run typecheck
npm test -- tests/unit/chat-action-planner.test.ts tests/unit/chat-context-router.test.ts tests/unit/semantic-intent.test.ts tests/unit/ai-intent-benchmark.test.ts tests/unit/ai-prompts.test.ts
npm test -- tests/integration/ai.test.ts tests/integration/calendar-feed.test.ts tests/integration/goals.test.ts
npm run build
```

**این نسخه را Production Ready اعلام نمی‌کنیم** تا خروجی کامل تست، Build، و علت خطاهای 500 مشخص و تأیید شوند.
