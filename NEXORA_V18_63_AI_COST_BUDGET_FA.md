# NEXORA v18.63.0 — AI Daily Cost Budget Cap & Near-Limit Warning

## هدف

تا امروز سقف پلن‌ها فقط تعداد درخواست روزانه AI را محدود می‌کرد (`Plan.dailyAiRequests`)، اما هزینه واقعی هر کاربر (بر اساس قیمت Provider) سقف نداشت؛ یک کاربر می‌توانست با درخواست‌های گران، هزینه روزانه platform را چند برابر کند. این فاز یک سقف هزینه روزانه (به دلار آمریکا) روی پلن اضافه می‌کند و وقتی مصرف کاربر به سقف نزدیک می‌شود، هشدار ثبت می‌کند؛ بدون هیچ تغییری در رفتار مدل، پرامپت یا ابزارها.

## تغییرات

- فیلد جدید `Plan.dailyAiCostMicrosUsd` از نوع `Int` با پیش‌فرض `0` اضافه شد؛ واحد آن Micro-USD است (هر دلار = ۱,۰۰۰,۰۰۰) و مقدار `0` یعنی بدون سقف هزینه. Migration آن: `20261224120000_plan_daily_ai_cost_cap` (به‌همراه CHECK که مقدار منفی را رد می‌کند).
- یک سقف سراسری platform با متغیر `AI_USER_DAILY_COST_BUDGET_USD` اضافه شد (پیش‌فرض `0` یعنی خاموش). سقف مؤثر هر کاربر، کوچک‌ترین مقدار مثبت بین سقف پلن و سقف platform است؛ اگر هر دو صفر باشند، محدودیتی اعمال نمی‌شود.
- اعمال سقف فقط وقتی انجام می‌شود که `ENFORCE_PLAN_LIMITS=true` باشد (همان دروازه‌ای که سقف تعداد درخواست از آن استفاده می‌کند) و یک سقف مثبت وجود داشته باشد.
- کنترل سقف به‌صورت اتمیک داخل `reserve()` و در همان UPSERT روزانه انجام می‌شود؛ شرط `costMicrosUsd < cap` روی هزینه ثبت‌شده امروز بررسی می‌شود. در صورت رد شدن، خطای `429` با کد `AI_DAILY_COST_BUDGET_EXCEEDED` برمی‌گردد و هیچ سهمیه درخواستی مصرف نمی‌شود. مسیر قبلی سقف تعداد درخواست بدون تغییر باقی مانده است.
- چون هزینه هر فراخوانی بعد از پایان درخواست Provider ثبت می‌شود، سقف روی «هزینه ثبت‌شده تا این لحظه» کنترل می‌شود؛ بنابراین یک درخواست هم‌زمان ممکن است به اندازه هزینه خودش از سقف عبور کند. این رفتار عمدی و مستند شده است.
- هشدار نزدیک‌شدن به سقف با متغیر `AI_COST_BUDGET_WARNING_PERCENT` (پیش‌فرض `80`، بین ۱ تا ۱۰۰) قابل تنظیم است. وقتی هزینه ثبت‌شده کاربر از این درصد سقف عبور می‌کند، رویداد `ai.cost_budget.warning` در لاگ سرور ثبت می‌شود (فقط یک‌بار، روی همان درخواستی که از آستانه عبور می‌کند).
- پاسخ `GET /billing/me` فیلد جدید `usage.aiCostBudget` دارد شامل `capMicrosUsd`، `percentUsed`، `warning`، `warningPercent` و `enforced`؛ وقتی سقفی اعمال نمی‌شود مقدار آن `null` است.
- خلاصه مصرف `GET /ai/usage` هم فیلدهای `limits.dailyCostBudgetMicrosUsd`، `limits.costBudgetWarningPercent`، `limits.costBudgetEnforced` و در بخش امروز `today.costBudgetPercentUsed` و `today.costBudgetWarning` را برمی‌گرداند.
- پنل ادمین می‌تواند در ساخت/ویرایش پلن مقدار `dailyAiCostMicrosUsd` را تنظیم کند (بین ۰ تا ۲٬۱۴۷٬۴۸۳٬۶۴۷؛ پیش‌فرض ۰). پلن‌های عمومی (Public Plans) هم این مقدار را نمایش می‌دهند.

## نکته مهم

- این فاز فقط روی «هزینه ثبت‌شده» (بر اساس تعرفه‌های تنظیم‌شده Provider در `AiUsageEvent`) سقف می‌گذارد؛ اگر قیمت مدل در سیستم ثبت نشده باشد، هزینه آن درخواست صفر ثبت می‌شود و سقف هزینه آن را محدود نمی‌کند (سقف تعداد درخواست همچنان برقرار است).
- تغییر فرانت‌اند در این فاز انجام نشده است؛ اطلاعات سقف و درصد مصرف از همان APIهای قبلی (`/billing/me` و `/ai/usage`) قابل خواندن است.
- برای فعال‌سازی روی یک پلن: در پنل ادمین `dailyAiCostMicrosUsd` را مقدار مثبت بگذارید (مثلاً `5_000_000` یعنی ۵ دلار در روز). مقدار بزرگ‌تر از حدود `Int` در دیتابیس قابل ذخیره نیست (سقف عملی حدود ۲٬۱۴۷ دلار در روز).

## نصب و Migration

Node.js را مطابق `.nvmrc` روی نسخه `22.22.2` قرار دهید. از ریشه پروژه:

```powershell
npm --prefix apps/api ci
npm --prefix apps/api run db:generate
npm --prefix apps/api run db:deploy
```

قبل از اجرای API و Worker این Migration باید روی دیتابیس توسعه اعمال شده باشد.

## تست‌ها

```powershell
npm --prefix apps/api test -- tests/unit/cost-budget.test.ts tests/unit/env.test.ts tests/unit/ai-gateway.test.ts
npm --prefix apps/api run typecheck
```

تست‌های Integration مربوط به سقف هزینه در `tests/integration/ai.test.ts` و `tests/integration/billing-admin.test.ts` قرار دارند و در CI (با PostgreSQL) اجرا می‌شوند.

## تنظیمات جدید

در `.env`:

```env
AI_USER_DAILY_COST_BUDGET_USD=0
AI_COST_BUDGET_WARNING_PERCENT=80
```

مقادیر پیش‌فرض بی‌خطر هستند: سقف سراسری خاموش است (`0`) و آستانه هشدار روی ۸۰ درصد می‌ماند. سقف هر پلن از پنل ادمین تنظیم می‌شود.
