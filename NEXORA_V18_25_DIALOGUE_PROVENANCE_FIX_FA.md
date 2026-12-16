# NEXORA v18.25 — Dialogue Slot Provenance Fix

این نسخه بر اساس v18.24 و خروجی واقعی تست‌های کاربر ساخته شده است.

## مشکل رفع‌شده

در مسیر ساخت چندمرحله‌ای تسک، کاربر ابتدا عنوان را در پاسخ به سؤال روشن‌سازی ارائه می‌کرد. سپس سرور یک `create_task` pending می‌ساخت. هنگام ساخت Dialogue State نهایی، مقدار `title` از آرگومان Action دوباره در Slot نوشته می‌شد و منشأ آن از `user` به `verified_action` تغییر می‌کرد؛ با اینکه مقدار دقیقاً همان عنوانی بود که کاربر گفته بود.

## اصلاح

- اگر عنوان موجود در Dialogue State از پیام کاربر آمده باشد و عنوان Action پس از نرمال‌سازی با آن برابر باشد، مقدار و منشأ `user` حفظ می‌شود.
- اگر عنوان کاربر در State موجود نباشد یا با عنوان Action برابر نباشد، رفتار قبلی حفظ می‌شود و مقدار Action با منشأ `verified_action` ثبت می‌شود.
- شناسه‌ها و وضعیت Pending Action بدون تغییر باقی می‌مانند.

## تست Regression

یک Unit Test اضافه شد که تضمین می‌کند وقتی عنوان کاربر و عنوان Action یکسان‌اند، ثبت Action منشأ اصلی `user` را بازنویسی نمی‌کند.

تست Integration موجود زیر نیز همان سناریو را پوشش می‌دهد:

`persists structured dialogue state across a multi-turn Persian task creation`

## فایل‌های تغییرکرده

- `apps/api/src/modules/ai/dialogue-state.ts`
- `apps/api/tests/unit/dialogue-state.test.ts`

## اعتبارسنجی این بسته

- TypeScript transpile/syntax diagnostics برای دو فایل تغییرکرده: بدون خطای نحوی.
- اجرای کامل Vitest، Typecheck و Build در محیط ساخت این بسته انجام نشد؛ وابستگی‌های npm در دسترس نبودند و دیتابیس تست کاربر نیز در این محیط وجود ندارد.
- هیچ Prisma Schema یا Migration تغییر نکرده است.
- فایل `.env` و `node_modules` در بسته قرار نگرفته‌اند.

## دستورات تست پیشنهادی

از مسیر `apps/api` اجرا شود:

```powershell
npx vitest run tests/unit/dialogue-state.test.ts
npx vitest run tests/integration/ai.test.ts -t "persists structured dialogue state across a multi-turn Persian task creation"
npm run typecheck
npm run build
npm audit
```

پس از موفقیت تست‌های هدفمند، اجرای کامل Unit و Integration Tests توصیه می‌شود.
