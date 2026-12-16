# راهنمای نصب NEXORA v18.33.5

1. از پروژه فعلی Backup بگیر و ZIP جدید را در پوشه‌ای جداگانه Extract کن.
2. از Node.js نسخه `22.22.2` یا بالاتر استفاده کن.
3. فایل `.env` فعلی خودت را در `apps/api` حفظ کن؛ کلید GapGPT و سایر Secretها را جایگزین یا منتشر نکن.
4. مطمئن شو `TEST_DATABASE_URL` به دیتابیس تست مجزا اشاره می‌کند.
5. از ریشه پروژه اجرا کن:

```powershell
npm --prefix apps/api ci
npm --prefix apps/web ci
npm --prefix apps/api run db:generate
npm --prefix apps/api run db:deploy
```

این نسخه Migration جدیدی ندارد؛ دستور deploy فقط وضعیت Migrationهای موجود را بررسی می‌کند.

## تست‌های هدفمند هوش مصنوعی

```powershell
npm --prefix apps/api test -- --no-file-parallelism tests/unit/conversation-understanding.test.ts
npm --prefix apps/api test -- --no-file-parallelism tests/integration/ai.test.ts -t "obvious Persian title typo"
npm --prefix apps/api run typecheck
```

## تست کامل پیشنهادی

```powershell
npm --prefix apps/api test
npm --prefix apps/api run build
npm --prefix apps/web run build
```

## تست دستی

در چت NEXORA این درخواست را امتحان کن:

`یه تسک برای مطاله ریاضی بزار`

انتظار می‌رود NEXORA منظور را به‌عنوان ساخت تسک مطالعه ریاضی تشخیص دهد و عنوان اصلاح‌شده را برای تأیید آماده کند. تا وقتی کاربر تأیید نکند، هیچ Task واقعی نباید در دیتابیس ایجاد شود.

این مرحله یک غلط‌یاب عمومی نیست؛ فقط تشخیص درخواست را در برابر غلط‌های نزدیک و نشانه‌های شناخته‌شده مقاوم‌تر می‌کند.
