# NEXORA v18.15 — Dependency Security Repair

این نسخه پنج finding امنیتی گزارش‌شده در `cross-spawn`، `effect` و `ws` را با npm overrides و به‌روزرسانی lockfile به نسخه‌های patched هدف می‌گیرد؛ بدون اجرای `npm audit fix --force` و بدون Downgrade کردن Prisma.

جزئیات نسخه‌ها، advisoryها، بررسی lockfile و محدودیت‌های تأیید در `docs/NEXORA_V18_15_DEPENDENCY_SECURITY_REPAIR_FA.md` ثبت شده است.

Lockfile resolution با npm dry-run و `npm ls --package-lock-only` بررسی شده است. اجرای واقعی `npm audit`، Typecheck، Vitest و Build به‌دلیل محدودیت شبکه و پایین‌تر بودن Node محیط از نسخه موردنیاز پروژه انجام نشده است. این بسته هنوز Production-verified نیست.
