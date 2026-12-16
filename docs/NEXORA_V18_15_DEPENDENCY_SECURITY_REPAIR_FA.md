# NEXORA v18.15 — Dependency Security Repair

تاریخ: 2026-12-07

## مبنای کار

این اصلاح بر اساس گزارش امنیتی ثبت‌شده در `docs/NEXORA_V18_14_RELIABILITY_REPAIR_FA.md` انجام شد. گزارش قبلی پنج finding را در سه dependency نشان می‌داد:

| Package | نسخه قبلی | تعداد finding | نسخه اصلاح‌شده |
|---|---:|---:|---:|
| `cross-spawn` | 7.0.6 | 3 (یک Critical و دو High) | 7.1.2 |
| `effect` | 3.20.0 | 1 High | 3.22.1 |
| `ws` | 8.22.0 | 1 High | 8.23.0 |

## اصلاحات

1. در `apps/api/package.json` برای هر سه dependency، npm `overrides` صریح اضافه شد.
2. `apps/api/package-lock.json` با نسخه‌های patched، URLهای tarball و integrity متناظر به‌روزرسانی شد.
3. نسخه‌های Prisma (`prisma`, `@prisma/client`, `@prisma/adapter-pg`, `@prisma/config`) عمداً Downgrade یا به نسخه prerelease ارتقا داده نشدند.
4. هیچ `npm audit fix --force` اجرا نشد و هیچ dependency مستقیم محصول حذف نشد.
5. هیچ migration یا تغییر دیتابیسی لازم نیست.

## دلیل انتخاب نسخه‌ها

- `cross-spawn@7.1.2` از محدوده‌های آسیب‌پذیر سه advisory مربوط به command/argument injection در Windows خارج است؛ آخرین advisory این زنجیره در `7.1.1` patch شده است.
- `effect@3.22.1` اصلاحیه ReDoS مربوط به `Schema.TemplateLiteral` را شامل می‌شود. چون `@prisma/config@7.10.1` نسخه `3.20.0` را دقیق pin کرده، override لازم است.
- `ws@8.23.0` اصلاحیه memory-exhaustion از طریق پاسخ خودکار Pong را شامل می‌شود.

## بررسی انجام‌شده

- JSON parsing برای `package.json` و `package-lock.json`: موفق.
- `npm ls cross-spawn effect ws --all --package-lock-only`: موفق؛ هر سه نسخه patched به‌عنوان `overridden` resolve شدند.
- `npm install --package-lock-only --offline --ignore-scripts --dry-run`: موفق.
- `npm ci --dry-run --offline --ignore-scripts`: موفق؛ lockfile و resolutionهای override پذیرفته شدند.

## محدودیت تأیید

- `npm audit` به‌دلیل در دسترس نبودن DNS/اتصال به `registry.npmjs.org` در این محیط اجرا نشد (`EAI_AGAIN`).
- محیط Node موجود `v22.16.0` است، درحالی‌که پروژه `>=22.22.2` می‌خواهد.
- بنابراین Typecheck، تست‌های Vitest، Build و Audit کامل روی محیط پشتیبانی‌شده هنوز اجرا نشده‌اند.
- این بسته را نباید تا اجرای این مراحل Production-verified تلقی کرد.

## دستورات نهایی در محیط توسعه

با Node.js `22.22.2` یا بالاتر و دسترسی به npm Registry، از مسیر `apps/api` اجرا شود:

```powershell
npm ci
npm ls cross-spawn effect ws --all
npm audit
npm run typecheck
npm test
npm run build
```

انتظار می‌رود سه package ثبت‌شده در این گزارش با نسخه‌های patched resolve شوند. نتیجه نهایی امنیتی فقط پس از اجرای واقعی `npm audit` قابل اعلام است.
