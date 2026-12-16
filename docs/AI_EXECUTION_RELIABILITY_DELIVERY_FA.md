# NEXORA — AI Execution Reliability

## هدف

این مرحله برای جلوگیری از پاسخ‌های متنیِ بی‌عمل در درخواست‌های صریح کاربر طراحی شده است. اگر کاربر درخواست ساخت تسک یا ثبت یک بازه زمانی دقیق را مطرح کند، AI باید ابزار ثبت‌شده را فراخوانی کند؛ اگر داده ضروری ناقص باشد، باید سؤال مشخص بپرسد؛ و اگر ابزار اجرا نشود، نباید ادعای موفقیت کند.

## اصلاحات اصلی

### 1. انتخاب اجباری ابزار در درخواست‌های صریح

فیلد اختیاری `toolChoice` به قرارداد Provider اضافه شد. وقتی درخواست کامل و روشن باشد، Chat Service ابزار بعدی را به‌صورت مشخص انتخاب می‌کند و آن را به Provider می‌فرستد.

پشتیبانی providerها:

- Groq، GapGPT و OrcaRouter: `tool_choice` با نام دقیق Function
- Anthropic: `tool_choice` از نوع `tool`
- Gemini: `functionCallingConfig` با حالت `ANY` و نام Function مجاز

درخواست‌های ناقص به اجبار به ابزار هدایت نمی‌شوند؛ مثلاً «یک تسک برام درست کن» بدون عنوان، باید سؤال عنوان دریافت کند.

### 2. زنجیره قابل اتکای ثبت زمان

برای یک بازه کامل و مشخص، ترتیب ابزارها چنین است:

1. خواندن تقویم مناسب
2. بررسی خروجی خواندن تقویم
3. آماده‌سازی `commit_schedule`
4. ساخت Pending Action
5. نمایش در Action Review
6. ثبت نهایی فقط بعد از تأیید کاربر

برای بلوک‌های شخصی مثل مطالعه، ورزش، تمرکز و استراحت، تقویم یکپارچه My Work خوانده می‌شود و بلوک مستقل به Workspace شخصی کاربر می‌رود؛ حتی اگر Workspace انتخاب‌شده در UI یک تیم باشد. رویداد جلسه یا کار تیمی از تقویم Workspace انتخاب‌شده استفاده می‌کند.

فیلد `workspaceTarget` به ورودی `commit_schedule` اضافه شد:

- `personal`: Workspace شخصی
- `selected`: Workspace انتخاب‌شده
- بلوک مستقل بدون Task، در صورت نبود مقدار صریح، به Workspace شخصی می‌رود.
- برای Proposalهای Unified Planning این فیلد مجاز نیست؛ Proposal همچنان فقط با `proposalId` و `scenarioId` اعمال می‌شود.

### 3. ساخت تسک بدون عنوان

- اگر عنوان تسک در درخواست یا زمینه معتبر گفتگو وجود نداشته باشد، پاسخ قطعی و کوتاه برای گرفتن عنوان داده می‌شود.
- اگر مدل با وجود نبود عنوان، عنوانی اختراع کند و `create_task` را فراخوانی کند، سرور درخواست را قبل از ساخت Pending Action رد می‌کند.
- برای درخواست کامل، `create_task` به‌صورت اجباری انتخاب می‌شود.
- پس از Queue شدن Action، ابزار دوباره Force نمی‌شود؛ این کار از ایجاد Pending Action تکراری جلوگیری می‌کند.

### 4. تکمیل و حذف تسک

- `delete_task` به رجیستری ابزارها اضافه شد.
- برای حذف یا تکمیل، ابتدا تسک دقیق جست‌وجو می‌شود.
- اگر نتیجه صفر یا چند تسک باشد، عملیات Mutation اجباری نمی‌شود و مدل باید رفع ابهام کند.
- اگر دقیقاً یک تسک پیدا شود، ابزار `delete_task` یا `update_task` انتخاب می‌شود.
- برای درخواست‌های My Work، جست‌وجو از `list_my_work_tasks` انجام می‌شود تا تسک شخصی و تسک تیمی تخصیص‌یافته قابل پیدا کردن باشد.
- اجرای Update/Delete، Workspace واقعی تسک را از روی عضویت معتبر کاربر resolve می‌کند؛ بنابراین انتخاب Workspace تیمی در UI مانع مدیریت تسک شخصی مجاز نمی‌شود.
- حذف همچنان از کنترل‌های Backend عبور می‌کند؛ از جمله کنترل عضویت، سطح دسترسی و وابستگی تسک به کارهای باز.
- Pending Action حذف، عنوان واقعی تسک را در Action Review نشان می‌دهد.

### 5. جلوگیری از ادعای موفقیت نادرست

- هر Write Tool فقط Pending Action ایجاد می‌کند.
- پاسخ نهایی Chat برای Actionهای در انتظار، به‌صورت قطعی اعلام می‌کند که تغییر هنوز اعمال نشده و باید در Action Review تأیید شود.
- اگر ابزار خطا بدهد یا Provider پس از Retry محدود، Tool Call معتبر برنگرداند، پاسخ اعلام می‌کند هیچ تغییری ثبت نشده است.
- اگر مدل بدون عنوان تسک پاسخ نادرست بدهد، سؤال عنوان جایگزین می‌شود.

### 6. Frontend

- برچسب فارسی و انگلیسی `delete_task` اضافه شد.
- نام عملیات در جزئیات Action Review به برچسب قابل فهم تبدیل می‌شود.
- مقصد `workspaceTarget` در جزئیات Action به شکل «تقویم شخصی» یا «فضای کاری انتخاب‌شده» نمایش داده می‌شود.

## سناریوهای تست اضافه‌شده

### Unit

- تشخیص درخواست فارسی ساخت تسک با عنوان و بدون عنوان
- جلوگیری از برداشت «فردا» به‌عنوان عنوان تسک
- انتخاب اجباری `create_task` فقط وقتی عنوان موجود است
- خواندن My Work Calendar و سپس `commit_schedule` برای بازه شخصی کامل
- استفاده از `get_calendar` برای جلسه Workspace
- جست‌وجوی My Work برای تسک شخصی یا تسک تیمی تخصیص‌یافته
- تکمیل/حذف فقط پس از تطبیق دقیق یک تسک
- عدم Force کردن Mutation در نتایج مبهم
- جلوگیری از Force تکراری بعد از Queue شدن Action
- اعتبارسنجی `workspaceTarget` در Schema
- ثبت `delete_task` به‌عنوان Write Tool با UUID معتبر
- تست Payload اجباری Function در GapGPT

### Integration

- ساخت تسک فارسی و ثبت آن فقط پس از تأیید
- Retry پس از پاسخ متنیِ امتناع و اجرای اجباری `create_task`
- سؤال گرفتن عنوان برای درخواست ناقص
- رد عنوان ساختگی تولیدشده توسط مدل
- ثبت بازه مطالعه در تقویم شخصی در حالی که Workspace انتخاب‌شده تیم است
- تکمیل تسک شخصی از داخل Workspace تیمی، با استفاده از My Work و تأیید
- حذف تسک شخصی از داخل Workspace تیمی، با استفاده از My Work و تأیید
- بررسی عدم تغییر دیتابیس قبل از تأیید

## فایل‌های تغییرکرده

- `apps/api/src/modules/ai/provider.ts`
- `apps/api/src/modules/ai/gateway.ts`
- `apps/api/src/modules/ai/chat-context-router.ts`
- `apps/api/src/modules/ai/chat.service.ts`
- `apps/api/src/modules/ai/ai.tools.ts`
- `apps/api/src/modules/ai/prompts.ts`
- `apps/api/src/modules/ai/agent-run.service.ts`
- `apps/api/src/modules/ai/providers/groq.provider.ts`
- `apps/api/src/modules/ai/providers/gapgpt.provider.ts`
- `apps/api/src/modules/ai/providers/orcarouter.provider.ts`
- `apps/api/src/modules/ai/providers/anthropic.provider.ts`
- `apps/api/src/modules/ai/providers/gemini.provider.ts`
- `apps/api/src/modules/ai/providers/gapgpt.provider.test.ts`
- `apps/api/tests/unit/chat-context-router.test.ts`
- `apps/api/tests/unit/ai-tools.test.ts`
- `apps/api/tests/integration/ai.test.ts`
- `apps/web/src/components/product/assistant-page.tsx`

## Migration

Migration جدیدی اضافه نشده است.

## وضعیت اعتبارسنجی در محیط فعلی

- TypeScript/TSX syntax transpilation برای 16 فایل تغییرکرده: موفق
- اجرای مستقل Router روی 8 سناریوی عملیاتی: موفق
- Unit Testهای Vitest: اضافه شده‌اند، اما در این محیط اجرا نشده‌اند.
- Integration Testها و تست واقعی PostgreSQL: اضافه شده‌اند، اما در این محیط اجرا نشده‌اند.
- Full Typecheck و Build: اجرا نشده‌اند.

علت محدودیت اجرای کامل:

- وابستگی‌های پروژه (`node_modules`) در محیط موجود نیستند.
- Node موجود `v22.16.0` است؛ پروژه حداقل `v22.22.2` می‌خواهد.
- PostgreSQL قابل دسترس نیست.

بنابراین نتیجه Syntax و Router مستقل را نباید با موفقیت Full Typecheck، Build یا Integration Test اشتباه گرفت.

## اجرای پیشنهادی در محیط توسعه

1. از Node `22.22.2` یا نسخه بالاتر سازگار با پروژه استفاده کن.
2. وابستگی‌ها را با `npm ci` نصب کن.
3. متغیر `TEST_DATABASE_URL` را به دیتابیس تست PostgreSQL تنظیم کن.
4. تست‌های API را اجرا کن.
5. `typecheck` و Build کامل Workspaceها را اجرا کن.
6. با Provider واقعی که Function Calling را پشتیبانی می‌کند، این سه دستور را دستی بررسی کن:
   - «یک تسک برام درست کن» → سؤال عنوان
   - «یه تسک درست کن برای مطالعه ریاضی» → Action ساخت تسک
   - «برای تاریخ آینده از ساعت ۱۵ تا ۱۶ زمان مطالعه بگذار» → خواندن My Work Calendar و Action ثبت بلوک شخصی
7. تأیید Action را بزن و وجود رکورد واقعی در دیتابیس/تقویم را بررسی کن.

**هیچ‌گاه پاسخ متنی مدل را به‌تنهایی نشانه اجرای عملیات تلقی نکن؛ وضعیت Pending/Executed و رکورد واقعی دیتابیس مرجع صحت عملیات هستند.**
