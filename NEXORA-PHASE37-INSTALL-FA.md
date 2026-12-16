# نصب و بررسی Phase 37 — Semantic Intent Engine

## نیازمندی

- Node.js نسخه `22.22.2` یا بالاتر
- PostgreSQL و متغیرهای محیطی مطابق راهنمای `START-HERE-FA.md`

## نصب و اجرای Benchmark

از پوشه ریشه پروژه:

```powershell
npm ci
npm --prefix apps/api ci
npm --prefix apps/web ci
npm run ai:benchmark:semantic
```

## بررسی کامل پروژه

```powershell
npm run typecheck
npm run test:api
npm run test:web:smoke
npm run build
```

## Migration

Phase 37 Migration جدید ندارد. برای استفاده از Agent 2.0، Migration فاز 36 باید روی دیتابیس مقصد اعمال شده باشد:

```powershell
npm run db:deploy
npm run db:generate
```

## رابط کاربری

- در AI Assistant، برداشت نوع درخواست زیر پیام‌های دستیار نمایش داده می‌شود.
- در Agent Center، کارت برداشت اولیه در جزئیات مأموریت و Timeline دیده می‌شود.
- این برداشت صرفاً برای شفافیت و راهنمایی مدل است و مجوز اجرای عملیات نیست.

گزارش فنی کامل در `docs/AI_SEMANTIC_INTENT_ENGINE_PHASE37_FA.md` قرار دارد.
