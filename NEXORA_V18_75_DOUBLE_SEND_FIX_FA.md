# NEXORA v18.75.0 — رفع دوباره‌ارسال‌شدن پیام از Composer

## گزارش کاربر

«وقتی روی این گزینه می‌زنم (Summarize my most important tasks for today based on due dates and priority) دو بار ارسال می‌شود» — همان Pill پیشنهاد «اولویت‌های امروز» در صفحه خوش‌آمد.

## علت

دو ضعف هم‌زمان در مسیر ارسال:

1. **گارد فقط به State رندر وابسته بود:** `submit` با `chat.isPending` / `createConversation.isPending` چک می‌کرد. این وضعیت‌ها تازه در رندر بعدی آپدیت می‌شوند؛ پس اگر Submit در یک تیک دو بار صدا زده شود (ترکیب Enter و کلیک، دابل‌کلیک، یا پنجره جابه‌جایی Composer)، هر دو فراخوانی از گارد رد می‌شوند و دو گفتگو/پیام تکراری ساخته می‌شود (در اسکرین‌شات‌های قبلی کاربر هم چند گفتگوی یکسان در سایدبار دیده می‌شد).
2. **دو Composer هم‌زمان در DOM:** انیمیشن خروج صفحه خوش‌آمد (۰٫۱۶ ثانیه) باعث می‌شد در لحظه ارسال، هم Composer وسط صفحه و هم Composer پایین برای مدتی هم‌زمان Mount باشند.

## رفع (در `assistant-page.tsx`)

- قفل سینکرون `submitInFlightRef` اضافه شد: در `submit` و `regenerateLastResponse` بلافاصله پس از گاردهای ارزان ست می‌شود و در `finally` آزاد می‌شود؛ مستقل از زمان‌بندی رندر، فراخوانی دوم را خنثی می‌کند.
- انیمیشن خروج Welcome حذف شد تا در هر لحظه فقط یک Composer در DOM وجود داشته باشد.

## تست

```powershell
npm --prefix apps/web run typecheck
npm --prefix apps/web run build
```

هر دو سبز. مشاهده: `git pull` + `npm --prefix apps/web run dev` + `Ctrl+F5`، سپس کلیک روی Pill «اولویت‌های امروز» و یک بار Enter — پیام باید دقیقاً یک بار ارسال شود.
