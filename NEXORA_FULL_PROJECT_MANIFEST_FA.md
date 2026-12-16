# NEXORA v18.57.4 — Backend Simplification Bundle

این بسته بر پایه آخرین سورس کامل v18.57.3 ساخته شده است. Provider اجرایی به GapGPT محدود شده، Adapterها و تنظیمات Vendorهای غیرفعال حذف شده‌اند، فایل‌های Re-export بلااستفاده پاک‌سازی شده‌اند و Vitest اکنون تست‌های colocated در `src` را نیز اجرا می‌کند.

- Runtime AI Version: `18.57.4`
- Provider واقعی: `GapGPT`
- Mock Provider: فقط برای تست
- Providerهای دیگر و Failover قابل‌پیکربندی: حذف شده‌اند؛ قرارداد عمومی برای توسعه آینده حفظ شده است.
- Migration جدید: ندارد
- تغییر Frontend یا Prisma Schema: ندارد
- وابستگی جدید: ندارد؛ `@google/genai` حذف شده است.
- Release Notes: `NEXORA_V18_57_4_RELEASE_NOTES_FA.md`
- راهنمای نصب: `NEXORA_V18_57_4_INSTALL_FA.md`
- گزارش ممیزی: `NEXORA_V18_57_4_BACKEND_AUDIT_FA.md`
- فهرست فایل‌های تغییرکرده: `NEXORA_V18_57_4_CHANGED_FILES.txt`

---
---

# NEXORA v18.33.5 — Full Project Source Bundle (Natural Language Understanding Upgrade)

این بسته بر پایه سورس کامل v18.33.4 ساخته شده و Phase 55 را اضافه می‌کند: مقاوم‌سازی درک زبان طبیعی در برابر غلط املایی، جابه‌جایی حروف و تکرار ناخواسته حروف. این لایه فقط Conversation Understanding را در موارد مشکوک فعال می‌کند؛ تشخیص تقریبی به‌تنهایی مجوز اجرای عملیات نیست.

- Runtime AI Version: `18.33.5`
- غلط‌های نزدیک در واژه‌های مهم فارسی/انگلیسی به‌عنوان سیگنال NLU شناسایی می‌شوند.
- اصلاح واضح غلط املایی در Slot عنوان با حفظ Evidence دقیق متن کاربر پشتیبانی می‌شود.
- مسیر تأیید Pending Action و کنترل‌های دسترسی بدون تغییر باقی مانده‌اند.
- بدون Prisma Schema یا Migration جدید.
- بدون وابستگی npm جدید و بدون تغییر Frontend.
- TypeScript strict compile برای ماژول‌های مستقل تشخیص متن و Smoke Test مستقل ۹/۹ موفق بودند.
- Harness مسیر NLU و اعتبارسنجی اصلاح عنوان نیز ۵/۵ موفق بود.
- Full Vitest/Typecheck/Build در محیط بسته‌بندی اجرا نشد: `npm ci` به Timeout خورد و Node موجود `22.16.0`، پایین‌تر از حداقل `22.22.2` پروژه بود.

راهنمای نصب: `NEXORA_V18_33_5_INSTALL_FA.md`
Release Notes: `NEXORA_V18_33_5_RELEASE_NOTES_FA.md`
مستند Phase 55: `docs/PHASE55_NATURAL_LANGUAGE_UNDERSTANDING_FA.md`
فهرست فایل‌های تغییرکرده: `NEXORA_V18_33_5_CHANGED_FILES.txt`

---
# NEXORA v18.32.0 — Full Project Source Bundle (Phase 54)

این بسته بر پایه سورس کامل v18.31.1 ساخته شده و Phase 54 را اضافه می‌کند: Adaptive Model Routing & Token Efficiency. پروفایل‌های Fast/Balanced/Reasoning، انتخاب بودجه خروجی، کوتاه‌سازی ایمن History، Prompt فشرده محدود برای عملیات ساده، Benchmark هم‌راستا با مسیر قطعی Production و اصلاح TypeScript Usage Accounting اضافه شده‌اند.

- Runtime AI Version: `18.32.0`
- بدون Prisma Migration جدید
- بدون وابستگی npm جدید
- Frontend بدون تغییر
- اگر Model Overrideها تنظیم نشوند، مدل Primary فعلی حفظ می‌شود.
- Full Typecheck/Vitest/Build باید در محیط محلی اجرا شوند؛ npm ci در محیط بسته‌بندی Timeout شد.

مستند اهداف جامع تجاری بک‌اند: `NEXORA_BACKEND_COMMERCIAL_PRODUCT_ROADMAP_FA.txt`
مستند Phase 54: `docs/PHASE54_ADAPTIVE_MODEL_ROUTING_FA.md`
Release Notes: `NEXORA_V18_32_0_RELEASE_NOTES_FA.md`

---

# NEXORA v18.31.1 — Full Project Source Bundle (Phase 53.1)

این بسته بر پایه v18.31.0 ساخته شده و Hotfixهای Phase 53.1 را اضافه می‌کند: رفع TypeScript Usage narrowing، جلوگیری از force شدن create_task برای درخواست بدون عنوان، lookup هدفمند عضو تیم در همان نوبت مکالمه، اتصال assignee به UUID تأییدشده و یکتای Workspace، مسدودکردن نتیجه قدیمی/مبهم/truncated، تفکیک deterministic guard از provider case در Benchmark و تست‌های Regression واحد و Integration.

- فرانت‌اند بدون تغییر
- بدون Prisma Migration جدید
- بدون وابستگی npm جدید
- نسخه Runtime: `18.31.1`
- نیازمندی Node: `>=22.22.2` (Node 24.18.0 مناسب است)
- Full Typecheck/Vitest/Build باید در محیط محلی اجرا شود؛ در محیط بسته‌بندی به علت محدودیت نسخه Node و timeout نصب npm انجام نشد.

برای نصب و تست به `NEXORA-PHASE53_1-INSTALL-FA.md` و برای جزئیات معماری به `docs/PHASE53_1_BENCHMARK_RELIABILITY_FA.md` مراجعه کن.

---

# NEXORA v18.31.0 — Full Project Source Bundle (Phase 53)

این آرشیو بر پایه سورس کامل v18.30.3 و Hotfix قرارداد تست Gateway ساخته شده و فاز ۵۳ را اضافه می‌کند: Live Conversational Quality & Execution Benchmark. علاوه بر Benchmark زنده، دو Regression واقعی در Router نیز اصلاح شده‌اند: درخواست ساخت تسک همراه با تخصیص عضو دیگر ابزار `update_task` را بی‌دلیل دریافت نمی‌کند؛ و تکمیل یک تسک نام‌دار با عبارت طبیعی «Mark my task called … as complete» به‌درستی Lookup و سپس Update را اجباری می‌کند.

## محتویات

- بک‌اند API، تست‌ها، اسکریپت‌ها، Prisma Schema و Migrationهای موجود
- فرانت‌اند Web، تست‌ها و تنظیمات
- مستندات پروژه و Release Notes
- Design Referenceها
- فایل‌های ریشه، تنظیمات، Docker و CI
- Benchmark زنده Provider با Prompt و Tool Schemaهای واقعی
- سناریوهای فارسی/انگلیسی و ارزیابی توکن، هزینه، latency و Tool Callها

هر دو Lockfile اصلی پروژه حفظ شده‌اند:
- `apps/api/package-lock.json`
- `apps/web/package-lock.json`

## موارد عمداً داخل ZIP نیستند

- `node_modules` و خروجی‌های build/cache
- Prisma Client تولیدشده در `apps/api/src/generated`
- فایل‌های `.env` و Secretها

پس از نصب وابستگی‌ها، Prisma Client با `prisma generate` ساخته می‌شود.

## نصب

از ریشه پروژه در PowerShell:

```powershell
npm --prefix apps/api ci
npm --prefix apps/web ci
```

فایل `.env` محلی خودت را حفظ کن. `DATABASE_URL`، `JWT_ACCESS_SECRET` و کلید Provider محرمانه هستند.

Node.js موردنیاز پروژه: `>=22.22.2`؛ Node 24.18.0 مناسب است.

## Database و Frontend

- هیچ Prisma Migration جدیدی وجود ندارد.
- هیچ فایل Frontend تغییر نکرده است.
- هیچ وابستگی npm جدیدی اضافه نشده است.

## اعتبارسنجی انجام‌شده در محیط بسته‌بندی

- Syntax Transpile فایل‌های TypeScript تغییرکرده: موفق.
- Offline Router/Dialogue Preflight: ۱۰ سناریوی Live و ۴ سناریوی Continuity، بدون شکست.
- Regression کشف‌شده در تخصیص تسک فارسی: اصلاح و Preflight مجدد موفق.
- Regression عبارت تکمیل تسک نام‌دار: اصلاح و Preflight مجدد موفق.
- اجرای Provider واقعی، Full Typecheck، Full Vitest و Production Build در محیط بسته‌بندی انجام نشده‌اند؛ به علت در دسترس نبودن کامل نصب npm و نسخه Node محیط. بنابراین این موارد باید روی سیستم محلی تأیید شوند.

## اجرای Benchmark

Preflight بدون تماس Provider و بدون هزینه:

```powershell
npm --prefix apps/api run ai:benchmark:conversation
```

اجرای زنده Smoke (تماس Provider ممکن است هزینه داشته باشد):

```powershell
npm --prefix apps/api run ai:benchmark:conversation -- --live --suite=smoke
```

اجرای زنده Full:

```powershell
npm --prefix apps/api run ai:benchmark:conversation -- --live --suite=full
```

ابزارهای Write فقط مشاهده می‌شوند و هرگز اجرا نمی‌شوند. نتیجه ابزارهای Read مصنوعی هستند. دیتابیس تغییر نمی‌کند و Usage Ledger پایدار/سهمیه روزانه در این Benchmark استفاده نمی‌شود. سقف تلاش Provider برابر ۱۶ برای Smoke و ۳۲ برای Full است. مستندات در `docs/PHASE53_LIVE_CONVERSATIONAL_QUALITY_BENCHMARK_FA.md` و `NEXORA-PHASE53-INSTALL-FA.md` قرار دارند.
