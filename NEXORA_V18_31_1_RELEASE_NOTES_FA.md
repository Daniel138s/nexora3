# NEXORA v18.31.1 — Phase 53.1
## Conversational Benchmark Guard & Verified Assignee Binding

این Hotfix بر اساس خروجی واقعی Live Benchmark نسخه 18.31.0 ساخته شده است. هدف آن رفع دو شکست رفتاری، اصلاح پنج خطای TypeScript اسکریپت Benchmark و دقیق‌تر کردن گزارش کیفیت است.

## اصلاحات اصلی

### ۱) درخواست ساخت تسک بدون عنوان

- عبارت انگلیسی `Create a task for me.` دیگر به‌عنوان عنوان تسک تفسیر نمی‌شود.
- `hasExplicitTaskTitle` برای عبارت‌های `for me` و `for myself` مقدار false می‌دهد.
- `extractTaskTitle` نیز دیگر `me` یا `myself` را به‌عنوان عنوان تسک استخراج نمی‌کند؛ عبارت «Create a task for me to review the contract» همچنان عنوان «review the contract» را درست استخراج می‌کند.
- در نتیجه `requiredToolForChatTurn` ابزار `create_task` را برای درخواست فاقد عنوان اجباری نمی‌کند و مسیر deterministic محصول سؤال عنوان را قبل از Provider برمی‌گرداند.
- سناریوی Benchmark این مورد را از مسیر deterministic guard واقعی NEXORA ارزیابی می‌کند؛ چون در محصول، این درخواست قبل از تماس Provider با سؤال «عنوان تسک چیست؟» متوقف می‌شود.
- گزارش Benchmark بین سناریوهای provider و deterministic guard تفکیک می‌کند تا نرخ موفقیت گمراه‌کننده نشود.

### ۲) تخصیص تسک به عضو تیم با شناسه تأییدشده

- هنگام ساخت تسک همراه با تخصیص، `list_workspace_members` دیگر به‌صورت prefetch پنهان اجرا نمی‌شود؛ نتیجه باید در transcript ابزار ثبت شود. اگر عنوان تسک ناقص باشد، ابتدا سؤال عنوان پرسیده می‌شود و lookup عضو انجام نمی‌گیرد.
- lookup تخصیص با query نام عضو و سقف ۱۰۰ نتیجه به‌صورت server-side محدود می‌شود تا فهرست کامل اعضا بی‌دلیل به مدل ارسال نشود.
- مسیر deterministic task creation برای درخواست تخصیص‌دارِ دارای عنوان کنار گذاشته می‌شود تا ابتدا عضو فضای کاری خوانده شود؛ درخواست تخصیص بدون عنوان در مسیر deterministic سؤال تکمیلی می‌گیرد.
- یک resolver سمت سرور، نام صریح عضو را از متن کاربر استخراج و با نتیجه موفق `list_workspace_members` تطبیق می‌دهد.
- شناسه‌ای که مدل در `assigneeId` می‌فرستد، مرجع اعتماد نیست؛ قبل از اعتبارسنجی Schema با UUID عضو یکتای تأییدشده جایگزین می‌شود. نتیجه lookup فقط از همان نوبت مکالمه پذیرفته می‌شود و فهرست قدیمی اعضا در مکالمه‌های طولانی قابل استفاده مجدد نیست.
- تطبیق نام دقیق و نام کوچک یکتا پشتیبانی می‌شود؛ پاسخ کوتاه کاربر (مثل «Maya») بعد از سؤال «به کدام عضو؟» نیز به درخواست تخصیص قبلی متصل می‌شود. نام عمومی مثل «یکی از اعضای تیم» به‌عنوان نام شخص پذیرفته نمی‌شود. نام ناشناخته، چند عضو هم‌نام، نتیجه truncated یا نبود lookup معتبر، عملیات را متوقف می‌کند؛ تسک بدون مسئول به‌صورت خاموش ساخته نمی‌شود.
- این رفتار برای عبارت‌های انگلیسی و فارسی Regression Test دارد.

### ۳) اصلاح TypeScript و Benchmark

- دسترسی به فیلدهای `AiUsageResult` و `AiUsageFailure` با narrowing مستقیم روی discriminant `event.kind` انجام می‌شود.
- فیلد `normalizedFields` در هر سناریو و `quality.serverNormalizedCases` نشان می‌دهند کدام آرگومان توسط resolver امن سرور اصلاح شده است.
- خروجی کیفیت، تعداد سناریوهای Provider و deterministic guard را جداگانه گزارش می‌کند.

## فایل‌ها و سازگاری

- نسخه برنامه: `18.31.1`
- فرانت‌اند: بدون تغییر
- Prisma Schema / Migration: بدون تغییر؛ Migration جدید لازم نیست.
- وابستگی npm جدید: ندارد.
- API contract: بدون تغییر.

## اعتبارسنجی بسته‌بندی

- TypeScript transpile/syntax برای تمام فایل‌های تغییرکرده: موفق.
- Runtime smoke مستقل برای تطبیق عضو انگلیسی و فارسی: موفق.
- Runtime smoke برای تشخیص درخواست بدون عنوان و جلوگیری از force شدن `create_task`: موفق.
- Full Typecheck، Vitest و Production Build در محیط بسته‌بندی اجرا نشدند؛ نسخه Node محیط پایین‌تر از حداقل پروژه بود و نصب وابستگی‌ها به timeout خورد. این موارد باید روی محیط محلی Node 24.18.0 تأیید شوند.

## اجرای محلی

از ریشه پروژه:

```powershell
npm --prefix apps/api ci
npm --prefix apps/web ci
npm --prefix apps/api run typecheck
npm --prefix apps/api test -- tests/unit/task-assignee-resolution.test.ts tests/unit/ai-conversation-quality-benchmark.test.ts tests/unit/chat-context-router.test.ts tests/unit/chat-prefetch.test.ts
npm --prefix apps/api test -- tests/integration/ai.test.ts
npm --prefix apps/api test
npm --prefix apps/api run build
npm --prefix apps/web run build
```

پس از موفقیت تست‌های آفلاین، Benchmark زنده:

```powershell
npm --prefix apps/api run ai:benchmark:conversation -- --live --suite=smoke
```

تماس‌های Provider ممکن است هزینه داشته باشند. ابزارهای نوشتنی در Benchmark اجرا نمی‌شوند و دیتابیس تغییر نمی‌کند. قیمت دلاری تا زمان ثبت تعرفه دقیق GapGPT در `AI_MODEL_PRICING_JSON` همچنان `null` خواهد بود.
